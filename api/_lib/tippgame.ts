// Tippspiel: öffentliche Anmeldung mit E-Mail-Bestätigung (6-stelliger Code),
// Bot-/Spam-Schutz und verifizierten Teilnehmern. Nur wer bestätigt ist, darf
// tippen – so haben wir für Gewinne saubere, echte Daten. Nutzt die gemeinsamen
// Bausteine aus publicforms.ts (wie die Season-Anmeldung & Event-Tickets).
import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql, getMatches, getCurrentSeason } from './db.js';
import { getSession, hasPermission } from './auth.js';
import {
  checkCode, clientIp, codeBlock, isDisposableEmail, isEmail, issueCode,
  normEmail, sendBrandedMail, tooManyAttempts, verifyTurnstile,
} from './publicforms.js';

const PURPOSE = 'tipp';
const FROM = 'Hero League – Tippspiel <tippspiel@hero-league.de>';
// Version der Teilnahmebedingungen, der bei der Anmeldung zugestimmt wird.
// MUSS mit TIPP_TERMS_VERSION im Frontend (LegalPage.tsx) übereinstimmen.
const TERMS_VERSION = '1.0';
const ACCENT = '#12A594';
const ACCENT_DARK = '#0C7A70';

type Tip = { id: string; matchId: string; voterId: string; voterName: string; home: number; away: number; at: string };

function badRequest(res: VercelResponse, error: string) {
  return res.status(400).json({ error });
}

// Stabile, aus der E-Mail abgeleitete Teilnehmer-ID (gleiche Mail = gleiche ID,
// auch auf einem neuen Gerät). Nicht zurückrechenbar (SHA-256 + Secret).
export function deriveVoterId(email: string): string {
  const pepper = process.env.SESSION_SECRET || '';
  return 'v-' + createHash('sha256').update(`tipp-user:${normEmail(email)}:${pepper}`).digest('hex').slice(0, 20);
}

// Öffentliche Kennung für Ranglisten/Tipp-Listen. Die echte voterId dient zusammen
// mit der E-Mail als Anmeldung und darf deshalb NIE öffentlich auftauchen.
// Das Frontend rechnet dieselbe Kennung aus der eigenen voterId nach (src/lib/tips.ts).
export function publicVoterId(voterId: string): string {
  return 'p-' + createHash('sha256').update(`tipp-pub:${voterId}`).digest('hex').slice(0, 16);
}
const publicTip = (t: Tip): Tip => ({ ...t, voterId: publicVoterId(t.voterId) });

// Zeitpunkt zur vollen Stunde in Europe/Berlin (DST-korrekt).
function berlinInstant(dateStr: string, hh: number): Date {
  const noonUTC = new Date(`${dateStr}T12:00:00Z`);
  const berlinHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }).format(noonUTC));
  const off = berlinHour - 12;
  const sign = off >= 0 ? '+' : '-';
  return new Date(`${dateStr}T${String(hh).padStart(2, '0')}:00:00${sign}${String(Math.abs(off)).padStart(2, '0')}:00`);
}
// Tippschluss: 19:00 Uhr am Spieltag.
function tipDeadline(dateStr: string): Date {
  return berlinInstant(dateStr, 19);
}
function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// Freigabe: 00:00 Uhr am nächsten Montag STRIKT nach dateStr.
function mondayOpenAfter(dateStr: string): Date {
  const noonUTC = new Date(`${dateStr}T12:00:00Z`);
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', weekday: 'short' }).format(noonUTC);
  const order: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  const idx = order[wd] ?? 0;
  const daysToMonday = idx === 0 ? 7 : 7 - idx;
  return berlinInstant(addDays(dateStr, daysToMonday), 0);
}

// Anzeigename für die Rangliste: „Vorname N." (echter Name, keine Fantasienamen).
function displayName(vorname: string, name: string): string {
  const v = vorname.trim();
  const initial = name.trim().charAt(0).toUpperCase();
  return initial ? `${v} ${initial}.` : v;
}

