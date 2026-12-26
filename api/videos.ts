import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from './_lib/db.js';
import { denyWithoutTeamApp, getSession, requireHumanSuperadmin, requireSuperadmin } from './_lib/auth.js';
import { badRequest } from './_lib/validate.js';
import { BUNNY_KEY, readVideoStats, saveBunnyKey, type VideoLink } from './_lib/videoStats.js';

// Spiel-Videos (Bunny Stream): Zuordnung Spiel-ID → Bunny-Video.
// Alles liegt in EINEM settings-Eintrag (key 'match-videos') – keine Schema-Änderung.
// Sichtbarkeit: Solange `public` false ist, liefert GET die Videos NUR an
// Super-Admins aus; alle anderen bekommen `video: null` (nichts sickert durch).
//
// GET  /api/videos?matchId=…   → { video, public, intro }
// GET  /api/videos             → ganze Liste (nur Super-Admins)
// GET  /api/videos?stats=1[&days=7|30|90][&detail=1] → Aufrufe und Wiedergabe (Team-App), siehe _lib/videoStats.ts
// POST /api/videos?stats=1     → { bunnyKey } Read-only-Schlüssel hinterlegen (nur angemeldete Super-Admins)
// POST /api/videos             → { matchId, libraryId, videoId, quality? } setzen,
//                                 { matchId, quality } nur die Qualität eines bestehenden Eintrags setzen,
//                                 { matchId, remove: true } entfernen,
//                                 { public: true|false } Sichtbarkeit,
//                                 { intro: true|false } Intro (VideoIntro) vor jedem Spiel an/aus (Standard: an),
//                                 { cdnHost: 'vz-….b-cdn.net' } Bunny-CDN für den Download (nur Super-Admins)
//                                 { matchId, clips: Clip[] } Tor-/Aktions-Clips eines Spiels ersetzen (Download-Auswahl),
//                                 { matchId, goalsVideoId: uuid | null } „Alle Tore" als eine Datei setzen/entfernen
//                                 { matchId, goals: Goal[] } Tor-Markierungen ersetzen (Tor-Leiste unter dem Video)
//                                 { goalsByMatch: { [matchId]: Goal[] } } Tor-Markierungen vieler Spiele (kurze Antwort)
//                                 { matchId, libraryId, videoId, quality?, goals? } Video setzen und gleich die Tor-Markierungen
//                                   für dessen Zeitachse mitgeben (ein Aufruf statt zwei)
//                                 { matchId, rawVideoId: uuid | null, rawQuality? } Roh-Fassung (ohne Einblendungen) für den
//                                   Download setzen/entfernen; Hauptvideo = Stream-Bild
//                                 short: true bei jedem Aufruf mit matchId → Antwort nur { ok, matchId, item } statt des ganzen Stores
//
// Clips: je Tor/Aktion ein eigenes kurzes Bunny-Video (gleiche Bibliothek, gleicher
// CDN-Host). Sie bleiben erhalten, wenn das Spiel-Video neu zugeordnet wird.
// Goals: Sprungmarken im Spiel-Video (t = Sekunde im Video, label z. B. „1:0 Ninetys F.C.“).
// Sie hängen an der Zeitachse genau dieses Videos – wird ein ANDERES Video zugeordnet,
// fallen sie weg (sonst zeigen sie auf falsche Stellen).

// quality: Auflösung der Originaldatei (Download-Knopf zeigt sie an), z. B. „4K“ oder „1080p“.
type Quality = '4K' | '1440p' | '1080p' | '720p';
type ClipKind = 'goal' | 'action';
type Clip = { id: string; kind: ClipKind; videoId: string; label: string; minute?: number; team?: 'home' | 'away' };
type Goal = { t: number; label: string };
type MatchVideo = {
  libraryId: string;
  videoId: string;
  addedAt: string;
  quality?: Quality;
  clips?: Clip[];
  goalsVideoId?: string;
  goals?: Goal[];
  rawVideoId?: string;
  rawQuality?: Quality;
};
type Store = { public: boolean; intro: boolean; cdnHost: string; items: Record<string, MatchVideo> };

