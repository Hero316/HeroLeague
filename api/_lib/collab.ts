import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql, getUsers } from './db.js';
import { getSession, normalizeStatus } from './auth.js';
import type { SessionPayload } from './auth.js';
import { sendPushToUser } from './push.js';
import {
  badRequest,
  isNonEmptyString,
  isTicketPriority,
  isTicketStatus,
  isTaskStatus,
  sanitizeImageUrls,
  sanitizeLinks,
} from './validate.js';
import type { AppUser } from '../../src/types';

// Team-Zusammenarbeit: Tickets, Aufgaben-Board und Benachrichtigungen.
// Alle Handler liegen hier in einer _lib-Datei (zählt NICHT zum Vercel-
// Funktionslimit) und werden aus api/twitch.ts per ?resource=... dispatcht.
// Jeder Handler prüft die Sitzung selbst und verzweigt nach HTTP-Methode.

export function genId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Anzeigename einer Sitzung (fällt sinnvoll zurück).
export function sessionName(s: SessionPayload): string {
  return (s.name && s.name.trim()) || (s.email && s.email.trim()) || 'Unbekannt';
}

// Aktive Team-Mitglieder als Nachschlagekarte (id -> {name, ...}).
export async function loadMembers(): Promise<Map<string, AppUser>> {
  const users = await getUsers();
  const map = new Map<string, AppUser>();
  for (const u of users) if (u.isActive) map.set(u.id, u);
  return map;
}

export function memberName(members: Map<string, AppUser>, id: string): string {
  const u = members.get(id);
  return u ? (u.name && u.name.trim() ? u.name : u.email) : 'Unbekannt';
}

// Eine Benachrichtigung anlegen (self-notify wird übersprungen).
// Ziel-URL für Klick auf die Benachrichtigung (Handy-Push): IMMER in die
// Team-App (/chat) – Chat direkt in die Unterhaltung, Ticket/Aufgabe als
// Detail-Fenster obendrauf. So landet man einheitlich in der Team-App und
// nicht mehr im Liga-Backoffice.
function notifyUrl(refType: 'ticket' | 'task' | 'conversation' | 'idea', refId: string): string {
  if (refType === 'conversation') return `/chat?c=${encodeURIComponent(refId)}`;
  if (refType === 'ticket') return `/chat?openTicket=${encodeURIComponent(refId)}`;
  if (refType === 'idea') return `/chat?tab=ideen&openIdea=${encodeURIComponent(refId)}`;
  return `/chat?openTask=${encodeURIComponent(refId)}`; // task (Aufgabe/Termin)
}

export async function notify(
  recipientId: string | null | undefined,
  actorId: string,
  kind: string,
  refType: 'ticket' | 'task' | 'conversation' | 'idea',
  refId: string,
  body: string,
  // Optional den Push-Titel bzw. das Ziel (Deep-Link) überschreiben – z.B. für
  // Termine („landet am Tag") oder schönere Titel („Neue Idee").
  opts?: { pushTitle?: string; url?: string }
): Promise<void> {
  if (!recipientId || recipientId === actorId) return;
  await sql`
    INSERT INTO notifications (id, user_id, kind, ref_type, ref_id, body, is_read)
    VALUES (${genId('n')}, ${recipientId}, ${kind}, ${refType}, ${refId}, ${body.slice(0, 200)}, false)
  `;
  // Zusätzlich als Handy-Push (best-effort; respektiert „nicht stören").
  await sendPushToUser(recipientId, {
    title: opts?.pushTitle || 'Hero League',
    body: body.slice(0, 200),
    url: opts?.url || notifyUrl(refType, refId),
  });
}

// Beim ÖFFNEN eines Tickets/einer Aufgabe/Idee/Unterhaltung deren offene
// Benachrichtigungen für diesen Nutzer als gelesen markieren. So zeigt die
// App-Icon-Zahl echten, auffindbaren Ungelesen-Stand – nicht ewig alte Meldungen
// zu längst gelesenen Inhalten (wie bei WhatsApp: Chat auf = Badge weg).
// Best-effort: ein Fehler darf das eigentliche Laden nie abbrechen.
export async function markNotificationsReadForRef(
  userId: string,
  refType: 'ticket' | 'task' | 'conversation' | 'idea',
  refId: string
): Promise<void> {
  try {
    await sql`UPDATE notifications SET is_read = true
              WHERE user_id = ${userId} AND ref_type = ${refType} AND ref_id = ${refId} AND is_read = false`;
  } catch (err) {
    console.error('markNotificationsReadForRef:', err);
  }
}

// Beim LÖSCHEN eines Tickets/einer Aufgabe/Idee/Unterhaltung dessen
// Benachrichtigungen mitentfernen. `notifications.ref_id` hat keinen Fremdschlüssel,
// sonst blieben verwaiste Meldungen liegen, die ins Leere zeigen ("finde ich nicht
// mehr") und die App-Icon-Zahl künstlich hochhalten. Best-effort.
export async function deleteNotificationsForRef(
  refType: 'ticket' | 'task' | 'conversation' | 'idea',
  refId: string
): Promise<void> {
  try {
    await sql`DELETE FROM notifications WHERE ref_type = ${refType} AND ref_id = ${refId}`;
  } catch (err) {
    console.error('deleteNotificationsForRef:', err);
  }
}

// Hero-Punkte vergeben: für jeden Empfänger (zugewiesene/ausgewählte Personen)
// eine Zeile anlegen. Der Auslöser selbst (actorId) bekommt `seen=true`, weil er
// die Feier-Animation direkt in der App sieht; alle anderen `seen=false`, damit
// sie sie beim nächsten Öffnen bekommen. Best-effort: Fehler brechen NIE den
// eigentlichen Status-Wechsel ab. `bootstrap` (Master-Login) wird übersprungen.
export async function awardHeroes(
  recipientIds: (string | null | undefined)[],
  reason: string,
  refType: string,
  refId: string,
  actorId: string
): Promise<void> {
  const done = new Set<string>();
  for (const rid of recipientIds) {
    if (!rid || rid === 'bootstrap' || done.has(rid)) continue;
    done.add(rid);
    try {
      await sql`
        INSERT INTO hero_events (id, user_id, reason, ref_type, ref_id, seen)
        VALUES (${genId('hero')}, ${rid}, ${reason.slice(0, 80)}, ${refType}, ${refId}, ${rid === actorId})
      `;
    } catch (err) {
      console.error('awardHeroes:', err);
    }
  }
}

// Hero-Punkte lesen/quittieren (Team-App). GET liefert die noch nicht gesehenen
// Ereignisse (für die Animation) plus Gesamt- und Monatsstand. POST markiert sie
// als gesehen ({ids} einzelne oder {all:true}).
export async function heroEvents(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  const uid = session.userId;

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const items = await sql`
      SELECT id, reason, ref_type AS "refType", ref_id AS "refId", created_at AS "createdAt"
      FROM hero_events WHERE user_id = ${uid} AND seen = false ORDER BY created_at`;
    const totalRows = await sql`SELECT count(*)::int AS n FROM hero_events WHERE user_id = ${uid}`;
    const monthRows = await sql`SELECT count(*)::int AS n FROM hero_events WHERE user_id = ${uid} AND created_at >= date_trunc('month', now())`;
    return res.json({ items, total: totalRows[0]?.n ?? 0, month: monthRows[0]?.n ?? 0 });
  }

  if (req.method === 'POST') {
    const b = req.body ?? {};
    if (Array.isArray(b.ids) && b.ids.length) {
      const ids = b.ids.filter((x: unknown): x is string => typeof x === 'string');
      await sql`UPDATE hero_events SET seen = true WHERE user_id = ${uid} AND id = ANY(${ids}::text[])`;
    } else {
      await sql`UPDATE hero_events SET seen = true WHERE user_id = ${uid} AND seen = false`;
    }
    return res.json({ ok: true });
  }

  return res.status(405).json({ error: 'Nicht unterstützt' });
}

// Einmaliges Nachtragen: Da das Hero-System mitten im Monat kam, für ALLE schon
// in DIESEM Monat abgeschlossenen Aufgaben/Termine/Tickets/Ideen rückwirkend
// Punkte vergeben. Idempotent (dedupe über user_id+ref_type+ref_id) und ohne
// Feier (seen=true) – nur Super-Admin. Zählt den Monatsstand also fair hoch.
export async function heroBackfillMonth(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (session.role !== 'superadmin') return res.status(403).json({ error: 'Nur Super-Admin.' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });

  let inserted = 0;
  const ins = async (uid: string | null | undefined, reason: string, refType: string, refId: string) => {
    if (!uid || uid === 'bootstrap') return;
    const rows = await sql`
      INSERT INTO hero_events (id, user_id, reason, ref_type, ref_id, seen)
      SELECT ${genId('hero')}, ${uid}, ${reason}, ${refType}, ${refId}, true
      WHERE NOT EXISTS (SELECT 1 FROM hero_events WHERE user_id = ${uid} AND ref_type = ${refType} AND ref_id = ${refId})
      RETURNING id`;
    inserted += rows.length;
  };

  const tasks = (await sql`
    SELECT t.id, COALESCE(t.type,'termin') AS type, ta.user_id AS "userId"
    FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id
    WHERE t.status = 'erledigt' AND t.updated_at >= date_trunc('month', now())
  `) as { id: string; type: string; userId: string }[];
  for (const r of tasks) {
    const reason = r.type === 'termin' ? 'Termin abgeschlossen' : r.type === 'beides' ? 'Erledigt ✓' : 'Aufgabe erledigt';
    await ins(r.userId, reason, 'task', r.id);
  }

  const tks = (await sql`
    SELECT id, COALESCE(assigned_to, created_by) AS "uid" FROM tickets
    WHERE status = 'erledigt' AND updated_at >= date_trunc('month', now())
  `) as { id: string; uid: string | null }[];
  for (const r of tks) await ins(r.uid, 'Ticket gelöst', 'ticket', r.id);

  const ide = (await sql`
    SELECT i.id, im.user_id AS "userId" FROM ideas i JOIN idea_members im ON im.idea_id = i.id
    WHERE i.status = 'erledigt' AND i.updated_at >= date_trunc('month', now())
  `) as { id: string; userId: string }[];
  for (const r of ide) await ins(r.userId, 'Idee umgesetzt', 'idea', r.id);

  return res.json({ ok: true, inserted });
}

// --- Instagram-Statistiken (eigener Business-Account) -----------------------
// Über die offizielle Instagram-API (graph.instagram.com). Der Token wird in der
// DB (settings key 'ig_auth') gehalten und AUTOMATISCH verlängert (Instagram-
// Token gilt 60 Tage → ab 50 Tagen erneuern). Erstbefüllung aus der Umgebungs-
// variable IG_ACCESS_TOKEN. Account-ID aus IG_BUSINESS_ID. Ohne beides →
// configured:false. Ergebnis wird pro Instanz 10 Min gecached (API-Limit).
const IG_BASE = 'https://graph.instagram.com/v21.0';
const igCache = new Map<string, { at: number; payload: unknown }>();
// Letzte GESUNDE Antwort je Abruf-Variante. Falls Instagram mal leer/fehlerhaft
// antwortet (Rate-Limit/Timeout), zeigen wir lieber die letzten guten Zahlen
// statt 0/null – und cachen die kaputten Zahlen NICHT.
const igLastGood = new Map<string, unknown>();

async function saveIgToken(token: string, at: number) {
  try {
    await sql`INSERT INTO settings (key, value) VALUES ('ig_auth', ${JSON.stringify({ token, refreshedAt: at })}::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  } catch (err) {
    console.error('saveIgToken:', err);
  }
}

export async function getIgToken(): Promise<string | null> {
  let token: string | null = null;
  let refreshedAt = 0;
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'ig_auth'`;
    const v = rows[0]?.value as { token?: string; refreshedAt?: number } | undefined;
    if (v?.token) { token = v.token; refreshedAt = Number(v.refreshedAt) || 0; }
  } catch { /* settings evtl. noch nicht da */ }
  if (!token) {
    token = process.env.IG_ACCESS_TOKEN || null;
    if (token) { refreshedAt = Date.now(); await saveIgToken(token, refreshedAt); }
  }
  if (!token) return null;
  // Automatische Verlängerung ab 50 Tagen (Token gilt 60).
  if (refreshedAt && (Date.now() - refreshedAt) / 864e5 > 50) {
    try {
      const rr = await fetch(`${IG_BASE.replace('/v21.0', '')}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`);
      const rd = (await rr.json()) as { access_token?: string };
      if (rr.ok && rd.access_token) { token = rd.access_token; await saveIgToken(token, Date.now()); }
    } catch { /* mit altem Token weiter */ }
  }
  return token;
}

// Konto-Insight als Gesamtwert (metric_type=total_value), optional nach
// Content-Art aufgeschlüsselt. Best-effort (bei Fehler null/leer).
async function igTotalValue(
  igId: string, token: string, metric: string, sinceSec: number, untilSec: number, breakdown?: string
): Promise<{ total: number | null; byDim: Record<string, number> }> {
  try {
    const bd = breakdown ? `&breakdown=${breakdown}` : '';
    const r = await fetch(`${IG_BASE}/${igId}/insights?metric=${metric}&metric_type=total_value&period=day&since=${sinceSec}&until=${untilSec}${bd}&access_token=${encodeURIComponent(token)}`);
    const d = (await r.json()) as { data?: { name: string; total_value?: { value?: number; breakdowns?: { results?: { dimension_values?: string[]; value?: number }[] }[] } }[] };
    const item = d?.data?.find((x) => x.name === metric);
    const total = typeof item?.total_value?.value === 'number' ? item!.total_value!.value! : null;
    const byDim: Record<string, number> = {};
    for (const b of item?.total_value?.breakdowns?.[0]?.results ?? []) {
      const k = b.dimension_values?.[0];
      if (k) byDim[k] = Number(b.value) || 0;
    }
    return { total, byDim };
  } catch {
    return { total: null, byDim: {} };
  }
}