let tippSchemaReady = false;
async function ensureTippUsers(): Promise<void> {
  if (tippSchemaReady) return;
  try {
    await sql`CREATE TABLE IF NOT EXISTS tipp_users (
      email TEXT PRIMARY KEY,
      voter_id TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      age INTEGER,
      found_via TEXT,
      suggestion TEXT,
      verified BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      verified_at TIMESTAMPTZ
    )`;
    // Nachweis der Zustimmung zu den Teilnahmebedingungen (selbstheilend).
    await sql`ALTER TABLE tipp_users ADD COLUMN IF NOT EXISTS terms_version TEXT`;
    await sql`ALTER TABLE tipp_users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ`;
    tippSchemaReady = true;
  } catch (err) {
    console.error('ensureTippUsers:', err);
  }
}

// --- Anmeldung: Code anfordern ---------------------------------------------
export async function registerRequestCode(req: VercelRequest, res: VercelResponse) {
  await ensureTippUsers();
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (typeof b.website === 'string' && b.website.trim() !== '') return res.json({ ok: true }); // Honeypot

  // Reiner Wieder-Einlog-Modus: nur E-Mail nötig. Nur für bereits bestätigte
  // Teilnehmer – schickt einen Code, ändert KEINE Daten.
  if (b.mode === 'relogin') {
    const email = typeof b.email === 'string' ? b.email.trim() : '';
    if (!isEmail(email)) return badRequest(res, 'Bitte eine gültige E-Mail-Adresse eingeben.');
    const ip = clientIp(req);
    if (!(await verifyTurnstile(b.turnstileToken, ip))) return badRequest(res, 'Bot-Prüfung fehlgeschlagen. Bitte Seite neu laden.');
    if (await tooManyAttempts('tipp-code', ip, 8, 15)) return res.status(429).json({ error: 'Zu viele Versuche. Bitte später erneut.' });
    const normalized = normEmail(email);
    const rows = await sql`SELECT verified FROM tipp_users WHERE email = ${normalized} LIMIT 1`;
    if (rows.length === 0 || rows[0].verified !== true) {
      return badRequest(res, 'Diese E-Mail ist noch nicht angemeldet. Bitte melde dich neu an.');
    }
    const result = await issueCode(PURPOSE, normalized, async (code) => {
      await sendBrandedMail({
        to: normalized, from: FROM,
        subject: `Dein Login-Code: ${code}`,
        layout: {
          preheader: 'Dein Code, um dich wieder ins Tippspiel einzuloggen.',
          heading: 'Wieder einloggen', accent: ACCENT, accentDark: ACCENT_DARK,
          intro: 'Gib diesen Code ein, um dich wieder ins Hero-League-Tippspiel einzuloggen. Deine Daten & Tipps sind alle noch da:',
          bodyHtml: codeBlock(code, ACCENT),
          footnote: 'Der Code ist 15 Minuten gültig. Wenn du das nicht warst, ignoriere diese E-Mail.',
        },
        text: `Dein Login-Code fürs Hero-League-Tippspiel: ${code}\nGültig für 15 Minuten.`,
      });
    });
    if (!result.ok) return badRequest(res, result.error || 'Fehler.');
    return res.json({ ok: true, alreadyRegistered: true, ...(result.devCode ? { devCode: result.devCode } : {}) });
  }

  const vorname = typeof b.vorname === 'string' ? b.vorname.trim().slice(0, 40) : '';
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 40) : '';
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const ageNum = Number(b.age);
  const foundVia = typeof b.foundVia === 'string' ? b.foundVia.trim().slice(0, 40) : '';
  const suggestion = typeof b.suggestion === 'string' ? b.suggestion.trim().slice(0, 600) : '';
  const consent = b.consent === true;

  if (vorname.length < 2 || name.length < 2) return badRequest(res, 'Bitte Vor- und Nachnamen angeben.');
  if (!isEmail(email)) return badRequest(res, 'Bitte eine gültige E-Mail-Adresse eingeben.');
  if (isDisposableEmail(email)) return badRequest(res, 'Bitte eine echte E-Mail-Adresse verwenden (keine Wegwerf-Adresse).');
  if (!Number.isFinite(ageNum) || ageNum < 6 || ageNum > 120) return badRequest(res, 'Bitte ein gültiges Alter eingeben.');
  if (!consent) return badRequest(res, 'Bitte der Datenverarbeitung zustimmen, um teilzunehmen.');

  const ip = clientIp(req);
  if (!(await verifyTurnstile(b.turnstileToken, ip))) return badRequest(res, 'Bot-Prüfung fehlgeschlagen. Bitte Seite neu laden.');
  if (await tooManyAttempts('tipp-code', ip, 8, 15)) return res.status(429).json({ error: 'Zu viele Versuche. Bitte später erneut.' });

  const normalized = normEmail(email);
  const voterId = deriveVoterId(normalized);
  const dName = displayName(vorname, name);

  // Ist diese E-Mail schon BESTÄTIGT angemeldet? Dann die gespeicherten Daten
  // NICHT überschreiben – wir schicken nur einen Code zum Wiedereinloggen. So
  // kann niemand mit einer fremden E-Mail ein bestehendes Profil kapern/ändern
  // (den Code bekommt ohnehin nur der echte Postfach-Inhaber).
  const existing = await sql`SELECT verified FROM tipp_users WHERE email = ${normalized} LIMIT 1`;
  const alreadyVerified = existing.length > 0 && existing[0].verified === true;

  if (!alreadyVerified) {
    // Neu oder noch unbestätigt: Profil anlegen/aktualisieren – aber nur solange
    // die E-Mail noch NICHT bestätigt ist (WHERE-Schutz gegen Überschreiben).
    await sql`
      INSERT INTO tipp_users (email, voter_id, first_name, last_name, display_name, age, found_via, suggestion, verified, terms_version, terms_accepted_at)
      VALUES (${normalized}, ${voterId}, ${vorname}, ${name}, ${dName}, ${Math.round(ageNum)}, ${foundVia || null}, ${suggestion || null}, false, ${TERMS_VERSION}, now())
      ON CONFLICT (email) DO UPDATE SET
        first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, display_name = EXCLUDED.display_name,
        age = EXCLUDED.age, found_via = EXCLUDED.found_via, suggestion = EXCLUDED.suggestion,
        terms_version = EXCLUDED.terms_version, terms_accepted_at = EXCLUDED.terms_accepted_at
      WHERE tipp_users.verified = false
    `;
  }

  const result = await issueCode(PURPOSE, normalized, async (code) => {
    await sendBrandedMail({
      to: normalized, from: FROM,
      subject: `Dein Tippspiel-Code: ${code}`,
      layout: {
        preheader: 'Bestätige deine E-Mail fürs Hero-League-Tippspiel.',
        heading: 'Tippspiel – E-Mail bestätigen', accent: ACCENT, accentDark: ACCENT_DARK,
        intro: `Fast geschafft, ${vorname}! Gib diesen Code im Tippspiel ein, um mitzuspielen:`,
        bodyHtml: codeBlock(code, ACCENT),
        footnote: 'Der Code ist 15 Minuten gültig. Wenn du das nicht warst, ignoriere diese E-Mail.',
      },
      text: `Dein Bestätigungs-Code fürs Hero-League-Tippspiel: ${code}\nGültig für 15 Minuten.`,
    });
  });
  if (!result.ok) return badRequest(res, result.error || 'Fehler.');
  return res.json({ ok: true, alreadyRegistered: alreadyVerified, ...(result.devCode ? { devCode: result.devCode } : {}) });
}