const KEY = 'match-videos';
const LIBRARY_ID = /^\d{1,12}$/;
const VIDEO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MATCH_ID = /^[\w.:-]{1,120}$/;
const CDN_HOST = /^vz-[a-z0-9-]{3,40}\.b-cdn\.net$/;
const QUALITIES: readonly Quality[] = ['4K', '1440p', '1080p', '720p'];
const CLIP_ID = /^[\w-]{1,40}$/;
const MAX_CLIPS = 60;
const MAX_GOALS = 60;
const MAX_GOAL_T = 36000;

// Tor-Markierungen: gültige Liste (nach Zeit sortiert) oder null bei ungültiger
// Eingabe (strict); beim Lesen werden ungültige Einträge still übersprungen.
function toGoals(v: unknown, strict: boolean): Goal[] | null {
  if (!Array.isArray(v)) return strict ? null : [];
  if (v.length > MAX_GOALS) return strict ? null : [];
  const out: Goal[] = [];
  for (const raw of v) {
    const g = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const t = typeof g.t === 'number' ? g.t : NaN;
    const label = typeof g.label === 'string' ? g.label.trim() : '';
    const ok = Number.isFinite(t) && t >= 0 && t <= MAX_GOAL_T && label.length <= 60;
    if (!ok) {
      if (strict) return null;
      continue;
    }
    out.push({ t: Math.round(t * 10) / 10, label });
  }
  return out.sort((a, b) => a.t - b.t);
}

// Liefert die gültigen Clips oder null, wenn die Liste ungültig ist (strict) –
// beim Lesen aus der Datenbank werden ungültige Einträge still übersprungen.
function toClips(v: unknown, strict: boolean): Clip[] | null {
  if (!Array.isArray(v)) return strict ? null : [];
  if (v.length > MAX_CLIPS) return strict ? null : [];
  const out: Clip[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const id = typeof c.id === 'string' ? c.id.trim() : '';
    const videoId = typeof c.videoId === 'string' ? c.videoId.trim() : '';
    const label = typeof c.label === 'string' ? c.label.trim() : '';
    const kind: ClipKind | null = c.kind === undefined || c.kind === 'goal' ? 'goal' : c.kind === 'action' ? 'action' : null;
    const minuteOk = c.minute === undefined || c.minute === null || (Number.isInteger(c.minute) && (c.minute as number) >= 0 && (c.minute as number) <= 200);
    const teamOk = c.team === undefined || c.team === null || c.team === 'home' || c.team === 'away';
    const ok = CLIP_ID.test(id) && !seen.has(id) && VIDEO_ID.test(videoId) && label.length > 0 && label.length <= 80 && kind && minuteOk && teamOk;
    if (!ok) {
      if (strict) return null;
      continue;
    }
    seen.add(id);
    out.push({
      id,
      kind: kind as ClipKind,
      videoId,
      label,
      ...(typeof c.minute === 'number' ? { minute: c.minute } : {}),
      ...(c.team === 'home' || c.team === 'away' ? { team: c.team } : {}),
    });
  }
  return out;
}

function toQuality(v: unknown): Quality | undefined {
  return typeof v === 'string' && (QUALITIES as readonly string[]).includes(v) ? (v as Quality) : undefined;
}

function toStore(raw: unknown): Store {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Store>;
  const items: Record<string, MatchVideo> = {};
  if (r.items && typeof r.items === 'object') {
    for (const [id, v] of Object.entries(r.items)) {
      if (!MATCH_ID.test(id) || !v || typeof v !== 'object') continue;
      const { libraryId, videoId, addedAt, quality, clips, goalsVideoId, goals, rawVideoId, rawQuality } = v as Partial<MatchVideo>;
      if (typeof libraryId === 'string' && LIBRARY_ID.test(libraryId) && typeof videoId === 'string' && VIDEO_ID.test(videoId)) {
        const q = toQuality(quality);
        const cl = toClips(clips, false) ?? [];
        const gv = typeof goalsVideoId === 'string' && VIDEO_ID.test(goalsVideoId) ? goalsVideoId : '';
        const gl = toGoals(goals, false) ?? [];
        const rv = typeof rawVideoId === 'string' && VIDEO_ID.test(rawVideoId) ? rawVideoId : '';
        const rq = toQuality(rawQuality);
        items[id] = {
          libraryId,
          videoId,
          addedAt: typeof addedAt === 'string' ? addedAt : '',
          ...(q ? { quality: q } : {}),
          ...(cl.length ? { clips: cl } : {}),
          ...(gv ? { goalsVideoId: gv } : {}),
          ...(gl.length ? { goals: gl } : {}),
          ...(rv ? { rawVideoId: rv, ...(rq ? { rawQuality: rq } : {}) } : {}),
        };
      }
    }
  }
  const cdnHost = typeof r.cdnHost === 'string' && CDN_HOST.test(r.cdnHost) ? r.cdnHost : '';
  // Intro ist an, solange es nicht ausdrücklich abgeschaltet wurde.
  return { public: r.public === true, intro: r.intro !== false, cdnHost, items };
}