// Follower-Demografie (Länder/Städte/Alter/Geschlecht). Lifetime-Metrik mit
// Zeitfenster; best-effort (bei Fehler leer). Absteigend sortiert zurück.
async function igDemographics(igId: string, token: string, breakdown: string): Promise<{ key: string; value: number }[]> {
  try {
    const r = await fetch(`${IG_BASE}/${igId}/insights?metric=follower_demographics&period=lifetime&timeframe=this_month&metric_type=total_value&breakdown=${breakdown}&access_token=${encodeURIComponent(token)}`);
    const d = (await r.json()) as { data?: { total_value?: { breakdowns?: { results?: { dimension_values?: string[]; value?: number }[] }[] } }[] };
    const results = d?.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? [];
    return results
      .map((x) => ({ key: x.dimension_values?.[0] || '', value: Number(x.value) || 0 }))
      .filter((x) => x.key)
      .sort((a, b) => b.value - a.value);
  } catch {
    return [];
  }
}

// Konto-Insight als Tageszeitreihe (metric_type=time_series) – fürs Diagramm.
async function igTimeSeries(igId: string, token: string, metric: string, sinceSec: number, untilSec: number): Promise<{ day: string; value: number }[]> {
  try {
    const r = await fetch(`${IG_BASE}/${igId}/insights?metric=${metric}&metric_type=time_series&period=day&since=${sinceSec}&until=${untilSec}&access_token=${encodeURIComponent(token)}`);
    const d = (await r.json()) as { data?: { name: string; values?: { end_time?: string; value: number }[] }[] };
    const vals = d?.data?.find((x) => x.name === metric)?.values;
    if (!Array.isArray(vals)) return [];
    return vals.map((v) => ({ day: (v.end_time || '').slice(0, 10), value: Number(v.value) || 0 }));
  } catch {
    return [];
  }
}

// Insights-Zeitraum in ≤30-Tage-Fenster zerlegen (Instagram erlaubt pro Tag-
// Abfrage max. ~30 Tage) und zusammenrechnen – so gehen auch 60/90 Tage.
function igWindows(sinceSec: number, untilSec: number): [number, number][] {
  const out: [number, number][] = [];
  const step = 30 * 86400;
  let s = sinceSec;
  while (s < untilSec) { const e = Math.min(s + step, untilSec); out.push([s, e]); s = e; }
  return out.length ? out : [[sinceSec, untilSec]];
}
export async function igTotalValueRange(igId: string, token: string, metric: string, sinceSec: number, untilSec: number, breakdown?: string) {
  let total: number | null = null;
  const byDim: Record<string, number> = {};
  for (const [s, e] of igWindows(sinceSec, untilSec)) {
    const r = await igTotalValue(igId, token, metric, s, e, breakdown);
    if (r.total != null) total = (total || 0) + r.total;
    for (const k of Object.keys(r.byDim)) byDim[k] = (byDim[k] || 0) + r.byDim[k];
  }
  return { total, byDim };
}
async function igTimeSeriesRange(igId: string, token: string, metric: string, sinceSec: number, untilSec: number) {
  const out: { day: string; value: number }[] = [];
  for (const [s, e] of igWindows(sinceSec, untilSec)) out.push(...(await igTimeSeries(igId, token, metric, s, e)));
  return out;
}