// --- Anmeldung: Code bestätigen --------------------------------------------
export async function registerVerify(req: VercelRequest, res: VercelResponse) {
  await ensureTippUsers();
  const b = (req.body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  if (!isEmail(email)) return badRequest(res, 'Bitte eine gültige E-Mail-Adresse eingeben.');
  const check = await checkCode(PURPOSE, email, b.code);
  if (!check.ok) return badRequest(res, check.error || 'Code ungültig.');

  const normalized = normEmail(email);
  const rows = await sql`
    UPDATE tipp_users SET verified = true, verified_at = now()
    WHERE email = ${normalized}
    RETURNING voter_id AS "voterId", display_name AS "displayName"`;
  if (rows.length === 0) return badRequest(res, 'Bitte zuerst das Anmelde-Formular ausfüllen.');
  return res.json({ ok: true, email: normalized, voterId: rows[0].voterId as string, displayName: rows[0].displayName as string });
}

// Prüft, ob (email, voterId) ein bestätigter Teilnehmer ist. Liefert den
// Anzeigenamen zurück (oder null).
async function verifiedDisplayName(email: string, voterId: string): Promise<string | null> {
  const rows = await sql`
    SELECT display_name AS "displayName" FROM tipp_users
    WHERE email = ${normEmail(email)} AND voter_id = ${voterId} AND verified = true LIMIT 1`;
  return rows.length > 0 ? (rows[0].displayName as string) : null;
}

// Hat dieser (bestätigte) Teilnehmer der AKTUELLEN Version der
// Teilnahmebedingungen zugestimmt?
async function hasAcceptedTerms(email: string, voterId: string): Promise<boolean> {
  const rows = await sql`
    SELECT terms_version AS "termsVersion" FROM tipp_users
    WHERE email = ${normEmail(email)} AND voter_id = ${voterId} AND verified = true LIMIT 1`;
  return rows.length > 0 && rows[0].termsVersion === TERMS_VERSION;
}

// Nachträgliche Zustimmung (z. B. für bereits Angemeldete nach einer
// Aktualisierung der Bedingungen).
export async function acceptTerms(req: VercelRequest, res: VercelResponse) {
  await ensureTippUsers();
  const b = (req.body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const voterId = typeof b.voterId === 'string' ? b.voterId.slice(0, 64) : '';
  if (!isEmail(email) || !voterId) return res.status(400).json({ error: 'Fehlende Angaben.' });
  const name = await verifiedDisplayName(email, voterId);
  if (!name) return res.status(403).json({ error: 'Bitte zuerst zum Tippspiel anmelden.' });
  await sql`
    UPDATE tipp_users SET terms_version = ${TERMS_VERSION}, terms_accepted_at = now()
    WHERE email = ${normEmail(email)} AND voter_id = ${voterId}`;
  return res.json({ ok: true, termsVersion: TERMS_VERSION });
}

// --- Tipps lesen/schreiben (in settings-JSON, wie 'game'/'event') ----------
export async function getTips(_req: VercelRequest, res: VercelResponse) {
  const rows = await sql`SELECT value FROM settings WHERE key = 'tips'`;
  const store = (rows[0]?.value && typeof rows[0].value === 'object' ? rows[0].value : {}) as { tips?: Tip[] };
  return res.json({ tips: Array.isArray(store.tips) ? store.tips.map(publicTip) : [] });
}

export async function submitTip(req: VercelRequest, res: VercelResponse) {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const matchId = typeof b.matchId === 'string' ? b.matchId.slice(0, 64) : '';
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const voterId = typeof b.voterId === 'string' ? b.voterId.slice(0, 64) : '';
  const hn = Number(b.home);
  const an = Number(b.away);

  if (!matchId || !isEmail(email) || !voterId) return res.status(400).json({ error: 'Fehlende Angaben.' });
  if (!Number.isFinite(hn) || !Number.isFinite(an)) return res.status(400).json({ error: 'Ungültiges Ergebnis.' });

  await ensureTippUsers();
  const name = await verifiedDisplayName(email, voterId);
  if (!name) return res.status(403).json({ error: 'Bitte zuerst zum Tippspiel anmelden und E-Mail bestätigen.' });
  if (!(await hasAcceptedTerms(email, voterId))) return res.status(403).json({ error: 'Bitte akzeptiere die aktualisierten Teilnahmebedingungen, um weiter mitzuspielen.' });

  const home = Math.max(0, Math.min(99, Math.floor(hn)));
  const away = Math.max(0, Math.min(99, Math.floor(an)));

  const matches = await getMatches();
  const match = matches.find((m) => m.id === matchId);
  if (!match) return res.status(404).json({ error: 'Spiel nicht gefunden.' });
  if (match.status !== 'geplant') return res.status(409).json({ error: 'Für dieses Spiel kann nicht mehr getippt werden.' });
  // Manuelle Sperre je Spieltag (übersteuert die automatische Montags-Freigabe).
  const locks = await getTippLocks();
  if ((locks[match.seasonId] ?? []).includes(match.matchday)) {
    return res.status(409).json({ error: 'Dieser Spieltag ist noch nicht zum Tippen freigegeben.' });
  }
  if (Date.now() >= tipDeadline(match.date).getTime()) {
    return res.status(409).json({ error: 'Tippschluss war um 19:00 Uhr am Spieltag – für diesen Abend ist kein Tipp mehr möglich.' });
  }
  // Freigabe-Sperre: Ein Spieltag (außer dem ersten) ist erst ab 00:00 Uhr am
  // Montag nach dem vorherigen Spieltag tippbar.
  const seasonMatches = matches.filter((m) => m.seasonId === match.seasonId);
  const firstMd = Math.min(...seasonMatches.map((m) => m.matchday));
  if (match.matchday > firstMd) {
    const prevDates = seasonMatches.filter((m) => m.matchday === match.matchday - 1).map((m) => m.date).sort();
    if (prevDates.length > 0 && Date.now() < mondayOpenAfter(prevDates[0]).getTime()) {
      return res.status(409).json({ error: 'Dieser Spieltag ist noch nicht zum Tippen freigegeben (Freigabe am Montag um 00:00 Uhr).' });
    }
  }

  const tip: Tip = { id: `tip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, matchId, voterId, voterName: name, home, away, at: new Date().toISOString() };
  // Atomar anhängen (eine Anweisung): gleichzeitige Tipps gehen nicht mehr verloren,
  // und derselbe Teilnehmer kann ein Spiel nicht doppelt tippen.
  const added = await sql`
    INSERT INTO settings (key, value) VALUES ('tips', jsonb_build_object('tips', jsonb_build_array(${JSON.stringify(tip)}::jsonb)))
    ON CONFLICT (key) DO UPDATE SET value = jsonb_set(
      settings.value, '{tips}', COALESCE(settings.value->'tips', '[]'::jsonb) || jsonb_build_array(${JSON.stringify(tip)}::jsonb))
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(settings.value->'tips', '[]'::jsonb)) e
      WHERE e->>'matchId' = ${matchId} AND e->>'voterId' = ${voterId})
    RETURNING 1`;
  if (added.length === 0) return res.status(409).json({ error: 'Du hast dieses Spiel bereits getippt.' });
  return res.json(publicTip(tip));
}

// --- Sperre je Spieltag (Admin) --------------------------------------------
// Ein gesperrter Spieltag ist nicht tippbar, auch wenn die automatische
// Montags-Freigabe schon erreicht ist (z. B. solange der Spielplan noch
// angepasst wird). Gespeichert in settings key 'tipp_locks': { locks: { [seasonId]: number[] } }.
type TippLocks = Record<string, number[]>;
async function getTippLocks(): Promise<TippLocks> {
  const rows = await sql`SELECT value FROM settings WHERE key = 'tipp_locks'`;
  const v = rows[0]?.value as { locks?: unknown } | undefined;
  const raw = v && v.locks && typeof v.locks === 'object' ? (v.locks as Record<string, unknown>) : {};
  const out: TippLocks = {};
  for (const [sid, days] of Object.entries(raw)) {
    if (Array.isArray(days)) out[sid] = days.filter((d): d is number => Number.isInteger(d));
  }
  return out;
}

export async function getTippLocksPublic(_req: VercelRequest, res: VercelResponse) {
  return res.json({ locks: await getTippLocks() });
}

// POST { matchday, locked: true|false, seasonId? } – ohne seasonId gilt die aktuelle Saison.
export async function adminSetTippLock(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (!hasPermission(session, 'signups')) return res.status(403).json({ error: 'Keine Berechtigung.' });
  const b = (req.body ?? {}) as Record<string, unknown>;
  const matchday = Number(b.matchday);
  if (!Number.isInteger(matchday) || matchday < 1) return badRequest(res, 'Ungültiger Spieltag.');
  const locked = b.locked !== false;
  const seasonId = typeof b.seasonId === 'string' && b.seasonId ? b.seasonId.slice(0, 64) : ((await getCurrentSeason())?.id ?? '');
  if (!seasonId) return badRequest(res, 'Keine Saison gefunden.');
  const locks = await getTippLocks();
  const days = new Set(locks[seasonId] ?? []);
  if (locked) days.add(matchday); else days.delete(matchday);
  locks[seasonId] = [...days].sort((x, y) => x - y);
  await sql`
    INSERT INTO settings (key, value) VALUES ('tipp_locks', ${JSON.stringify({ locks })}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  return res.json({ ok: true, seasonId, locks });
}

// POST { matchIds: string[], voterId?: string } – entfernt Tipps zu diesen Spielen
// (optional nur von einem Teilnehmer; voterId = öffentliche p-…-Kennung aus der Tipp-Liste).
// Atomar: gelöscht wird gezielt nach Tipp-ID, gleichzeitig eingehende Tipps bleiben erhalten.
export async function adminRemoveTips(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (!hasPermission(session, 'signups')) return res.status(403).json({ error: 'Keine Berechtigung.' });
  const b = (req.body ?? {}) as Record<string, unknown>;
  const matchIds = Array.isArray(b.matchIds)
    ? b.matchIds.filter((x): x is string => typeof x === 'string' && x.length > 0).map((x) => x.slice(0, 64))
    : [];
  if (matchIds.length === 0) return badRequest(res, 'Keine Spiele angegeben.');
  const voter = typeof b.voterId === 'string' ? b.voterId.slice(0, 64) : '';
  const rows = await sql`SELECT value FROM settings WHERE key = 'tips'`;
  const store = (rows[0]?.value && typeof rows[0].value === 'object' ? rows[0].value : {}) as { tips?: Tip[] };
  const all = Array.isArray(store.tips) ? store.tips : [];
  const wanted = new Set(matchIds);
  const victims = all.filter((t) => wanted.has(t.matchId) && (!voter || t.voterId === voter || publicVoterId(t.voterId) === voter));
  if (victims.length === 0) return res.json({ ok: true, removed: 0, removedTips: [] });
  const ids = JSON.stringify(victims.map((t) => t.id));
  const out = await sql`
    UPDATE settings SET value = jsonb_set(value, '{tips}', (
      SELECT COALESCE(jsonb_agg(x.e ORDER BY x.i), '[]'::jsonb)
      FROM jsonb_array_elements(COALESCE(settings.value->'tips', '[]'::jsonb)) WITH ORDINALITY AS x(e, i)
      WHERE NOT jsonb_exists(${ids}::jsonb, x.e->>'id')))
    WHERE key = 'tips'
    RETURNING jsonb_array_length(value->'tips') AS remaining`;
  return res.json({ ok: true, removed: victims.length, removedTips: victims.map(publicTip), remaining: out[0]?.remaining ?? null });
}

// --- Saison-Zusatzfragen ----------------------------------------------------
const BONUS_POINTS: Record<string, number> = {
  champion: 10, place2: 5, place3: 5, heroone: 5, glove: 5, offense: 5, defense: 5, last: 5,
};

let bonusSchemaReady = false;
async function ensureBonus(): Promise<void> {
  if (bonusSchemaReady) return;
  try {
    await sql`CREATE TABLE IF NOT EXISTS tipp_bonus (
      voter_id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      season_id TEXT,
      answers JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
    bonusSchemaReady = true;
  } catch (err) {
    console.error('ensureBonus:', err);
  }
}

// Tippschluss der Zusatzfragen = 19:00 Uhr am 1. Spieltag der aktuellen Saison.
async function bonusInfo(): Promise<{ deadlineMs: number; seasonId: string | null }> {
  const [season, matches] = await Promise.all([getCurrentSeason(), getMatches()]);
  const sid = season?.id ?? null;
  const seasonMatches = sid ? matches.filter((m) => m.seasonId === sid) : matches;
  if (seasonMatches.length === 0) return { deadlineMs: 0, seasonId: sid };
  const firstDay = Math.min(...seasonMatches.map((m) => m.matchday));
  const firstDate = seasonMatches.filter((m) => m.matchday === firstDay).map((m) => m.date).sort()[0];
  return { deadlineMs: firstDate ? tipDeadline(firstDate).getTime() : 0, seasonId: sid };
}

async function getBonusSolution(): Promise<Record<string, string>> {
  const rows = await sql`SELECT value FROM settings WHERE key = 'tipp_bonus_solution'`;
  const v = (rows[0]?.value && typeof rows[0].value === 'object' ? rows[0].value : {}) as { answers?: Record<string, string> };
  return v.answers && typeof v.answers === 'object' ? v.answers : {};
}

function scoreBonus(answers: Record<string, string>, solution: Record<string, string>): number {
  let pts = 0;
  for (const [qid, points] of Object.entries(BONUS_POINTS)) {
    if (solution[qid] && answers[qid] && answers[qid] === solution[qid]) pts += points;
  }
  return pts;
}

export async function getBonus(req: VercelRequest, res: VercelResponse) {
  await ensureBonus();
  const email = typeof req.query.email === 'string' ? normEmail(req.query.email) : '';
  const voterId = typeof req.query.voterId === 'string' ? req.query.voterId : '';
  const { seasonId } = await bonusInfo();
  const solution = await getBonusSolution();

  const rows = seasonId
    ? await sql`
        SELECT b.voter_id AS "voterId", b.answers, b.created_at AS "createdAt", u.display_name AS "name"
        FROM tipp_bonus b LEFT JOIN tipp_users u ON u.voter_id = b.voter_id
        WHERE b.season_id = ${seasonId}`
    : await sql`
        SELECT b.voter_id AS "voterId", b.answers, b.created_at AS "createdAt", u.display_name AS "name"
        FROM tipp_bonus b LEFT JOIN tipp_users u ON u.voter_id = b.voter_id`;

  const scores = rows.map((r) => ({
    voterId: publicVoterId(r.voterId as string),
    name: (r.name as string) || 'Teilnehmer',
    points: scoreBonus((r.answers || {}) as Record<string, string>, solution),
  }));

  let mine: Record<string, string> | null = null;
  let submittedAt: string | null = null;
  // Eigene Antworten nur, wenn E-Mail und Teilnehmer-ID zusammengehören.
  if (email && voterId && (await verifiedDisplayName(email, voterId))) {
    const row = rows.find((r) => r.voterId === voterId);
    if (row) { mine = (row.answers || {}) as Record<string, string>; submittedAt = row.createdAt as string; }
  }
  // Hat der aktuelle Teilnehmer der aktuellen Version der Bedingungen zugestimmt?
  const termsAccepted = email && voterId ? await hasAcceptedTerms(email, voterId) : true;
  return res.json({ mine, submittedAt, solution, scores, termsAccepted });
}

export async function submitBonus(req: VercelRequest, res: VercelResponse) {
  await ensureTippUsers();
  await ensureBonus();
  const b = (req.body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const voterId = typeof b.voterId === 'string' ? b.voterId.slice(0, 64) : '';
  const rawAnswers = (b.answers && typeof b.answers === 'object' ? b.answers : {}) as Record<string, unknown>;

  if (!isEmail(email) || !voterId) return res.status(400).json({ error: 'Fehlende Angaben.' });
  const name = await verifiedDisplayName(email, voterId);
  if (!name) return res.status(403).json({ error: 'Bitte zuerst zum Tippspiel anmelden und E-Mail bestätigen.' });
  if (!(await hasAcceptedTerms(email, voterId))) return res.status(403).json({ error: 'Bitte akzeptiere die aktualisierten Teilnahmebedingungen, um weiter mitzuspielen.' });

  const { deadlineMs, seasonId } = await bonusInfo();
  if (!deadlineMs || Date.now() >= deadlineMs) {
    return res.status(409).json({ error: 'Die Zusatzfragen sind geschlossen (Tippschluss war zum 1. Spieltag um 19:00 Uhr).' });
  }

  const existing = await sql`SELECT 1 FROM tipp_bonus WHERE voter_id = ${voterId} LIMIT 1`;
  if (existing.length > 0) return res.status(409).json({ error: 'Du hast die Zusatzfragen bereits abgegeben.' });

  // Nur bekannte Fragen + string-Team-IDs übernehmen.
  const answers: Record<string, string> = {};
  for (const qid of Object.keys(BONUS_POINTS)) {
    const val = rawAnswers[qid];
    if (typeof val === 'string' && val) answers[qid] = val.slice(0, 64);
  }

  await sql`
    INSERT INTO tipp_bonus (voter_id, email, season_id, answers)
    VALUES (${voterId}, ${normEmail(email)}, ${seasonId}, ${JSON.stringify(answers)}::jsonb)
    ON CONFLICT (voter_id) DO NOTHING`;
  return res.json({ ok: true, submittedAt: new Date().toISOString() });
}

export async function adminSetBonusSolution(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (!hasPermission(session, 'signups')) return res.status(403).json({ error: 'Keine Berechtigung.' });
  const b = (req.body ?? {}) as Record<string, unknown>;
  const raw = (b.answers && typeof b.answers === 'object' ? b.answers : {}) as Record<string, unknown>;
  const answers: Record<string, string> = {};
  for (const qid of Object.keys(BONUS_POINTS)) {
    const val = raw[qid];
    if (typeof val === 'string' && val) answers[qid] = val.slice(0, 64);
  }
  await sql`
    INSERT INTO settings (key, value) VALUES ('tipp_bonus_solution', ${JSON.stringify({ answers })}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  return res.json({ ok: true });
}

// --- Admin: Teilnehmerliste (für Gewinner-Auswahl) -------------------------
export async function adminListTippUsers(req: VercelRequest, res: VercelResponse) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (!hasPermission(session, 'signups')) return res.status(403).json({ error: 'Keine Berechtigung.' });
  await ensureTippUsers();
  const rows = await sql`
    SELECT email, voter_id AS "voterId", first_name AS "firstName", last_name AS "lastName",
           display_name AS "displayName", age, found_via AS "foundVia", suggestion, verified,
           created_at AS "createdAt", verified_at AS "verifiedAt",
           terms_version AS "termsVersion", terms_accepted_at AS "termsAcceptedAt"
    FROM tipp_users ORDER BY created_at DESC`;
  return res.json({ users: rows });
}