async function readStore(): Promise<Store> {
  const rows = await sql`SELECT value FROM settings WHERE key = ${KEY}`;
  return toStore(rows[0]?.value);
}

async function writeStore(store: Store): Promise<void> {
  await sql`
    INSERT INTO settings (key, value) VALUES (${KEY}, ${JSON.stringify(store)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
}

// Bibliothek der meisten Spiel-Videos – in der Praxis gibt es genau eine.
function mainLibrary(store: Store): string {
  const count = new Map<string, number>();
  for (const v of Object.values(store.items)) count.set(v.libraryId, (count.get(v.libraryId) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

const STATS_DAYS = [7, 30, 90];
async function stats(req: VercelRequest, res: VercelResponse) {
  if (await denyWithoutTeamApp(req, res)) return;
  const wanted = Number(req.query.days);
  const days = STATS_DAYS.includes(wanted) ? wanted : 30;
  const store = await readStore();
  const links: VideoLink[] = Object.entries(store.items).map(([matchId, v]) => ({
    matchId,
    videoIds: [v.videoId, v.rawVideoId, v.goalsVideoId, ...(v.clips ?? []).map((c) => c.videoId)].filter((x): x is string => !!x),
  }));
  const session = await getSession(req);
  const result = await readVideoStats(mainLibrary(store), links, days, req.query.detail === '1');
  return res.json({ ...result, canConnect: session?.role === 'superadmin' && !session.agent });
}

const connect = requireHumanSuperadmin(async (req: VercelRequest, res: VercelResponse) => {
  const key = typeof req.body?.bunnyKey === 'string' ? req.body.bunnyKey.trim() : '';
  if (!BUNNY_KEY.test(key)) return badRequest(res, 'Das sieht nicht wie ein Bunny-Schlüssel aus.');
  const library = mainLibrary(await readStore());
  if (!library) return badRequest(res, 'Es ist noch kein Spiel-Video hinterlegt.');
  const result = await saveBunnyKey(library, key);
  if (result === 'invalid') return badRequest(res, 'Bunny lehnt den Schlüssel ab. Bitte den „Read-only API Key“ der Bibliothek kopieren.');
  if (result === 'unreachable') return res.status(502).json({ error: 'Bunny ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.' });
  if (result === 'no-secret') return res.status(500).json({ error: 'Der Schlüssel konnte nicht gespeichert werden.' });
  return res.json({ ok: true });
});

const save = requireSuperadmin(async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const store = await readStore();

  if (b.matchId === undefined && (typeof b.public === 'boolean' || typeof b.intro === 'boolean' || typeof b.cdnHost === 'string')) {
    if (typeof b.cdnHost === 'string') {
      const host = b.cdnHost.trim().toLowerCase();
      if (host && !CDN_HOST.test(host)) return badRequest(res, 'Ungültiger Bunny-CDN-Host.');
      store.cdnHost = host;
    }
    if (typeof b.public === 'boolean') store.public = b.public;
    if (typeof b.intro === 'boolean') store.intro = b.intro;
    await writeStore(store);
    return res.json(store);
  }

  // Tor-Markierungen für viele Spiele auf einmal (z. B. nach einem Spieltag):
  // { goalsByMatch: { [matchId]: Goal[] } } – kurze Antwort statt des ganzen Stores.
  if (b.matchId === undefined && b.goalsByMatch && typeof b.goalsByMatch === 'object' && !Array.isArray(b.goalsByMatch)) {
    const entries = Object.entries(b.goalsByMatch as Record<string, unknown>);
    if (entries.length > 200) return badRequest(res, 'Zu viele Spiele auf einmal (höchstens 200).');
    const updated: string[] = [];
    const skipped: string[] = [];
    for (const [id, raw] of entries) {
      const goals = toGoals(raw, true);
      const existing = store.items[id];
      if (!MATCH_ID.test(id) || !existing || !goals) {
        skipped.push(id);
        continue;
      }
      const next: MatchVideo = { ...existing };
      if (goals.length) next.goals = goals;
      else delete next.goals;
      store.items[id] = next;
      updated.push(id);
    }
    if (updated.length) await writeStore(store);
    return res.json({ ok: true, updated, skipped });
  }

  const matchId = typeof b.matchId === 'string' ? b.matchId.trim() : '';
  if (!MATCH_ID.test(matchId)) return badRequest(res, 'Ungültige Spiel-ID.');
  // short: true → nur den betroffenen Eintrag zurückgeben (für Werkzeuge, die viele Spiele nacheinander zuordnen).
  const reply = () => (b.short === true
    ? res.json({ ok: true, matchId, item: store.items[matchId] ?? null })
    : res.json(store));

  // Roh-Fassung (ohne Einblendungen) eines bestehenden Eintrags setzen oder entfernen.
  if (b.rawVideoId !== undefined && b.videoId === undefined) {
    const existing = store.items[matchId];
    if (!existing) return badRequest(res, 'Für dieses Spiel ist noch kein Video hinterlegt.');
    const next: MatchVideo = { ...existing };
    if (b.rawVideoId === null || b.rawVideoId === '') {
      delete next.rawVideoId;
      delete next.rawQuality;
    } else if (typeof b.rawVideoId === 'string' && VIDEO_ID.test(b.rawVideoId.trim())) {
      next.rawVideoId = b.rawVideoId.trim();
      const rq = b.rawQuality === undefined || b.rawQuality === null || b.rawQuality === '' ? undefined : toQuality(b.rawQuality);
      if (b.rawQuality !== undefined && b.rawQuality !== null && b.rawQuality !== '' && !rq) {
        return badRequest(res, `Ungültige Qualität (erlaubt: ${QUALITIES.join(', ')}).`);
      }
      if (rq) next.rawQuality = rq;
      else delete next.rawQuality;
    } else {
      return badRequest(res, 'Ungültige Bunny-Video-ID für die Roh-Fassung.');
    }
    store.items[matchId] = next;
    await writeStore(store);
    return reply();
  }

  if (b.remove === true) {
    delete store.items[matchId];
    await writeStore(store);
    return reply();
  }

  // Clips, „Alle Tore"-Datei und/oder Tor-Markierungen eines bestehenden Eintrags setzen.
  if (b.videoId === undefined && (b.clips !== undefined || b.goalsVideoId !== undefined || b.goals !== undefined)) {
    const existing = store.items[matchId];
    if (!existing) return badRequest(res, 'Für dieses Spiel ist noch kein Video hinterlegt.');
    const next: MatchVideo = { ...existing };
    if (b.goals !== undefined) {
      const goals = toGoals(b.goals, true);
      if (!goals) return badRequest(res, `Ungültige Tor-Markierungen (je Tor: t in Sekunden 0–${MAX_GOAL_T}, label bis 60 Zeichen; höchstens ${MAX_GOALS}).`);
      if (goals.length) next.goals = goals;
      else delete next.goals;
    }
    if (b.clips !== undefined) {
      const clips = toClips(b.clips, true);
      if (!clips) return badRequest(res, `Ungültige Clips (je Clip: id, videoId, label bis 80 Zeichen; kind goal|action; minute 0–200; team home|away; höchstens ${MAX_CLIPS}).`);
      if (clips.length) next.clips = clips;
      else delete next.clips;
    }
    if (b.goalsVideoId !== undefined) {
      if (b.goalsVideoId === null || b.goalsVideoId === '') delete next.goalsVideoId;
      else if (typeof b.goalsVideoId === 'string' && VIDEO_ID.test(b.goalsVideoId.trim())) next.goalsVideoId = b.goalsVideoId.trim();
      else return badRequest(res, 'Ungültige Bunny-Video-ID für „Alle Tore".');
    }
    store.items[matchId] = next;
    await writeStore(store);
    return reply();
  }

  let quality: Quality | undefined;
  if (b.quality !== undefined && b.quality !== null && b.quality !== '') {
    quality = toQuality(b.quality);
    if (!quality) return badRequest(res, `Ungültige Qualität (erlaubt: ${QUALITIES.join(', ')}).`);
  }

  // Nur die Qualität eines bestehenden Eintrags setzen.
  if (b.videoId === undefined && b.libraryId === undefined) {
    const existing = store.items[matchId];
    if (!existing) return badRequest(res, 'Für dieses Spiel ist noch kein Video hinterlegt.');
    if (!quality) return badRequest(res, 'Qualität fehlt.');
    store.items[matchId] = { ...existing, quality };
    await writeStore(store);
    return reply();
  }

  const libraryId = String(b.libraryId ?? '').trim();
  const videoId = String(b.videoId ?? '').trim();
  if (!LIBRARY_ID.test(libraryId)) return badRequest(res, 'Ungültige Bunny-Bibliothek.');
  if (!VIDEO_ID.test(videoId)) return badRequest(res, 'Ungültige Bunny-Video-ID.');
  // Optional gleich die Tor-Markierungen für die Zeitachse des neuen Videos.
  let newGoals: Goal[] | null = null;
  if (b.goals !== undefined) {
    newGoals = toGoals(b.goals, true);
    if (!newGoals) return badRequest(res, `Ungültige Tor-Markierungen (je Tor: t in Sekunden 0–${MAX_GOAL_T}, label bis 60 Zeichen; höchstens ${MAX_GOALS}).`);
  }

  // Clips und „Alle Tore" bleiben erhalten, wenn das Spiel-Video neu zugeordnet wird.
  // Tor-Markierungen nur, wenn es dasselbe Video bleibt (sie gehören zu dessen Zeitachse).
  const prev = store.items[matchId];
  const sameVideo = prev?.videoId === videoId;
  store.items[matchId] = {
    libraryId,
    videoId,
    addedAt: new Date().toISOString(),
    ...(quality ? { quality } : {}),
    ...(prev?.clips?.length ? { clips: prev.clips } : {}),
    ...(prev?.goalsVideoId ? { goalsVideoId: prev.goalsVideoId } : {}),
    ...(prev?.rawVideoId ? { rawVideoId: prev.rawVideoId, ...(prev.rawQuality ? { rawQuality: prev.rawQuality } : {}) } : {}),
    ...(newGoals
      ? (newGoals.length ? { goals: newGoals } : {})
      : (sameVideo && prev?.goals?.length ? { goals: prev.goals } : {})),
  };
  await writeStore(store);
  return reply();
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      if (req.query.stats === '1') return await stats(req, res);
      const store = await readStore();
      const session = await getSession(req);
      const isSuperadmin = session?.role === 'superadmin';
      const matchId = typeof req.query.matchId === 'string' ? req.query.matchId : '';

      // Nur die IDs der Spiele mit Video (macht sie im Spielplan anklickbar, auch ohne
      // Statistik). Solange die Videos nicht öffentlich sind, nur für Super-Admins.
      if (req.query.list === 'ids') {
        return res.json({ matchIds: store.public || isSuperadmin ? Object.keys(store.items) : [] });
      }

      if (!matchId) {
        if (!isSuperadmin) return res.status(403).json({ error: 'Keine Berechtigung für diese Aktion.' });
        return res.json(store);
      }
      const item = store.public || isSuperadmin ? store.items[matchId] ?? null : null;
      const video = item
        ? {
            libraryId: item.libraryId,
            videoId: item.videoId,
            cdnHost: store.cdnHost,
            quality: item.quality ?? null,
            clips: item.clips ?? [],
            goalsVideoId: item.goalsVideoId ?? null,
            goals: item.goals ?? [],
            rawVideoId: item.rawVideoId ?? null,
            rawQuality: item.rawQuality ?? null,
          }
        : null;
      return res.json({ video, public: store.public, intro: store.intro });
    }
    if (req.method === 'POST') return await (req.query.stats === '1' ? connect(req, res) : save(req, res));
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Methode nicht erlaubt' });
  } catch (err) {
    console.error('videos', err);
    return res.status(500).json({ error: 'Serverfehler' });
  }
}