export async function instagramReels(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  res.setHeader('Cache-Control', 'no-store');

  const igId = process.env.IG_BUSINESS_ID;
  const token = await getIgToken();
  const days = [7, 14, 30, 60, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  // LEICHT-Modus (Startseite): nur Konto-Kennzahlen + Verlauf, KEIN Einzel-Post-
  // Insights-Massenabruf und KEINE Demografie → wenige Calls, schnell & stabil.
  // Voll-Modus (Panel „Mehr"): alles inkl. Post-Insights (aber gedeckelt) + Demografie.
  const light = req.query.light === '1';
  const INSIGHTS_LIMIT = light ? 0 : 18; // wie viele (neueste) Posts Einzel-Insights bekommen
  const cacheKey = `${days}:${light ? 'l' : 'f'}`;
  if (!token || !igId) return res.json({ configured: false, days, items: [], totalViews30: 0, count30: 0, count: 0 });

  const cached = igCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return res.json(cached.payload);

  try {
    const fields = 'id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp,like_count,comments_count';
    const r = await fetch(`${IG_BASE}/${encodeURIComponent(igId)}/media?fields=${fields}&limit=60&access_token=${encodeURIComponent(token)}`);
    const data = (await r.json()) as { data?: unknown[]; error?: { message?: string } };
    if (!r.ok || !Array.isArray(data.data)) {
      return res.json({ configured: true, error: data.error?.message || 'Instagram-Abruf fehlgeschlagen', items: [], totalViews30: 0, count30: 0, count: 0 });
    }

    type IgMedia = {
      id: string; caption?: string; media_type?: string; media_product_type?: string;
      thumbnail_url?: string; media_url?: string; permalink?: string; timestamp?: string;
      like_count?: number; comments_count?: number;
    };
    const media = data.data as IgMedia[];

    const items = await Promise.all(
      media.map(async (m, idx) => {
        let views: number | null = null;
        const isVideo = m.media_type === 'VIDEO' || m.media_product_type === 'REELS';
        // Einzel-Post-Insights nur für die NEUESTEN Posts (Deckel) und nie im
        // Leicht-Modus – das ist der Haupttreiber der Instagram-Rate-Limits.
        if (isVideo && idx < INSIGHTS_LIMIT) {
          for (const metric of ['views', 'plays', 'reach']) {
            try {
              const ir = await fetch(`${IG_BASE}/${m.id}/insights?metric=${metric}&access_token=${encodeURIComponent(token)}`);
              const idata = (await ir.json()) as { data?: { name: string; values?: { value: number }[] }[] };
              const val = idata?.data?.find((d) => d.name === metric)?.values?.[0]?.value;
              if (typeof val === 'number') { views = val; break; }
            } catch { /* nächste Metrik */ }
          }
        }
        const reel = m.media_product_type === 'REELS' || m.media_type === 'VIDEO';
        return {
          id: m.id,
          caption: (m.caption || '').replace(/\s+/g, ' ').trim().slice(0, 120),
          type: reel ? 'reel' : 'post',
          thumbnail: m.thumbnail_url || m.media_url || '',
          permalink: m.permalink || '',
          timestamp: m.timestamp || '',
          likes: typeof m.like_count === 'number' ? m.like_count : null,
          comments: typeof m.comments_count === 'number' ? m.comments_count : null,
          views,
        };
      })
    );

    const now = Date.now();
    const in30 = items.filter((m) => m.timestamp && now - new Date(m.timestamp).getTime() <= days * 864e5);

    // Account-Ebene (best-effort): Follower, Reichweite/Aufrufe pro Tag, neue Follower.
    const sinceSec = Math.floor((now - days * 864e5) / 1000);
    const untilSec = Math.floor(now / 1000);

    // Alle Konto-Abfragen PARALLEL (statt nacheinander) – deutlich schneller.
    const profileP = (async () => {
      try {
        const pr = await fetch(`${IG_BASE}/${igId}?fields=username,followers_count,media_count&access_token=${encodeURIComponent(token)}`);
        const pd = (await pr.json()) as { username?: string; followers_count?: number; media_count?: number; error?: { message?: string; code?: number } };
        const err = pd.error?.message ? `${pd.error.message}${pd.error.code ? ` (Code ${pd.error.code})` : ''}` : (pr.ok ? '' : `HTTP ${pr.status}`);
        return { username: pd.username || '', followers: typeof pd.followers_count === 'number' ? pd.followers_count : null, mediaCount: typeof pd.media_count === 'number' ? pd.media_count : null, err };
      } catch (e) { return { username: '', followers: null as number | null, mediaCount: null as number | null, err: e instanceof Error ? e.message : 'Netzwerkfehler' }; }
    })();
    const [profile, viewsTV, reachTV, interTV, demoCountry, demoCity, demoAge, demoGender, viewsDaily, reachDaily, followerTs] = await Promise.all([
      profileP,
      igTotalValueRange(igId, token, 'views', sinceSec, untilSec, 'media_product_type'),
      igTotalValueRange(igId, token, 'reach', sinceSec, untilSec, 'follow_type'),
      igTotalValueRange(igId, token, 'total_interactions', sinceSec, untilSec),
      light ? Promise.resolve([]) : igDemographics(igId, token, 'country'),
      light ? Promise.resolve([]) : igDemographics(igId, token, 'city'),
      light ? Promise.resolve([]) : igDemographics(igId, token, 'age'),
      light ? Promise.resolve([]) : igDemographics(igId, token, 'gender'),
      igTimeSeriesRange(igId, token, 'views', sinceSec, untilSec),
      igTimeSeriesRange(igId, token, 'reach', sinceSec, untilSec),
      igTimeSeriesRange(igId, token, 'follower_count', sinceSec, untilSec),
    ]);
    const { username, followers, mediaCount } = profile;
    const bd = viewsTV.byDim;
    const rbd = reachTV.byDim;

    // Aufrufe nach Art robust aufteilen. Die Dimensionswerte von
    // media_product_type variieren (REELS, STORY, FEED, POST, CAROUSEL_CONTAINER,
    // IGTV, AD …). Reels & Stories explizit, ALLES andere = „Beiträge" – so gehen
    // keine Feed-Aufrufe verloren, egal unter welchem Schlüssel sie kommen.
    const reelsViews = bd.REELS ?? 0;
    const storyViews = bd.STORY ?? 0;
    const postsViews = Object.entries(bd).reduce(
      (s, [k, v]) => (k === 'REELS' || k === 'STORY' ? s : s + (v || 0)),
      0,
    );

    // Diagramm: Aufrufe pro Tag; falls Views-Zeitreihe leer, auf Reichweite ausweichen.
    let daily = viewsDaily;
    let dailyLabel = 'Aufrufe';
    if (daily.length === 0) { daily = reachDaily; dailyLabel = 'Reichweite'; }

    // Fehlergrund sichtbar machen, wenn KEINE Konto-Kennzahl kam (z.B. Token
    // abgelaufen / Rate-Limit) – hilft bei der Diagnose.
    const accountErr = (followers == null && viewsTV.total == null && reachTV.total == null)
      ? (profile.err || 'Instagram-Konto-Daten aktuell nicht verfügbar') : undefined;
    const payload = {
      configured: true,
      error: accountErr,
      days,
      username,
      followers,
      mediaCount,
      newFollowers30: followerTs.length ? followerTs.reduce((s, x) => s + x.value, 0) : null,
      followerDaily: followerTs,
      reach30: reachTV.total,
      interactions30: interTV.total,
      followerReach30: rbd.FOLLOWER ?? null,
      nonFollowerReach30: rbd.NON_FOLLOWER ?? null,
      demographics: { country: demoCountry, city: demoCity, age: demoAge, gender: demoGender },
      totalViews30: viewsTV.total,
      totalLikes30: in30.reduce((s, m) => s + (m.likes || 0), 0),
      totalComments30: in30.reduce((s, m) => s + (m.comments || 0), 0),
      viewsReels30: reelsViews || in30.filter((m) => m.type === 'reel').reduce((s, m) => s + (m.views || 0), 0),
      viewsStories30: storyViews,
      viewsPosts30: postsViews,
      count30: in30.length,
      count: items.length,
      daily,
      dailyLabel,
      items,
    };
    // „Gesund" = mindestens eine echte Konto-Kennzahl ist da. Nur dann cachen
    // und als „letzten guten Stand" merken. Sonst: letzten guten Stand ausliefern
    // (statt 0/null) und den kaputten Abruf NICHT cachen (nächster Aufruf holt neu).
    const healthy = followers != null || (payload.totalViews30 ?? 0) > 0 || reachTV.total != null;
    if (healthy) {
      igCache.set(cacheKey, { at: Date.now(), payload });
      igLastGood.set(cacheKey, payload);
      return res.json(payload);
    }
    const lastGood = igLastGood.get(cacheKey);
    if (lastGood) return res.json(lastGood);
    return res.json(payload);
  } catch (err) {
    console.error('instagramReels:', err);
    const lastGood = igLastGood.get(cacheKey);
    if (lastGood) return res.json(lastGood);
    return res.json({ configured: true, days, error: 'Abruf fehlgeschlagen', items: [], totalViews30: 0, count30: 0, count: 0 });
  }
}

// Einzelnen Beitrag/Reel im Detail: Zahlen (inkl. Shares/Saves/Reichweite) +
// Kommentar-Texte. Wird auf Anfrage geladen (beim Antippen eines Posts).
const igMediaCache = new Map<string, { at: number; payload: unknown }>();
export async function instagramMedia(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  res.setHeader('Cache-Control', 'no-store');
  const token = await getIgToken();
  if (!token) return res.json({ configured: false });
  const id = String(req.query.id ?? '');
  if (!id) return badRequest(res, 'Media-ID fehlt.');

  const cached = igMediaCache.get(id);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return res.json(cached.payload);

  try {
    const fields = 'id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp,like_count,comments_count';
    const mr = await fetch(`${IG_BASE}/${id}?fields=${fields}&access_token=${encodeURIComponent(token)}`);
    const m = (await mr.json()) as Record<string, unknown>;

    // Insights: für alle gültig reach/saved/total_interactions; shares extra (Reels).
    const metricVal = async (metrics: string) => {
      try {
        const ir = await fetch(`${IG_BASE}/${id}/insights?metric=${metrics}&access_token=${encodeURIComponent(token)}`);
        const d = (await ir.json()) as { data?: { name: string; values?: { value: number }[] }[] };
        const out: Record<string, number> = {};
        for (const it of d?.data ?? []) { const v = it.values?.[0]?.value; if (typeof v === 'number') out[it.name] = v; }
        return out;
      } catch { return {}; }
    };
    const base = await metricVal('reach,saved,total_interactions');
    const shares = await metricVal('shares');
    let views: number | null = null;
    for (const metric of ['views', 'plays']) {
      const v = await metricVal(metric);
      if (typeof v[metric] === 'number') { views = v[metric]; break; }
    }

    let comments: { username: string; text: string; timestamp: string; likes: number | null }[] = [];
    try {
      const cr = await fetch(`${IG_BASE}/${id}/comments?fields=text,username,timestamp,like_count&limit=50&access_token=${encodeURIComponent(token)}`);
      const cd = (await cr.json()) as { data?: { text?: string; username?: string; timestamp?: string; like_count?: number }[] };
      comments = (cd.data ?? []).map((c) => ({
        username: c.username || '',
        text: (c.text || '').slice(0, 500),
        timestamp: c.timestamp || '',
        likes: typeof c.like_count === 'number' ? c.like_count : null,
      }));
    } catch { /* Kommentare optional */ }

    const reel = m.media_product_type === 'REELS' || m.media_type === 'VIDEO';
    const payload = {
      configured: true,
      id,
      caption: String(m.caption || '').replace(/\s+/g, ' ').trim(),
      type: reel ? 'reel' : 'post',
      thumbnail: (m.thumbnail_url as string) || (m.media_url as string) || '',
      permalink: (m.permalink as string) || '',
      timestamp: (m.timestamp as string) || '',
      likes: typeof m.like_count === 'number' ? m.like_count : null,
      comments: typeof m.comments_count === 'number' ? m.comments_count : null,
      views,
      reach: base.reach ?? null,
      saved: base.saved ?? null,
      shares: shares.shares ?? null,
      interactions: base.total_interactions ?? null,
      commentList: comments,
    };
    igMediaCache.set(id, { at: Date.now(), payload });
    return res.json(payload);
  } catch (err) {
    console.error('instagramMedia:', err);
    return res.json({ configured: true, error: 'Abruf fehlgeschlagen', commentList: [] });
  }
}

// Deep-Link für eine Aufgabe/einen Termin je nach Art: ein Termin (mit Datum)
// landet im Kalender auf dem passenden Tag; eine reine Aufgabe im Aufgaben-Tab.
// In beiden Fällen öffnet sich zusätzlich das Detail-Fenster (openTask).
function taskDeepLink(type: string, dueDate: string | null, id: string): string {
  const open = `openTask=${encodeURIComponent(id)}`;
  if ((type === 'termin' || type === 'beides') && dueDate) {
    return `/chat?tab=kalender&av=day&ad=${encodeURIComponent(dueDate)}&${open}`;
  }
  return `/chat?tab=aufgaben&${open}`;
}

// „@alle" (auch @all/@everyone/@channel) meint ALLE Beteiligten – der Aufrufer
// entscheidet, wer das konkret ist (Gruppenmitglieder, Ticket-Beteiligte, …).
export function mentionsEveryone(text: string): boolean {
  return /@(alle|all|everyone|channel|team)\b/i.test(text);
}

// @Name-Erwähnungen gegen die Mitgliederliste auflösen.
// Erkannt wird der volle Anzeigename (so fügt ihn die Auswahlliste ein) UND –
// wenn er eindeutig ist – der reine Vorname, weil im Alltag einfach „@Timo"
// getippt wird. Längere Namen gewinnen, damit „@Timo Berg" nicht fälschlich
// als „@Timo" bei einer anderen Person landet.
export function findMentions(text: string, members: Map<string, AppUser>): string[] {
  if (!text.includes('@')) return [];
  const lower = text.toLowerCase();

  // Kandidaten sammeln: voller Name (immer) + Vorname (nur wenn eindeutig).
  const labels: { label: string; id: string }[] = [];
  const firstCount = new Map<string, number>();
  for (const u of members.values()) {
    const full = (u.name && u.name.trim() ? u.name : u.email).toLowerCase();
    if (!full) continue;
    const first = full.split(/\s+/)[0];
    if (first && first !== full) firstCount.set(first, (firstCount.get(first) ?? 0) + 1);
  }
  for (const u of members.values()) {
    const full = (u.name && u.name.trim() ? u.name : u.email).toLowerCase();
    if (!full) continue;
    labels.push({ label: full, id: u.id });
    const first = full.split(/\s+/)[0];
    if (first && first !== full && firstCount.get(first) === 1) labels.push({ label: first, id: u.id });
  }
  labels.sort((a, b) => b.label.length - a.label.length);

  // Treffer einsammeln und die Fundstelle „verbrauchen", damit ein bereits von
  // einem längeren Namen belegter Abschnitt nicht nochmal zählt.
  let rest = lower;
  const ids: string[] = [];
  for (const { label, id } of labels) {
    if (ids.includes(id)) continue;
    const at = rest.indexOf(`@${label}`);
    if (at < 0) continue;
    ids.push(id);
    rest = rest.slice(0, at) + ' '.repeat(label.length + 1) + rest.slice(at + label.length + 1);
  }
  return ids;
}

// --- Team-Mitglieder (für Zuweisungen/Erwähnungen) -------------------------
// Für JEDEN eingeloggten Nutzer lesbar (anders als /api/users, nur Super-Admin).
export async function teamMembers(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (req.method !== 'GET') return res.status(405).json({ error: 'Nicht unterstützt' });
  res.setHeader('Cache-Control', 'no-store');
  const users = await getUsers();
  const members = users
    // Schiedsrichter gehören NICHT in die Team-App (kein Zugang) – daher auch
    // nicht in die Personen-Auswahl (Zuweisungen/Ideen/Chat).
    .filter((u) => u.isActive && u.role !== 'referee')
    .map((u) => ({
      id: u.id,
      name: u.name && u.name.trim() ? u.name : u.email,
      role: u.role,
      avatarUrl: u.avatarUrl ?? '',
      status: u.status ?? 'online',
    }));
  return res.json(members);
}

// Super-Admin: eine Person KOMPLETT aus der Team-App entfernen – aus allen Chats,
// Ideen, Aufgaben und Huddles. Optional das Konto ganz löschen (Test-Accounts).
// Der Zugang/​die Rolle bleibt sonst unangetastet (z.B. Schiedsrichter bleibt Schiri).
export async function purgeUser(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (session.role !== 'superadmin') return res.status(403).json({ error: 'Nur Super-Admins.' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });
  const b = req.body ?? {};
  const userId = typeof b.userId === 'string' ? b.userId : '';
  if (!userId) return badRequest(res, 'Nutzer-ID fehlt.');
  if (userId === session.userId) return badRequest(res, 'Dich selbst kannst du hier nicht entfernen.');
  const del = b.deleteAccount === true;

  // Konto löschen? Vorher die Schutzregel prüfen (letzter Super-Admin bleibt).
  if (del) {
    const u = (await sql`SELECT role, is_active AS "isActive" FROM users WHERE id = ${userId}`) as { role: string; isActive: boolean }[];
    if (u.length && u[0].role === 'superadmin' && u[0].isActive) {
      const cnt = (await sql`SELECT count(*)::int AS n FROM users WHERE role = 'superadmin' AND is_active = true`) as { n: number }[];
      if ((cnt[0]?.n ?? 0) <= 1) return badRequest(res, 'Der letzte aktive Super-Admin kann nicht gelöscht werden.');
    }
  }

  // Überall aus der Team-App entfernen.
  await sql`DELETE FROM task_assignees WHERE user_id = ${userId}`;
  await sql`DELETE FROM idea_members WHERE user_id = ${userId}`;
  await sql`DELETE FROM huddle_participants WHERE user_id = ${userId}`;
  // Direktnachrichten mit dieser Person ganz löschen; aus Gruppen nur entfernen.
  const dms = (await sql`
    SELECT c.id FROM conversations c
    JOIN conversation_members m ON m.conversation_id = c.id
    WHERE c.kind = 'dm' AND m.user_id = ${userId}
  `) as { id: string }[];
  for (const d of dms) await sql`DELETE FROM conversations WHERE id = ${d.id}`;
  await sql`DELETE FROM conversation_members WHERE user_id = ${userId}`;
  await sql`DELETE FROM notifications WHERE user_id = ${userId}`;
  await sql`DELETE FROM push_subscriptions WHERE user_id = ${userId}`;

  if (del) await sql`DELETE FROM users WHERE id = ${userId}`;
  return res.json({ ok: true, deleted: del });
}

// Eigenes Profil bearbeiten (Name, Avatar, Status). Jeder eingeloggte Nutzer –
// aber nur die EIGENE Zeile. Der Master-Passwort-Zugang (bootstrap) hat keine
// Nutzerzeile und wird abgewiesen (bitte mit echtem Account anmelden).
export async function updateProfile(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });
  if (session.userId === 'bootstrap') {
    return badRequest(res, 'Bitte mit einem echten Account (E-Mail-Login) anmelden, um dein Profil zu bearbeiten.');
  }
  const b = req.body ?? {};
  const rows = await sql`SELECT name, COALESCE(avatar_url,'') AS "avatarUrl", COALESCE(status,'online') AS status FROM users WHERE id = ${session.userId}`;
  if (rows.length === 0) return res.status(404).json({ error: 'Profil nicht gefunden.' });
  const cur = rows[0] as { name: string; avatarUrl: string; status: string };

  const name = isNonEmptyString(b.name) ? b.name.trim().slice(0, 80) : cur.name;
  let avatarUrl = cur.avatarUrl;
  if (b.avatarUrl !== undefined) {
    const u = typeof b.avatarUrl === 'string' ? b.avatarUrl.trim() : '';
    avatarUrl = u === '' || /^https?:\/\//i.test(u) ? u : cur.avatarUrl;
  }
  const status = normalizeStatus(b.status ?? cur.status);

  await sql`UPDATE users SET name = ${name}, avatar_url = ${avatarUrl}, status = ${status} WHERE id = ${session.userId}`;
  return res.json({ id: session.userId, name, avatarUrl, status, role: session.role });
}

// --- Tickets ----------------------------------------------------------------
const TICKET_SELECT = `
  t.id, t.title, t.description, t.priority, t.status, t.category, t.images,
  t.created_by AS "createdBy", t.created_by_name AS "createdByName",
  t.assigned_to AS "assignedTo", t.assigned_to_name AS "assignedToName",
  t.created_at AS "createdAt", t.updated_at AS "updatedAt"
`;

export async function tickets(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const rows = await sql`
      SELECT
        t.id, t.title, t.description, t.priority, t.status, t.category, t.images,
        COALESCE(t.links, '[]'::jsonb) AS links,
        t.created_by AS "createdBy", t.created_by_name AS "createdByName",
        t.assigned_to AS "assignedTo", t.assigned_to_name AS "assignedToName",
        t.created_at AS "createdAt", t.updated_at AS "updatedAt",
        (SELECT count(*)::int FROM ticket_comments c WHERE c.ticket_id = t.id) AS "commentCount"
      FROM tickets t
      ORDER BY
        CASE t.status WHEN 'offen' THEN 0 WHEN 'in_bearbeitung' THEN 1 WHEN 'erledigt' THEN 2 ELSE 3 END,
        CASE t.priority WHEN 'dringend' THEN 0 WHEN 'hoch' THEN 1 WHEN 'mittel' THEN 2 ELSE 3 END,
        t.created_at DESC
    `;
    return res.json(rows);
  }

  if (req.method === 'POST') {
    const b = req.body ?? {};
    if (!isNonEmptyString(b.title)) return badRequest(res, 'Bitte einen Titel angeben.');
    const priority = isTicketPriority(b.priority) ? b.priority : 'mittel';
    const description = typeof b.description === 'string' ? b.description.slice(0, 8000) : '';
    const category = typeof b.category === 'string' ? b.category.trim().slice(0, 60) : '';
    const images = sanitizeImageUrls(b.images);
    const links = sanitizeLinks(b.links);
    const id = genId('t');
    const name = sessionName(session);
    const title = b.title.trim().slice(0, 200);

    // Optionale Zuständigkeit direkt beim Erstellen (nur gültige, aktive Person).
    const members = await loadMembers();
    const assignee = typeof b.assignedTo === 'string' && b.assignedTo && members.has(b.assignedTo) ? members.get(b.assignedTo)! : null;
    const assignedTo = assignee ? assignee.id : null;
    const assignedToName = assignee ? assignee.name : null;

    const rows = await sql`
      INSERT INTO tickets (id, title, description, priority, status, category, images, links, created_by, created_by_name, assigned_to, assigned_to_name)
      VALUES (${id}, ${title}, ${description}, ${priority}, 'offen',
              ${category}, ${JSON.stringify(images)}::jsonb, ${JSON.stringify(links)}::jsonb, ${session.userId}, ${name}, ${assignedTo}, ${assignedToName})
      RETURNING
        id, title, description, priority, status, category, images,
        COALESCE(links, '[]'::jsonb) AS links,
        created_by AS "createdBy", created_by_name AS "createdByName",
        assigned_to AS "assignedTo", assigned_to_name AS "assignedToName",
        created_at AS "createdAt", updated_at AS "updatedAt"
    `;

    // Alle Ticket-Bearbeiter (nur Super-Admins) über das neue Ticket informieren –
    // außer der zugewiesenen Person (die bekommt die gezieltere Meldung unten).
    for (const u of members.values()) {
      if (u.role === 'superadmin' && u.id !== assignedTo) {
        await notify(u.id, session.userId, 'ticket_new', 'ticket', id, `Neues Ticket von ${name}: „${title}“`);
      }
    }
    // Direkt zugewiesene Person gezielt benachrichtigen (Glocke + Push).
    if (assignedTo) {
      await notify(assignedTo, session.userId, 'ticket_assigned', 'ticket', id, `Dir wurde ein Ticket zugewiesen: „${title}“`);
    }
    return res.json({ ...rows[0], commentCount: 0, comments: [] });
  }

  return res.status(405).json({ error: 'Nicht unterstützt' });
}

// Einzelticket lesen (mit Kommentaren) bzw. verwalten/löschen.
export async function ticket(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const id = String(req.query.id ?? '');
    if (!id) return badRequest(res, 'Ticket-ID fehlt.');
    const rows = await sql`
      SELECT
        t.id, t.title, t.description, t.priority, t.status, t.category, t.images,
        COALESCE(t.links, '[]'::jsonb) AS links,
        t.created_by AS "createdBy", t.created_by_name AS "createdByName",
        t.assigned_to AS "assignedTo", t.assigned_to_name AS "assignedToName",
        t.created_at AS "createdAt", t.updated_at AS "updatedAt"
      FROM tickets t WHERE t.id = ${id}
    `;
    if (rows.length === 0) return res.status(404).json({ error: 'Ticket nicht gefunden.' });
    const comments = await sql.query(
      `SELECT ${TICKET_COMMENT_SELECT} FROM ticket_comments c WHERE c.ticket_id = $1 ORDER BY c.created_at`,
      [id],
    );
    // Öffnen = gelesen: offene Benachrichtigungen zu diesem Ticket schließen.
    await markNotificationsReadForRef(session.userId, 'ticket', id);
    return res.json({ ...rows[0], comments });
  }

  if (req.method === 'POST') {
    const b = req.body ?? {};
    const id = typeof b.id === 'string' ? b.id : '';
    if (!id) return badRequest(res, 'Ticket-ID fehlt.');

    // Link-Tasten darf JEDER eingeloggte Nutzer setzen (harmlos, kollaborativ) –
    // anders als Status/Zuweisung/Löschen, das Super-Admins vorbehalten bleibt.
    if (b.op === 'links') {
      const links = sanitizeLinks(b.links);
      const rows = await sql`
        UPDATE tickets SET links = ${JSON.stringify(links)}::jsonb, updated_at = now()
        WHERE id = ${id}
        RETURNING
          id, title, description, priority, status, category, images,
          COALESCE(links, '[]'::jsonb) AS links,
          created_by AS "createdBy", created_by_name AS "createdByName",
          assigned_to AS "assignedTo", assigned_to_name AS "assignedToName",
          created_at AS "createdAt", updated_at AS "updatedAt"
      `;
      if (rows.length === 0) return res.status(404).json({ error: 'Ticket nicht gefunden.' });
      return res.json(rows[0]);
    }

    // Verwalten/Löschen (Zuweisung, Priorität, Ablehnen, Löschen): nur Super-Admins.
    // Den STATUS (offen → in Bearbeitung → erledigt) darf außerdem die zuständige
    // Person bzw. der Ersteller selbst setzen – auch ohne jedes Backend-Recht.
    const mayManage = session.role === 'superadmin';
    if (!mayManage) {
      const onlyStatus =
        b.op === undefined && b.status !== undefined && b.priority === undefined && b.assignedTo === undefined && b.category === undefined;
      if (!onlyStatus) return res.status(403).json({ error: 'Priorität, Zuständigkeit und Löschen darf nur ein Super-Admin ändern.' });
      const own = (await sql`SELECT assigned_to AS "assignedTo", created_by AS "createdBy" FROM tickets WHERE id = ${id}`)[0] as
        | { assignedTo: string | null; createdBy: string }
        | undefined;
      if (!own) return res.status(404).json({ error: 'Ticket nicht gefunden.' });
      if (own.assignedTo !== session.userId && own.createdBy !== session.userId) {
        return res.status(403).json({ error: 'Den Status kann nur die zuständige Person (oder wer das Ticket erstellt hat) ändern.' });
      }
      if (!['offen', 'in_bearbeitung', 'erledigt'].includes(String(b.status))) {
        return res.status(403).json({ error: 'Ablehnen darf nur ein Super-Admin.' });
      }
    }

    const existing = await sql`
      SELECT id, status, priority, category, assigned_to AS "assignedTo", title
      FROM tickets WHERE id = ${id}
    `;
    if (existing.length === 0) return res.status(404).json({ error: 'Ticket nicht gefunden.' });
    const cur = existing[0] as { assignedTo: string | null; title: string; status: string };
    const prevTicketStatus = cur.status;

    if (b.op === 'delete') {
      await sql`DELETE FROM tickets WHERE id = ${id}`;
      await deleteNotificationsForRef('ticket', id);
      return res.json({ ok: true, deleted: id });
    }

    // Teilaktualisierung: nur mitgeschickte Felder ändern.
    const members = await loadMembers();
    if (b.status !== undefined && !isTicketStatus(b.status)) return badRequest(res, 'Ungültiger Status.');
    if (b.priority !== undefined && !isTicketPriority(b.priority)) return badRequest(res, 'Ungültige Priorität.');

    let assignedTo: string | null = cur.assignedTo;
    let assignedToName: string | null = null;
    let assignmentChanged = false;
    if (b.assignedTo !== undefined) {
      if (b.assignedTo === null || b.assignedTo === '') {
        assignedTo = null;
      } else if (typeof b.assignedTo === 'string' && members.has(b.assignedTo)) {
        assignedTo = b.assignedTo;
        assignedToName = memberName(members, b.assignedTo);
      } else {
        return badRequest(res, 'Zugewiesene Person ist kein aktives Team-Mitglied.');
      }
      assignmentChanged = assignedTo !== cur.assignedTo;
    } else {
      // Namen der Bestandszuweisung beibehalten
      assignedToName = cur.assignedTo ? memberName(members, cur.assignedTo) : null;
    }

    const status = b.status !== undefined ? b.status : undefined;
    const priority = b.priority !== undefined ? b.priority : undefined;
    const category = b.category !== undefined ? String(b.category).trim().slice(0, 60) : undefined;

    const rows = await sql`
      UPDATE tickets SET
        status = COALESCE(${status ?? null}, status),
        priority = COALESCE(${priority ?? null}, priority),
        category = COALESCE(${category ?? null}, category),
        assigned_to = ${assignedTo},
        assigned_to_name = ${assignedToName},
        updated_at = now()
      WHERE id = ${id}
      RETURNING
        id, title, description, priority, status, category, images,
        COALESCE(links, '[]'::jsonb) AS links,
        created_by AS "createdBy", created_by_name AS "createdByName",
        assigned_to AS "assignedTo", assigned_to_name AS "assignedToName",
        created_at AS "createdAt", updated_at AS "updatedAt"
    `;
    if (assignmentChanged && assignedTo) {
      await notify(assignedTo, session.userId, 'ticket_assigned', 'ticket', id, `Dir wurde ein Ticket zugewiesen: „${cur.title}“`);
    }
    // Status geändert → Ersteller, zuständige Person und Super-Admins Bescheid geben
    // (nie sich selbst), damit klar ist, dass sich etwas bewegt hat.
    if (b.status !== undefined && b.status !== prevTicketStatus) {
      const label: Record<string, string> = { offen: 'wieder geöffnet', in_bearbeitung: 'in Bearbeitung', erledigt: 'erledigt ✅', abgelehnt: 'abgelehnt' };
      const who = sessionName(session);
      const createdBy = (rows[0] as { createdBy?: string }).createdBy;
      const recipients = new Set<string>([createdBy ?? '', assignedTo ?? '']);
      for (const u of members.values()) if (u.role === 'superadmin') recipients.add(u.id);
      recipients.delete(session.userId);
      recipients.delete('');
      for (const r of recipients) {
        await notify(r, session.userId, 'ticket_status', 'ticket', id, `${who}: „${cur.title}“ ist ${label[b.status] ?? b.status}`);
      }
    }
    // Hero-Punkte: frisch gelöstes Ticket belohnt die zuständige Person (sonst
    // den Ersteller). Nur beim Wechsel nach „erledigt".
    if (b.status === 'erledigt' && prevTicketStatus !== 'erledigt') {
      const rewardee = assignedTo || (rows[0] as { createdBy?: string }).createdBy;
      await awardHeroes([rewardee], 'Ticket gelöst', 'ticket', id, session.userId);
    }
    return res.json(rows[0]);
  }

  return res.status(405).json({ error: 'Nicht unterstützt' });
}

// Vollständige SELECT-Spalten eines Ticket-Beitrags (mit Anhang/Status/Reaktionen).
// `images` (Alt-Bestand) bleibt für früher hochgeladene Screenshots erhalten.
const TICKET_COMMENT_SELECT = `
  c.id, c.ticket_id AS "ticketId", c.author_id AS "authorId", c.author_name AS "authorName", c.body, c.images,
  c.attach_type AS "attachType", c.attach_url AS "attachUrl", c.attach_mime AS "attachMime", c.attach_title AS "attachTitle",
  c.edited_at AS "editedAt", c.deleted_at AS "deletedAt", c.created_at AS "createdAt",
  COALESCE((SELECT json_agg(json_build_object('userId', r.user_id, 'emoji', r.emoji) ORDER BY r.created_at)
            FROM ticket_comment_reactions r WHERE r.comment_id = c.id), '[]') AS reactions
`;

// Kommentar/Verlauf zu einem Ticket – volle Chat-Funktionen (wie im Chat/bei den
// Aufgaben & Ideen): schreiben mit Text und/oder Anhang (POST), eigenen Beitrag
// bearbeiten (PATCH) und für alle zurücknehmen (DELETE). Darf jeder eingeloggte Nutzer.
export async function ticketComment(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  const uid = session.userId;

  // --- Bearbeiten (nur eigener, nicht gelöschter Beitrag) ------------------
  if (req.method === 'PATCH') {
    const pb = req.body ?? {};
    const commentId = typeof pb.commentId === 'string' ? pb.commentId : typeof pb.id === 'string' ? pb.id : '';
    if (!commentId) return badRequest(res, 'Beitrags-ID fehlt.');
    if (!isNonEmptyString(pb.body)) return badRequest(res, 'Bitte einen Text eingeben.');
    const own = (await sql`SELECT author_id AS "authorId", deleted_at AS "deletedAt" FROM ticket_comments WHERE id = ${commentId} LIMIT 1`) as {
      authorId: string;
      deletedAt: string | null;
    }[];
    if (own.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
    if (own[0].authorId !== uid) return res.status(403).json({ error: 'Nur eigene Beiträge bearbeiten.' });
    if (own[0].deletedAt) return badRequest(res, 'Gelöschte Beiträge können nicht bearbeitet werden.');
    await sql`UPDATE ticket_comments SET body = ${pb.body.slice(0, 8000)}, edited_at = now() WHERE id = ${commentId}`;
    const updated = await sql.query(`SELECT ${TICKET_COMMENT_SELECT} FROM ticket_comments c WHERE c.id = $1`, [commentId]);
    return res.json(updated[0] ?? { ok: true });
  }

  // --- Für alle löschen (nur eigener Beitrag) ------------------------------
  if (req.method === 'DELETE') {
    const commentId =
      typeof req.body?.commentId === 'string' ? req.body.commentId : String(req.query.commentId ?? req.query.id ?? '');
    if (!commentId) return badRequest(res, 'Beitrags-ID fehlt.');
    const own = (await sql`SELECT author_id AS "authorId" FROM ticket_comments WHERE id = ${commentId} LIMIT 1`) as { authorId: string }[];
    if (own.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
    if (own[0].authorId !== uid) return res.status(403).json({ error: 'Nur eigene Beiträge löschen.' });
    await sql`UPDATE ticket_comments SET deleted_at = now(), body = '', images = '[]'::jsonb, attach_type = NULL, attach_url = NULL, attach_mime = NULL, attach_title = NULL WHERE id = ${commentId}`;
    await sql`DELETE FROM ticket_comment_reactions WHERE comment_id = ${commentId}`;
    return res.json({ ok: true, id: commentId });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });

  const b = req.body ?? {};
  const ticketId = typeof b.ticketId === 'string' ? b.ticketId : '';
  if (!ticketId) return badRequest(res, 'Ticket-ID fehlt.');

  // Chat-artig: Beitrag kann Text UND/ODER einen Medien-Anhang tragen. `images`
  // (Alt-Bestand) wird weiterhin akzeptiert, damit eingefügte Screenshots gehen.
  const hasBody = isNonEmptyString(b.body);
  const images = sanitizeImageUrls(b.images);
  const attachType = b.attachType === 'file' || b.attachType === 'audio' ? b.attachType : null;
  const attachUrl =
    attachType && typeof b.attachUrl === 'string' && /^https?:\/\//i.test(b.attachUrl.trim()) ? b.attachUrl.trim() : null;
  if (attachType && !attachUrl) return badRequest(res, 'Anhang-URL fehlt oder ist ungültig.');
  if (!hasBody && !attachType && images.length === 0) return badRequest(res, 'Bitte einen Beitrag schreiben oder etwas anhängen.');
  const attachMime = attachType ? String(b.attachMime ?? '').slice(0, 120) || null : null;
  const attachTitle = attachType ? String(b.attachTitle ?? '').slice(0, 200) || null : null;
  const body = hasBody ? b.body.slice(0, 8000) : '';

  const rows = await sql`SELECT created_by AS "createdBy", assigned_to AS "assignedTo", title FROM tickets WHERE id = ${ticketId}`;
  if (rows.length === 0) return res.status(404).json({ error: 'Ticket nicht gefunden.' });
  const t = rows[0] as { createdBy: string; assignedTo: string | null; title: string };

  const id = genId('tc');
  const name = sessionName(session);
  await sql`
    INSERT INTO ticket_comments (id, ticket_id, author_id, author_name, body, images, attach_type, attach_url, attach_mime, attach_title)
    VALUES (${id}, ${ticketId}, ${uid}, ${name}, ${body}, ${JSON.stringify(images)}::jsonb, ${attachType}, ${attachUrl}, ${attachMime}, ${attachTitle})
  `;
  await sql`UPDATE tickets SET updated_at = now() WHERE id = ${ticketId}`;
  const inserted = await sql.query(`SELECT ${TICKET_COMMENT_SELECT} FROM ticket_comments c WHERE c.id = $1`, [id]);

  // Benachrichtigen: Ersteller + Zuständige/r + Erwähnte. Vorschau wie im Chat.
  const members = await loadMembers();
  const preview = hasBody
    ? String(b.body).slice(0, 120)
    : attachType === 'audio'
      ? '🎤 Sprachnachricht'
      : (attachMime ?? '').startsWith('image/') || images.length
        ? '🖼️ Bild'
        : (attachMime ?? '').startsWith('video/')
          ? '🎬 Video'
          : '📎 Datei';
  const mentioned = new Set<string>();
  if (hasBody) {
    // „@alle" im Ticket = alle Beteiligten (Ersteller, Zuständiger, alle, die
    // hier schon geschrieben haben) – nicht das ganze Team.
    if (mentionsEveryone(b.body)) {
      const parts = (await sql`SELECT DISTINCT author_id AS "userId" FROM ticket_comments WHERE ticket_id = ${ticketId}`) as { userId: string }[];
      for (const x of [t.createdBy, t.assignedTo, ...parts.map((p) => p.userId)]) if (x && x !== uid) mentioned.add(x);
    }
    for (const mid of findMentions(b.body, members)) if (mid !== uid) mentioned.add(mid);
  }
  for (const mid of mentioned) {
    await notify(mid, uid, 'mention', 'ticket', ticketId, `${name} hat dich im Ticket „${t.title}“ erwähnt: ${preview}`, {
      pushTitle: `${name} hat dich erwähnt`,
    });
  }
  if (t.createdBy !== uid && !mentioned.has(t.createdBy)) {
    await notify(t.createdBy, uid, 'ticket_comment', 'ticket', ticketId, `${name} hat dein Ticket „${t.title}“ kommentiert: ${preview}`);
  }
  if (t.assignedTo && t.assignedTo !== uid && t.assignedTo !== t.createdBy && !mentioned.has(t.assignedTo)) {
    await notify(t.assignedTo, uid, 'ticket_comment', 'ticket', ticketId, `Neuer Kommentar zum Ticket „${t.title}“: ${preview}`);
  }
  return res.json(inserted[0]);
}

// Emoji-Reaktion auf einen Ticket-Beitrag umschalten (eine pro Nutzer & Beitrag,
// wie im Chat). Gibt die vollständige Reaktionsliste des Beitrags zurück.
export async function reactTicketComment(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });
  const uid = session.userId;
  const b = req.body ?? {};
  const commentId = typeof b.commentId === 'string' ? b.commentId : '';
  const emoji = typeof b.emoji === 'string' ? b.emoji.slice(0, 16) : '';
  if (!commentId || !emoji) return badRequest(res, 'Beitrag oder Emoji fehlt.');
  const rows = (await sql`SELECT 1 FROM ticket_comments WHERE id = ${commentId} AND deleted_at IS NULL LIMIT 1`) as unknown[];
  if (rows.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
  const existing = (await sql`SELECT emoji FROM ticket_comment_reactions WHERE comment_id = ${commentId} AND user_id = ${uid} LIMIT 1`) as {
    emoji: string;
  }[];
  const current = existing.length ? existing[0].emoji : null;
  if (current === emoji) {
    await sql`DELETE FROM ticket_comment_reactions WHERE comment_id = ${commentId} AND user_id = ${uid}`;
  } else {
    await sql`INSERT INTO ticket_comment_reactions (comment_id, user_id, emoji) VALUES (${commentId}, ${uid}, ${emoji})
              ON CONFLICT (comment_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now()`;
  }
  const reactions = await sql`SELECT user_id AS "userId", emoji FROM ticket_comment_reactions WHERE comment_id = ${commentId} ORDER BY created_at`;
  return res.json({ commentId, reactions });
}

// --- Aufgaben-Board ---------------------------------------------------------
// `viewerId` ($1) ist der aktuelle Nutzer – für den „ungelesen"-Zähler des
// Verlaufs (nur bei Aufgaben, an denen er beteiligt ist: Ersteller/zugewiesen).
// Deshalb beginnen die WHERE-Platzhalter der Aufrufer bei $2.
async function fetchTasks(viewerId: string, where: string, params: unknown[]) {
  const query = `
    SELECT t.id, t.title, t.notes, COALESCE(t.type, 'termin') AS "type", to_char(t.due_date, 'YYYY-MM-DD') AS "dueDate",
           to_char(t.end_date, 'YYYY-MM-DD') AS "endDate",
           t.start_time AS "startTime", t.end_time AS "endTime",
           t.iso_week AS "isoWeek", t.status, t.priority,
           COALESCE(t.links, '[]'::jsonb) AS links,
           COALESCE(t.checklist, '[]'::jsonb) AS checklist,
           COALESCE(t.rsvp, '{}'::jsonb) AS rsvp,
           t.created_by AS "createdBy", t.created_by_name AS "createdByName",
           t.created_at AS "createdAt", t.updated_at AS "updatedAt",
           COALESCE(
             json_agg(json_build_object('userId', a.user_id, 'userName', a.user_name))
             FILTER (WHERE a.user_id IS NOT NULL), '[]'
           ) AS assignees,
           (SELECT count(*)::int FROM task_comments c WHERE c.task_id = t.id AND c.deleted_at IS NULL) AS "commentCount",
           CASE WHEN t.created_by = $1 OR EXISTS (SELECT 1 FROM task_assignees ai WHERE ai.task_id = t.id AND ai.user_id = $1)
             THEN (SELECT count(*)::int FROM task_comments c
                     WHERE c.task_id = t.id AND c.author_id <> $1 AND c.deleted_at IS NULL
                       AND c.created_at > COALESCE(
                             (SELECT r.last_read_at FROM task_reads r WHERE r.task_id = t.id AND r.user_id = $1),
                             (SELECT b.since FROM task_read_baseline b WHERE b.user_id = $1),
                             t.created_at))
             ELSE 0 END AS "unread"
    FROM tasks t
    LEFT JOIN task_assignees a ON a.task_id = t.id
    ${where}
    GROUP BY t.id
    ORDER BY t.due_date NULLS LAST, t.created_at
  `;
  return sql.query(query, [viewerId, ...params]);
}

async function fetchTaskById(id: string, viewerId: string) {
  const rows = await fetchTasks(viewerId, 'WHERE t.id = $2', [id]);
  return rows[0] ?? null;
}

// Zuweisungen einer Aufgabe komplett ersetzen. Gibt die neu hinzugekommenen
// Nutzer-IDs zurück (für Benachrichtigungen).
async function replaceAssignees(
  taskId: string,
  userIds: string[],
  members: Map<string, AppUser>
): Promise<string[]> {
  const valid = [...new Set(userIds.filter((id) => members.has(id)))];
  const prev = (await sql`SELECT user_id AS "userId" FROM task_assignees WHERE task_id = ${taskId}`) as { userId: string }[];
  const prevSet = new Set(prev.map((r) => r.userId));
  await sql`DELETE FROM task_assignees WHERE task_id = ${taskId}`;
  for (const uid of valid) {
    await sql`INSERT INTO task_assignees (task_id, user_id, user_name) VALUES (${taskId}, ${uid}, ${memberName(members, uid)})`;
  }
  return valid.filter((id) => !prevSet.has(id));
}

function normalizeDueDate(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
function normalizeWeek(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-W\d{2}$/.test(v) ? v : null;
}
// Uhrzeit "HH:MM" (00:00–23:59). Alles andere -> null (= ganztägig).
function normalizeTime(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h >= 0 && h <= 23 && min >= 0 && min <= 59 ? `${m[1]}:${m[2]}` : null;
}

// --- Stichpunkt-Aufgaben (Checkliste im Termin) ---------------------------
interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  assignees: string[];
}

function sanitizeChecklist(v: unknown, members: Map<string, AppUser>): ChecklistItem[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: ChecklistItem[] = [];
  for (const raw of v.slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const id = typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) ? o.id : genId('ci');
    if (seen.has(id)) continue;
    seen.add(id);
    const assignees = Array.isArray(o.assignees)
      ? [...new Set(o.assignees.filter((x): x is string => typeof x === 'string' && members.has(x)))].slice(0, 20)
      : [];
    out.push({ id, text: typeof o.text === 'string' ? o.text.slice(0, 300) : '', done: o.done === true, assignees });
  }
  return out;
}

// Neu zugeteilte Stichpunkt-Aufgaben melden (je Person & Punkt eine eigene
// Push) und die Person automatisch zum Termin hinzufügen, damit sie ihn sieht
// und den Verlauf mitbekommt.
async function applyChecklistAssignments(
  taskId: string,
  actorId: string,
  taskTitle: string,
  type: string,
  dueDate: string | null,
  prev: ChecklistItem[],
  next: ChecklistItem[],
  members: Map<string, AppUser>
): Promise<void> {
  const before = new Map(prev.map((i) => [i.id, new Set(i.assignees)]));
  const everyone = new Set(next.flatMap((i) => i.assignees));
  for (const uid of everyone) {
    await sql`INSERT INTO task_assignees (task_id, user_id, user_name) VALUES (${taskId}, ${uid}, ${memberName(members, uid)})
              ON CONFLICT (task_id, user_id) DO NOTHING`;
  }
  const actor = memberName(members, actorId);
  for (const item of next) {
    const had = before.get(item.id) ?? new Set<string>();
    for (const uid of item.assignees) {
      if (had.has(uid)) continue;
      const what = item.text.trim() || 'Aufgabe';
      await notify(uid, actorId, 'task_assigned', 'task', taskId, `${actor} hat dir eine Aufgabe zugeteilt: „${what}“ (${taskTitle})`, {
        pushTitle: '✅ Neue Aufgabe für dich',
        url: taskDeepLink(type, dueDate, taskId),
      });
    }
  }
}

export async function tasks(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    // Beim allerersten Laden den „Start-Zeitpunkt" merken: alle bereits
    // vorhandenen Beiträge gelten dann als gelesen (kein Alt-Kommentar-Stau).
    await sql`INSERT INTO task_read_baseline (user_id) VALUES (${session.userId}) ON CONFLICT (user_id) DO NOTHING`;
    const week = normalizeWeek(req.query.week);
    const from = normalizeDueDate(req.query.from);
    const to = normalizeDueDate(req.query.to);
    let rows;
    if (week) rows = await fetchTasks(session.userId, 'WHERE t.iso_week = $2', [week]);
    // Überlappung mit dem Sichtbereich: Aufgabe startet vor/an "to" UND endet
    // (end_date, sonst due_date) nach/an "from" – so werden Mehrtages-Balken,
    // die in den Bereich hineinragen, ebenfalls geladen.
    else if (from && to) rows = await fetchTasks(session.userId, 'WHERE t.due_date <= $3 AND COALESCE(t.end_date, t.due_date) >= $2', [from, to]);
    else rows = await fetchTasks(session.userId, '', []);
    return res.json(rows);
  }

  if (req.method === 'POST') {
    const b = req.body ?? {};
    if (!isNonEmptyString(b.title)) return badRequest(res, 'Bitte einen Titel angeben.');
    const status = isTaskStatus(b.status) ? b.status : 'offen';
    const priority = isTicketPriority(b.priority) ? b.priority : 'mittel';
    const type = ['termin', 'aufgabe', 'beides'].includes(b.type) ? b.type : 'termin';
    const notes = typeof b.notes === 'string' ? b.notes.slice(0, 4000) : '';
    const dueDate = normalizeDueDate(b.dueDate);
    const isoWeek = normalizeWeek(b.isoWeek);
    // Enddatum nur behalten, wenn es NACH dem Starttag liegt (sonst eintägig).
    let endDate = normalizeDueDate(b.endDate);
    if (!dueDate || (endDate && endDate <= dueDate)) endDate = null;
    // Uhrzeiten: ohne Startzeit ist die Aufgabe ganztägig (auch keine Endzeit).
    const startTime = normalizeTime(b.startTime);
    const endTime = startTime ? normalizeTime(b.endTime) : null;
    const assigneeIds = Array.isArray(b.assignees) ? b.assignees.filter((x: unknown): x is string => typeof x === 'string') : [];
    const links = sanitizeLinks(b.links);
    const id = genId('task');
    const name = sessionName(session);
    const members = await loadMembers();
    const checklist = sanitizeChecklist(b.checklist, members);

    await sql`
      INSERT INTO tasks (id, title, notes, type, due_date, end_date, start_time, end_time, iso_week, status, priority, links, checklist, created_by, created_by_name)
      VALUES (${id}, ${b.title.trim().slice(0, 200)}, ${notes}, ${type}, ${dueDate}, ${endDate}, ${startTime}, ${endTime}, ${isoWeek}, ${status}, ${priority}, ${JSON.stringify(links)}::jsonb, ${JSON.stringify(checklist)}::jsonb, ${session.userId}, ${name})
    `;
    const added = await replaceAssignees(id, assigneeIds, members);
    for (const uid of added) {
      await notifyTaskAssigned(uid, session.userId, id, b.title.trim(), type, dueDate);
    }
    await applyChecklistAssignments(id, session.userId, b.title.trim(), type, dueDate, [], checklist, members);
    return res.json(await fetchTaskById(id, session.userId));
  }

  return res.status(405).json({ error: 'Nicht unterstützt' });
}

// Zuweisung einer Aufgabe/eines Termins melden – mit passendem Titel & Deep-Link:
// Termin ⇒ „landet am Tag" im Kalender; reine Aufgabe ⇒ Aufgaben-Tab.
async function notifyTaskAssigned(
  recipientId: string,
  actorId: string,
  taskId: string,
  title: string,
  type: string,
  dueDate: string | null
): Promise<void> {
  const isEvent = type === 'termin' || type === 'beides';
  const body = isEvent ? `Termin in dem du erwähnt wurdest: „${title}“` : `Dir wurde eine Aufgabe zugewiesen: „${title}“`;
  await notify(recipientId, actorId, 'task_assigned', 'task', taskId, body, {
    pushTitle: isEvent ? '📅 Neuer Termin' : '✅ Neue Aufgabe',
    url: taskDeepLink(type, dueDate, taskId),
  });
}

// Einzelaufgabe inkl. Kommentar-Verlauf lesen.
export async function taskGet(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (req.method !== 'GET') return res.status(405).json({ error: 'Nicht unterstützt' });
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.id ?? '');
  if (!id) return badRequest(res, 'Aufgaben-ID fehlt.');
  const t = await fetchTaskById(id, session.userId);
  if (!t) return res.status(404).json({ error: 'Aufgabe nicht gefunden.' });
  const comments = await sql`
    SELECT c.id, c.task_id AS "taskId", c.author_id AS "authorId", c.author_name AS "authorName", c.body,
           c.attach_type AS "attachType", c.attach_url AS "attachUrl", c.attach_mime AS "attachMime", c.attach_title AS "attachTitle",
           c.edited_at AS "editedAt", c.deleted_at AS "deletedAt", c.created_at AS "createdAt",
           COALESCE((SELECT json_agg(json_build_object('userId', r.user_id, 'emoji', r.emoji) ORDER BY r.created_at)
                     FROM task_comment_reactions r WHERE r.comment_id = c.id), '[]') AS reactions
    FROM task_comments c WHERE c.task_id = ${id} ORDER BY c.created_at
  `;
  // Öffnen = gelesen: Lesestand für den „ungelesen"-Zähler im Aufgaben-Tab setzen.
  await sql`INSERT INTO task_reads (user_id, task_id, last_read_at) VALUES (${session.userId}, ${id}, now())
            ON CONFLICT (user_id, task_id) DO UPDATE SET last_read_at = now()`;
  // …und offene Benachrichtigungen zu dieser Aufgabe schließen (App-Icon-Zahl).
  await markNotificationsReadForRef(session.userId, 'task', id);
  return res.json({ ...t, comments });
}

// Aufgabe aktualisieren oder löschen.
export async function task(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });

  const b = req.body ?? {};
  const id = typeof b.id === 'string' ? b.id : '';
  if (!id) return badRequest(res, 'Aufgaben-ID fehlt.');

  const rows = await sql`SELECT id, created_by AS "createdBy", title, COALESCE(type,'termin') AS "type", COALESCE(status,'') AS "prevStatus", to_char(due_date, 'YYYY-MM-DD') AS "dueDate",
                                COALESCE(checklist, '[]'::jsonb) AS checklist FROM tasks WHERE id = ${id}`;
  if (rows.length === 0) return res.status(404).json({ error: 'Aufgabe nicht gefunden.' });
  const cur = rows[0] as { createdBy: string; title: string; type: string; prevStatus: string; dueDate: string | null; checklist: ChecklistItem[] };

  // --- Zusage / Absage / „komme später" (jeder Beteiligte für sich selbst) ---
  if (b.op === 'rsvp') {
    const st = b.status === 'yes' || b.status === 'no' || b.status === 'late' ? b.status : null;
    const time = st === 'late' ? normalizeTime(b.time) : null;
    if (st) {
      const entry = { [session.userId]: { status: st, time, at: new Date().toISOString() } };
      await sql`UPDATE tasks SET rsvp = COALESCE(rsvp, '{}'::jsonb) || ${JSON.stringify(entry)}::jsonb, updated_at = now() WHERE id = ${id}`;
      // Wer antwortet, gehört dazu (sieht Termin + Verlauf).
      await sql`INSERT INTO task_assignees (task_id, user_id, user_name) VALUES (${id}, ${session.userId}, ${sessionName(session)})
                ON CONFLICT (task_id, user_id) DO NOTHING`;
      const who = sessionName(session);
      const text =
        st === 'yes' ? `${who} hat zugesagt` : st === 'no' ? `${who} hat abgesagt` : `${who} kommt später${time ? ` (ca. ${time} Uhr)` : ''}`;
      await notify(cur.createdBy, session.userId, 'task_rsvp', 'task', id, `${text}: „${cur.title}“`, {
        pushTitle: st === 'yes' ? '✅ Zusage' : st === 'no' ? '❌ Absage' : '⏰ Kommt später',
        url: taskDeepLink(cur.type, cur.dueDate, id),
      });
    } else {
      await sql`UPDATE tasks SET rsvp = COALESCE(rsvp, '{}'::jsonb) - ${session.userId}::text, updated_at = now() WHERE id = ${id}`;
    }
    return res.json(await fetchTaskById(id, session.userId));
  }

  if (b.op === 'delete') {
    if (session.role !== 'superadmin' && session.userId !== cur.createdBy) {
      return res.status(403).json({ error: 'Nur der Ersteller oder ein Super-Admin darf die Aufgabe löschen.' });
    }
    await sql`DELETE FROM tasks WHERE id = ${id}`;
    await deleteNotificationsForRef('task', id);
    return res.json({ ok: true, deleted: id });
  }

  if (b.status !== undefined && !isTaskStatus(b.status)) return badRequest(res, 'Ungültiger Status.');
  if (b.priority !== undefined && !isTicketPriority(b.priority)) return badRequest(res, 'Ungültige Priorität.');
  const title = b.title !== undefined ? String(b.title).trim().slice(0, 200) : undefined;
  if (b.title !== undefined && !title) return badRequest(res, 'Titel darf nicht leer sein.');
  const type = b.type !== undefined && ['termin', 'aufgabe', 'beides'].includes(b.type) ? b.type : undefined;
  const notes = b.notes !== undefined ? String(b.notes).slice(0, 4000) : undefined;
  const dueDate = b.dueDate !== undefined ? normalizeDueDate(b.dueDate) : undefined;
  const isoWeek = b.isoWeek !== undefined ? normalizeWeek(b.isoWeek) : undefined;
  // Enddatum: nur behalten, wenn nach dem (mit-)gesetzten Starttag.
  let endDate = b.endDate !== undefined ? normalizeDueDate(b.endDate) : undefined;
  if (endDate && dueDate && endDate <= dueDate) endDate = null;
  const startTime = b.startTime !== undefined ? normalizeTime(b.startTime) : undefined;
  let endTime = b.endTime !== undefined ? normalizeTime(b.endTime) : undefined;
  // Ganztägig (Startzeit auf null gesetzt) => Endzeit ebenfalls leeren.
  if (startTime === null) endTime = null;
  const setEndTime = b.endTime !== undefined || startTime === null;
  const links = b.links !== undefined ? sanitizeLinks(b.links) : undefined;
  const members = b.checklist !== undefined || Array.isArray(b.assignees) ? await loadMembers() : null;
  const checklist = b.checklist !== undefined && members ? sanitizeChecklist(b.checklist, members) : undefined;

  await sql`
    UPDATE tasks SET
      title = COALESCE(${title ?? null}, title),
      type = COALESCE(${type ?? null}, type),
      notes = COALESCE(${notes ?? null}, notes),
      due_date = CASE WHEN ${b.dueDate !== undefined} THEN ${dueDate ?? null}::date ELSE due_date END,
      end_date = CASE WHEN ${b.endDate !== undefined} THEN ${endDate ?? null}::date ELSE end_date END,
      start_time = CASE WHEN ${b.startTime !== undefined} THEN ${startTime ?? null} ELSE start_time END,
      end_time = CASE WHEN ${setEndTime} THEN ${endTime ?? null} ELSE end_time END,
      iso_week = CASE WHEN ${b.isoWeek !== undefined} THEN ${isoWeek ?? null} ELSE iso_week END,
      status = COALESCE(${b.status ?? null}, status),
      priority = COALESCE(${b.priority ?? null}, priority),
      links = CASE WHEN ${links !== undefined} THEN ${JSON.stringify(links ?? [])}::jsonb ELSE links END,
      checklist = CASE WHEN ${checklist !== undefined} THEN ${JSON.stringify(checklist ?? [])}::jsonb ELSE checklist END,
      updated_at = now()
    WHERE id = ${id}
  `;

  // Hero-Punkte: wird die Aufgabe/der Termin gerade auf „erledigt" gesetzt, jede
  // zugewiesene Person belohnen (einmalig – nur beim Wechsel nach erledigt).
  if (b.status === 'erledigt' && cur.prevStatus !== 'erledigt') {
    const done = (await sql`SELECT user_id AS "userId" FROM task_assignees WHERE task_id = ${id}`) as { userId: string }[];
    const reason = cur.type === 'termin' ? 'Termin abgeschlossen' : cur.type === 'beides' ? 'Erledigt ✓' : 'Aufgabe erledigt';
    await awardHeroes(done.map((d) => d.userId), reason, 'task', id, session.userId);
  }

  // Art/Datum können in DIESEM Update mitgeändert worden sein – neuere Werte
  // für den Deep-Link bevorzugen, sonst den Bestand.
  const newType = type ?? cur.type;
  const newDue = b.dueDate !== undefined ? dueDate ?? null : cur.dueDate;
  if (Array.isArray(b.assignees) && members) {
    const ids = b.assignees.filter((x: unknown): x is string => typeof x === 'string');
    const added = await replaceAssignees(id, ids, members);
    for (const uid of added) {
      await notifyTaskAssigned(uid, session.userId, id, title ?? cur.title, newType, newDue);
    }
  }
  if (checklist !== undefined && members) {
    const prev = Array.isArray(cur.checklist) ? cur.checklist : [];
    await applyChecklistAssignments(id, session.userId, title ?? cur.title, newType, newDue, prev, checklist, members);
  }
  return res.json(await fetchTaskById(id, session.userId));
}

// Vollständige SELECT-Spalten eines Aufgaben-Beitrags (mit Anhang/Status/Reaktionen).
const TASK_COMMENT_SELECT = `
  c.id, c.task_id AS "taskId", c.author_id AS "authorId", c.author_name AS "authorName", c.body,
  c.attach_type AS "attachType", c.attach_url AS "attachUrl", c.attach_mime AS "attachMime", c.attach_title AS "attachTitle",
  c.edited_at AS "editedAt", c.deleted_at AS "deletedAt", c.created_at AS "createdAt",
  COALESCE((SELECT json_agg(json_build_object('userId', r.user_id, 'emoji', r.emoji) ORDER BY r.created_at)
            FROM task_comment_reactions r WHERE r.comment_id = c.id), '[]') AS reactions
`;

// Kommentar/Verlauf zu einer Aufgabe – volle Chat-Funktionen (wie im Chat/bei den
// Ideen): schreiben mit Text und/oder Anhang (POST), eigenen Beitrag bearbeiten
// (PATCH) und für alle zurücknehmen (DELETE). Darf jeder eingeloggte Nutzer.
export async function taskComment(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  const uid = session.userId;

  // --- Bearbeiten (nur eigener, nicht gelöschter Beitrag) ------------------
  if (req.method === 'PATCH') {
    const pb = req.body ?? {};
    const commentId = typeof pb.commentId === 'string' ? pb.commentId : typeof pb.id === 'string' ? pb.id : '';
    if (!commentId) return badRequest(res, 'Beitrags-ID fehlt.');
    if (!isNonEmptyString(pb.body)) return badRequest(res, 'Bitte einen Text eingeben.');
    const own = (await sql`SELECT author_id AS "authorId", deleted_at AS "deletedAt" FROM task_comments WHERE id = ${commentId} LIMIT 1`) as {
      authorId: string;
      deletedAt: string | null;
    }[];
    if (own.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
    if (own[0].authorId !== uid) return res.status(403).json({ error: 'Nur eigene Beiträge bearbeiten.' });
    if (own[0].deletedAt) return badRequest(res, 'Gelöschte Beiträge können nicht bearbeitet werden.');
    await sql`UPDATE task_comments SET body = ${pb.body.slice(0, 4000)}, edited_at = now() WHERE id = ${commentId}`;
    const updated = await sql.query(`SELECT ${TASK_COMMENT_SELECT} FROM task_comments c WHERE c.id = $1`, [commentId]);
    return res.json(updated[0] ?? { ok: true });
  }

  // --- Für alle löschen (nur eigener Beitrag) ------------------------------
  if (req.method === 'DELETE') {
    const commentId =
      typeof req.body?.commentId === 'string' ? req.body.commentId : String(req.query.commentId ?? req.query.id ?? '');
    if (!commentId) return badRequest(res, 'Beitrags-ID fehlt.');
    const own = (await sql`SELECT author_id AS "authorId" FROM task_comments WHERE id = ${commentId} LIMIT 1`) as { authorId: string }[];
    if (own.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
    if (own[0].authorId !== uid) return res.status(403).json({ error: 'Nur eigene Beiträge löschen.' });
    await sql`UPDATE task_comments SET deleted_at = now(), body = '', attach_type = NULL, attach_url = NULL, attach_mime = NULL, attach_title = NULL WHERE id = ${commentId}`;
    await sql`DELETE FROM task_comment_reactions WHERE comment_id = ${commentId}`;
    return res.json({ ok: true, id: commentId });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });

  const b = req.body ?? {};
  const taskId = typeof b.taskId === 'string' ? b.taskId : '';
  if (!taskId) return badRequest(res, 'Aufgaben-ID fehlt.');

  // Chat-artig: Beitrag kann Text UND/ODER einen Medien-Anhang tragen.
  const hasBody = isNonEmptyString(b.body);
  const attachType = b.attachType === 'file' || b.attachType === 'audio' ? b.attachType : null;
  const attachUrl =
    attachType && typeof b.attachUrl === 'string' && /^https?:\/\//i.test(b.attachUrl.trim()) ? b.attachUrl.trim() : null;
  if (attachType && !attachUrl) return badRequest(res, 'Anhang-URL fehlt oder ist ungültig.');
  if (!hasBody && !attachType) return badRequest(res, 'Bitte einen Beitrag schreiben oder etwas anhängen.');
  const attachMime = attachType ? String(b.attachMime ?? '').slice(0, 120) || null : null;
  const attachTitle = attachType ? String(b.attachTitle ?? '').slice(0, 200) || null : null;
  const body = hasBody ? b.body.slice(0, 4000) : '';

  const rows = await sql`SELECT created_by AS "createdBy", title FROM tasks WHERE id = ${taskId}`;
  if (rows.length === 0) return res.status(404).json({ error: 'Aufgabe nicht gefunden.' });
  const t = rows[0] as { createdBy: string; title: string };

  const id = genId('kc');
  const name = sessionName(session);
  await sql`
    INSERT INTO task_comments (id, task_id, author_id, author_name, body, attach_type, attach_url, attach_mime, attach_title)
    VALUES (${id}, ${taskId}, ${uid}, ${name}, ${body}, ${attachType}, ${attachUrl}, ${attachMime}, ${attachTitle})
  `;
  await sql`UPDATE tasks SET updated_at = now() WHERE id = ${taskId}`;
  const inserted = await sql.query(`SELECT ${TASK_COMMENT_SELECT} FROM task_comments c WHERE c.id = $1`, [id]);

  // Empfänger: Ersteller + Zugewiesene + Erwähnte. Deep-Link öffnet die Aufgabe
  // (Detail-Fenster mit Chat). Preview wie im Chat.
  const members = await loadMembers();
  const assignees = (await sql`SELECT user_id AS "userId" FROM task_assignees WHERE task_id = ${taskId}`) as { userId: string }[];
  const url = `/chat?openTask=${encodeURIComponent(taskId)}`;
  const preview = hasBody
    ? String(b.body).slice(0, 120)
    : attachType === 'audio'
      ? '🎤 Sprachnachricht'
      : (attachMime ?? '').startsWith('image/')
        ? '🖼️ Bild'
        : (attachMime ?? '').startsWith('video/')
          ? '🎬 Video'
          : '📎 Datei';
  const mentioned = new Set<string>();
  if (hasBody) {
    // „@alle" in der Aufgabe = Ersteller, alle Zuständigen und alle, die hier
    // schon geschrieben haben.
    if (mentionsEveryone(b.body)) {
      const parts = (await sql`SELECT DISTINCT author_id AS "userId" FROM task_comments WHERE task_id = ${taskId}`) as { userId: string }[];
      for (const x of [t.createdBy, ...assignees.map((a) => a.userId), ...parts.map((p) => p.userId)]) if (x && x !== uid) mentioned.add(x);
    }
    for (const mid of findMentions(b.body, members)) if (mid !== uid) mentioned.add(mid);
  }
  for (const mid of mentioned) {
    await notify(mid, uid, 'mention', 'task', taskId, `${name} hat dich in der Aufgabe „${t.title}“ erwähnt: ${preview}`, {
      pushTitle: `${name} hat dich erwähnt`,
      url,
    });
  }
  const recipients = new Set<string>([t.createdBy, ...assignees.map((a) => a.userId)]);
  for (const rid of recipients) {
    if (rid === uid || mentioned.has(rid)) continue;
    await notify(rid, uid, 'task_comment', 'task', taskId, `${name}: ${preview}`, { pushTitle: `📋 ${t.title}`, url });
  }
  return res.json(inserted[0]);
}

// Emoji-Reaktion auf einen Aufgaben-Beitrag umschalten (eine pro Nutzer & Beitrag,
// wie im Chat). Gibt die vollständige Reaktionsliste des Beitrags zurück.
export async function reactTaskComment(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });
  const uid = session.userId;
  const b = req.body ?? {};
  const commentId = typeof b.commentId === 'string' ? b.commentId : '';
  const emoji = typeof b.emoji === 'string' ? b.emoji.slice(0, 16) : '';
  if (!commentId || !emoji) return badRequest(res, 'Beitrag oder Emoji fehlt.');
  const rows = (await sql`SELECT 1 FROM task_comments WHERE id = ${commentId} AND deleted_at IS NULL LIMIT 1`) as unknown[];
  if (rows.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
  const existing = (await sql`SELECT emoji FROM task_comment_reactions WHERE comment_id = ${commentId} AND user_id = ${uid} LIMIT 1`) as {
    emoji: string;
  }[];
  const current = existing.length ? existing[0].emoji : null;
  if (current === emoji) {
    await sql`DELETE FROM task_comment_reactions WHERE comment_id = ${commentId} AND user_id = ${uid}`;
  } else {
    await sql`INSERT INTO task_comment_reactions (comment_id, user_id, emoji) VALUES (${commentId}, ${uid}, ${emoji})
              ON CONFLICT (comment_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now()`;
  }
  const reactions = await sql`SELECT user_id AS "userId", emoji FROM task_comment_reactions WHERE comment_id = ${commentId} ORDER BY created_at`;
  return res.json({ commentId, reactions });
}

// --- Benachrichtigungen -----------------------------------------------------
export async function notifications(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const items = await sql`
      SELECT id, kind, ref_type AS "refType", ref_id AS "refId", body, is_read AS "isRead", created_at AS "createdAt"
      FROM notifications WHERE user_id = ${session.userId}
      ORDER BY created_at DESC LIMIT 50
    `;
    const cnt = await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${session.userId} AND is_read = false`;
    return res.json({ items, unreadCount: (cnt[0] as { n: number }).n });
  }

  if (req.method === 'POST') {
    const b = req.body ?? {};
    if (b.all === true) {
      await sql`UPDATE notifications SET is_read = true WHERE user_id = ${session.userId} AND is_read = false`;
      return res.json({ ok: true });
    }
    if (typeof b.id === 'string') {
      await sql`UPDATE notifications SET is_read = true WHERE id = ${b.id} AND user_id = ${session.userId}`;
      return res.json({ ok: true });
    }
    return badRequest(res, 'Nichts zu markieren.');
  }

  return res.status(405).json({ error: 'Nicht unterstützt' });
}

// --- Ideen (Brainstorm) -----------------------------------------------------
// Eine Idee sehen/bearbeiten dürfen nur ihre Mitglieder (der Ersteller wählt sie
// beim Anlegen). Verlauf = idea_comments (chat-artig), Fazit = ideas.summary.
const IDEA_STATUS = ['offen', 'in_bearbeitung', 'erledigt', 'verworfen'];

async function isIdeaMember(ideaId: string, userId: string): Promise<boolean> {
  const rows = await sql`SELECT 1 FROM idea_members WHERE idea_id = ${ideaId} AND user_id = ${userId} LIMIT 1`;
  return rows.length > 0;
}

async function fetchIdeaById(id: string) {
  const rows = await sql`
    SELECT i.id, i.title, i.summary, i.status,
           COALESCE(i.links, '[]'::jsonb) AS links,
           i.created_by AS "createdBy", i.created_by_name AS "createdByName",
           i.linked_task_id AS "linkedTaskId",
           i.created_at AS "createdAt", i.updated_at AS "updatedAt",
           COALESCE((SELECT json_agg(json_build_object('userId', m.user_id, 'userName', m.user_name))
                     FROM idea_members m WHERE m.idea_id = i.id), '[]') AS members,
           (SELECT count(*)::int FROM idea_comments c WHERE c.idea_id = i.id) AS "commentCount"
    FROM ideas i WHERE i.id = ${id}`;
  return rows[0] ?? null;
}

// Mitglieder einer Idee komplett setzen (Ersteller bleibt immer dabei).
async function setIdeaMembers(ideaId: string, ownerId: string, wantedIds: string[], members: Map<string, AppUser>): Promise<string[]> {
  const ids = new Set<string>([ownerId]);
  for (const m of wantedIds) if (typeof m === 'string' && members.has(m)) ids.add(m);
  const prev = (await sql`SELECT user_id AS "userId" FROM idea_members WHERE idea_id = ${ideaId}`) as { userId: string }[];
  const prevSet = new Set(prev.map((r) => r.userId));
  // Entfernte löschen, neue anlegen (Lesestand der Bleibenden bleibt erhalten).
  for (const r of prev) if (!ids.has(r.userId)) await sql`DELETE FROM idea_members WHERE idea_id = ${ideaId} AND user_id = ${r.userId}`;
  for (const uid of ids) {
    if (prevSet.has(uid)) continue;
    const nm = uid === ownerId ? memberName(members, ownerId) : memberName(members, uid);
    await sql`INSERT INTO idea_members (idea_id, user_id, user_name) VALUES (${ideaId}, ${uid}, ${nm}) ON CONFLICT DO NOTHING`;
  }
  return [...ids].filter((id) => !prevSet.has(id)); // neu hinzugekommene
}

export async function ideas(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  const uid = session.userId;

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const rows = await sql`
      SELECT i.id, i.title, i.summary, i.status,
             COALESCE(i.links, '[]'::jsonb) AS links,
             i.created_by AS "createdBy", i.created_by_name AS "createdByName",
             i.linked_task_id AS "linkedTaskId",
             i.created_at AS "createdAt", i.updated_at AS "updatedAt",
             COALESCE((SELECT json_agg(json_build_object('userId', m.user_id, 'userName', m.user_name))
                       FROM idea_members m WHERE m.idea_id = i.id), '[]') AS members,
             (SELECT count(*)::int FROM idea_comments c WHERE c.idea_id = i.id) AS "commentCount",
             (SELECT count(*)::int FROM idea_comments c
                WHERE c.idea_id = i.id AND c.author_id <> ${uid} AND c.created_at > me.last_read_at) AS "unread"
      FROM ideas i
      JOIN idea_members me ON me.idea_id = i.id AND me.user_id = ${uid}
      ORDER BY CASE i.status WHEN 'offen' THEN 0 WHEN 'in_bearbeitung' THEN 1 WHEN 'erledigt' THEN 2 ELSE 3 END,
               i.updated_at DESC`;
    return res.json(rows);
  }

  if (req.method === 'POST') {
    const b = req.body ?? {};
    if (!isNonEmptyString(b.title)) return badRequest(res, 'Bitte einen Titel für die Idee angeben.');
    if (session.userId === 'bootstrap') return badRequest(res, 'Bitte mit einem echten Account anmelden.');
    const members = await loadMembers();
    const meName = sessionName(session);
    const id = genId('idea');
    const title = b.title.trim().slice(0, 200);
    await sql`INSERT INTO ideas (id, title, created_by, created_by_name) VALUES (${id}, ${title}, ${uid}, ${meName})`;
    const wanted = Array.isArray(b.memberIds) ? b.memberIds : [];
    const added = await setIdeaMembers(id, uid, wanted, members);
    for (const mid of added) {
      if (mid === uid) continue;
      await notify(mid, uid, 'idea', 'idea', id, `${meName} hat dich zur Idee „${title}“ hinzugefügt.`, { pushTitle: '💡 Neue Idee' });
    }
    return res.json(await fetchIdeaById(id));
  }

  return res.status(405).json({ error: 'Nicht unterstützt' });
}

export async function idea(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  const uid = session.userId;

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const id = String(req.query.id ?? '');
    if (!id) return badRequest(res, 'Ideen-ID fehlt.');
    if (!(await isIdeaMember(id, uid))) return res.status(403).json({ error: 'Kein Zugriff auf diese Idee.' });
    const base = await fetchIdeaById(id);
    if (!base) return res.status(404).json({ error: 'Idee nicht gefunden.' });
    const comments = await sql`
      SELECT c.id, c.idea_id AS "ideaId", c.author_id AS "authorId", c.author_name AS "authorName", c.body,
             c.attach_type AS "attachType", c.attach_url AS "attachUrl", c.attach_mime AS "attachMime", c.attach_title AS "attachTitle",
             c.edited_at AS "editedAt", c.deleted_at AS "deletedAt", c.created_at AS "createdAt",
             COALESCE((SELECT json_agg(json_build_object('userId', r.user_id, 'emoji', r.emoji) ORDER BY r.created_at)
                       FROM idea_comment_reactions r WHERE r.comment_id = c.id), '[]') AS reactions
      FROM idea_comments c WHERE c.idea_id = ${id} ORDER BY c.created_at`;
    await sql`UPDATE idea_members SET last_read_at = now() WHERE idea_id = ${id} AND user_id = ${uid}`;
    // Öffnen = gelesen: offene Benachrichtigungen zu dieser Idee schließen.
    await markNotificationsReadForRef(uid, 'idea', id);
    return res.json({ ...base, comments });
  }

  if (req.method === 'POST') {
    const b = req.body ?? {};
    const id = typeof b.id === 'string' ? b.id : '';
    if (!id) return badRequest(res, 'Ideen-ID fehlt.');
    if (!(await isIdeaMember(id, uid))) return res.status(403).json({ error: 'Kein Zugriff auf diese Idee.' });
    const rows = await sql`SELECT created_by AS "createdBy", title, summary, status FROM ideas WHERE id = ${id}`;
    if (rows.length === 0) return res.status(404).json({ error: 'Idee nicht gefunden.' });
    const cur = rows[0] as { createdBy: string; title: string; summary: string; status: string };
    const isOwner = cur.createdBy === uid || session.role === 'superadmin';

    // Löschen (nur Ersteller oder Super-Admin).
    if (b.op === 'delete') {
      if (!isOwner) return res.status(403).json({ error: 'Nur der Ersteller darf die Idee löschen.' });
      await sql`DELETE FROM ideas WHERE id = ${id}`;
      await deleteNotificationsForRef('idea', id);
      return res.json({ ok: true, deleted: id });
    }

    // In Aufgabe/Termin umwandeln (verknüpft die Idee mit der neuen Aufgabe).
    if (b.op === 'convert') {
      const type = ['termin', 'aufgabe', 'beides'].includes(b.convertType) ? b.convertType : 'aufgabe';
      const members = await loadMembers();
      const mem = (await sql`SELECT user_id AS "userId" FROM idea_members WHERE idea_id = ${id}`) as { userId: string }[];
      const taskId = genId('task');
      const name = sessionName(session);
      const notes = cur.summary
        ? `Aus Idee „${cur.title}“:\n\n${cur.summary}`
        : `Aus Idee „${cur.title}“.`;
      await sql`
        INSERT INTO tasks (id, title, notes, type, status, priority, created_by, created_by_name)
        VALUES (${taskId}, ${cur.title}, ${notes}, ${type}, 'offen', 'mittel', ${uid}, ${name})`;
      for (const m of mem) {
        if (members.has(m.userId)) {
          await sql`INSERT INTO task_assignees (task_id, user_id, user_name) VALUES (${taskId}, ${m.userId}, ${memberName(members, m.userId)})`;
        }
      }
      await sql`UPDATE ideas SET linked_task_id = ${taskId}, status = 'erledigt', updated_at = now() WHERE id = ${id}`;
      // Zugewiesene über die neue Aufgabe informieren.
      for (const m of mem) {
        if (m.userId !== uid) await notify(m.userId, uid, 'task_assigned', 'task', taskId, `Aus der Idee „${cur.title}“ wurde eine Aufgabe.`);
      }
      // Hero-Punkte: umgesetzte Idee belohnt alle Mitglieder (nur wenn sie nicht
      // ohnehin schon „erledigt" war).
      if (cur.status !== 'erledigt') await awardHeroes(mem.map((m) => m.userId), 'Idee umgesetzt', 'idea', id, uid);
      return res.json(await fetchIdeaById(id));
    }

    // Teil-Aktualisierung: Titel, Status, Fazit, Mitglieder.
    if (b.status !== undefined && !IDEA_STATUS.includes(b.status)) return badRequest(res, 'Ungültiger Status.');
    const title = b.title !== undefined ? String(b.title).trim().slice(0, 200) : undefined;
    if (b.title !== undefined && !title) return badRequest(res, 'Titel darf nicht leer sein.');
    const summary = b.summary !== undefined ? String(b.summary).slice(0, 8000) : undefined;
    const links = b.links !== undefined ? sanitizeLinks(b.links) : undefined;

    await sql`
      UPDATE ideas SET
        title = COALESCE(${title ?? null}, title),
        status = COALESCE(${b.status ?? null}, status),
        summary = CASE WHEN ${b.summary !== undefined} THEN ${summary ?? ''} ELSE summary END,
        links = CASE WHEN ${links !== undefined} THEN ${JSON.stringify(links ?? [])}::jsonb ELSE links END,
        updated_at = now()
      WHERE id = ${id}`;

    // Hero-Punkte: frisch umgesetzte Idee belohnt alle Mitglieder (nur beim
    // Wechsel nach „erledigt").
    if (b.status === 'erledigt' && cur.status !== 'erledigt') {
      const mem = (await sql`SELECT user_id AS "userId" FROM idea_members WHERE idea_id = ${id}`) as { userId: string }[];
      await awardHeroes(mem.map((m) => m.userId), 'Idee umgesetzt', 'idea', id, uid);
    }

    // Mitglieder ändern darf nur der Ersteller.
    if (Array.isArray(b.memberIds) && isOwner) {
      const members = await loadMembers();
      const added = await setIdeaMembers(id, cur.createdBy, b.memberIds, members);
      const meName = sessionName(session);
      for (const mid of added) {
        if (mid === uid) continue;
        await notify(mid, uid, 'idea', 'idea', id, `${meName} hat dich zur Idee „${cur.title}“ hinzugefügt.`, { pushTitle: '💡 Neue Idee' });
      }
    }
    return res.json(await fetchIdeaById(id));
  }

  return res.status(405).json({ error: 'Nicht unterstützt' });
}

// Beitrag zum Brainstorm einer Idee. Benachrichtigt die übrigen Mitglieder per
// Handy-Push (wie im Chat), Erwähnungen zusätzlich über die Glocke.
export async function ideaComment(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  const uid = session.userId;

  // --- Bearbeiten (nur eigener, nicht gelöschter Beitrag) ------------------
  if (req.method === 'PATCH') {
    const pb = req.body ?? {};
    const commentId = typeof pb.commentId === 'string' ? pb.commentId : typeof pb.id === 'string' ? pb.id : '';
    if (!commentId) return badRequest(res, 'Beitrags-ID fehlt.');
    if (!isNonEmptyString(pb.body)) return badRequest(res, 'Bitte einen Text eingeben.');
    const own = (await sql`SELECT author_id AS "authorId", deleted_at AS "deletedAt" FROM idea_comments WHERE id = ${commentId} LIMIT 1`) as {
      authorId: string;
      deletedAt: string | null;
    }[];
    if (own.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
    if (own[0].authorId !== uid) return res.status(403).json({ error: 'Nur eigene Beiträge bearbeiten.' });
    if (own[0].deletedAt) return badRequest(res, 'Gelöschte Beiträge können nicht bearbeitet werden.');
    await sql`UPDATE idea_comments SET body = ${pb.body.slice(0, 8000)}, edited_at = now() WHERE id = ${commentId}`;
    const updated = await sql`
      SELECT c.id, c.idea_id AS "ideaId", c.author_id AS "authorId", c.author_name AS "authorName", c.body,
             c.attach_type AS "attachType", c.attach_url AS "attachUrl", c.attach_mime AS "attachMime", c.attach_title AS "attachTitle",
             c.edited_at AS "editedAt", c.deleted_at AS "deletedAt", c.created_at AS "createdAt",
             COALESCE((SELECT json_agg(json_build_object('userId', r.user_id, 'emoji', r.emoji) ORDER BY r.created_at)
                       FROM idea_comment_reactions r WHERE r.comment_id = c.id), '[]') AS reactions
      FROM idea_comments c WHERE c.id = ${commentId}`;
    return res.json(updated[0] ?? { ok: true });
  }

  // --- Für alle löschen (nur eigener Beitrag) ------------------------------
  if (req.method === 'DELETE') {
    const commentId =
      typeof req.body?.commentId === 'string' ? req.body.commentId : String(req.query.commentId ?? req.query.id ?? '');
    if (!commentId) return badRequest(res, 'Beitrags-ID fehlt.');
    const own = (await sql`SELECT author_id AS "authorId" FROM idea_comments WHERE id = ${commentId} LIMIT 1`) as { authorId: string }[];
    if (own.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
    if (own[0].authorId !== uid) return res.status(403).json({ error: 'Nur eigene Beiträge löschen.' });
    await sql`UPDATE idea_comments SET deleted_at = now(), body = '', attach_type = NULL, attach_url = NULL, attach_mime = NULL, attach_title = NULL WHERE id = ${commentId}`;
    await sql`DELETE FROM idea_comment_reactions WHERE comment_id = ${commentId}`;
    return res.json({ ok: true, id: commentId });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });

  const b = req.body ?? {};
  const ideaId = typeof b.ideaId === 'string' ? b.ideaId : '';
  if (!ideaId) return badRequest(res, 'Ideen-ID fehlt.');
  if (!(await isIdeaMember(ideaId, uid))) return res.status(403).json({ error: 'Kein Zugriff auf diese Idee.' });

  // Chat-artig: Beitrag kann Text UND/ODER einen Medien-Anhang tragen.
  const hasBody = isNonEmptyString(b.body);
  const attachType = b.attachType === 'file' || b.attachType === 'audio' ? b.attachType : null;
  const attachUrl =
    attachType && typeof b.attachUrl === 'string' && /^https?:\/\//i.test(b.attachUrl.trim()) ? b.attachUrl.trim() : null;
  if (attachType && !attachUrl) return badRequest(res, 'Anhang-URL fehlt oder ist ungültig.');
  if (!hasBody && !attachType) return badRequest(res, 'Bitte einen Beitrag schreiben oder etwas anhängen.');
  const attachMime = attachType ? String(b.attachMime ?? '').slice(0, 120) || null : null;
  const attachTitle = attachType ? String(b.attachTitle ?? '').slice(0, 200) || null : null;
  const body = hasBody ? b.body.slice(0, 8000) : '';

  const rows = await sql`SELECT title FROM ideas WHERE id = ${ideaId}`;
  if (rows.length === 0) return res.status(404).json({ error: 'Idee nicht gefunden.' });
  const title = (rows[0] as { title: string }).title;

  const id = genId('ic');
  const name = sessionName(session);
  const inserted = await sql`
    INSERT INTO idea_comments (id, idea_id, author_id, author_name, body, attach_type, attach_url, attach_mime, attach_title)
    VALUES (${id}, ${ideaId}, ${uid}, ${name}, ${body}, ${attachType}, ${attachUrl}, ${attachMime}, ${attachTitle})
    RETURNING id, idea_id AS "ideaId", author_id AS "authorId", author_name AS "authorName", body,
              attach_type AS "attachType", attach_url AS "attachUrl", attach_mime AS "attachMime", attach_title AS "attachTitle",
              edited_at AS "editedAt", deleted_at AS "deletedAt", created_at AS "createdAt", '[]'::json AS reactions`;
  await sql`UPDATE ideas SET updated_at = now() WHERE id = ${ideaId}`;

  const members = await loadMembers();
  const mem = (await sql`SELECT user_id AS "userId" FROM idea_members WHERE idea_id = ${ideaId}`) as { userId: string }[];
  const preview = hasBody
    ? String(b.body).slice(0, 120)
    : attachType === 'audio'
      ? '🎤 Sprachnachricht'
      : (attachMime ?? '').startsWith('image/')
        ? '🖼️ Bild'
        : (attachMime ?? '').startsWith('video/')
          ? '🎬 Video'
          : '📎 Datei';
  const mentioned = new Set<string>();
  if (hasBody) {
    // „@alle" in der Idee = alle Beteiligten dieser Idee.
    if (mentionsEveryone(b.body)) for (const m of mem) if (m.userId !== uid) mentioned.add(m.userId);
    for (const mid of findMentions(b.body, members)) {
      if (mid !== uid && mem.some((m) => m.userId === mid)) mentioned.add(mid);
    }
  }
  for (const mid of mentioned) {
    await notify(mid, uid, 'mention', 'idea', ideaId, `${name} hat dich in der Idee „${title}“ erwähnt: ${preview}`, {
      pushTitle: `${name} hat dich erwähnt`,
    });
  }
  for (const m of mem) {
    if (m.userId === uid || mentioned.has(m.userId)) continue;
    await sendPushToUser(m.userId, { title: `💡 ${title}`, body: `${name}: ${preview}`, url: `/chat?tab=ideen&openIdea=${encodeURIComponent(ideaId)}` });
  }
  return res.json(inserted[0]);
}

// Emoji-Reaktion auf einen Ideen-Beitrag umschalten (eine pro Nutzer & Beitrag,
// wie im Chat). Gibt die vollständige Reaktionsliste des Beitrags zurück.
export async function reactIdeaComment(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nicht unterstützt' });
  const uid = session.userId;
  const b = req.body ?? {};
  const commentId = typeof b.commentId === 'string' ? b.commentId : '';
  const emoji = typeof b.emoji === 'string' ? b.emoji.slice(0, 16) : '';
  if (!commentId || !emoji) return badRequest(res, 'Beitrag oder Emoji fehlt.');
  const rows = (await sql`SELECT idea_id AS "ideaId" FROM idea_comments WHERE id = ${commentId} AND deleted_at IS NULL LIMIT 1`) as {
    ideaId: string;
  }[];
  if (rows.length === 0) return res.status(404).json({ error: 'Beitrag nicht gefunden.' });
  if (!(await isIdeaMember(rows[0].ideaId, uid))) return res.status(403).json({ error: 'Kein Zugriff auf diese Idee.' });
  const existing = (await sql`SELECT emoji FROM idea_comment_reactions WHERE comment_id = ${commentId} AND user_id = ${uid} LIMIT 1`) as {
    emoji: string;
  }[];
  const current = existing.length ? existing[0].emoji : null;
  if (current === emoji) {
    await sql`DELETE FROM idea_comment_reactions WHERE comment_id = ${commentId} AND user_id = ${uid}`;
  } else {
    await sql`INSERT INTO idea_comment_reactions (comment_id, user_id, emoji) VALUES (${commentId}, ${uid}, ${emoji})
              ON CONFLICT (comment_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now()`;
  }
  const reactions = await sql`SELECT user_id AS "userId", emoji FROM idea_comment_reactions WHERE comment_id = ${commentId} ORDER BY created_at`;
  return res.json({ commentId, reactions });
}
