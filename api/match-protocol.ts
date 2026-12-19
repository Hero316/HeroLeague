import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from './_lib/db.js';
import { requireMatchWrite, requireSuperadmin } from './_lib/auth.js';
import { badRequest } from './_lib/validate.js';

// Schiri-Protokoll für LIGA-Spiele (Anpfiff, Tore mit Team, Pause, Abpfiff, Feld –
// jeweils mit der echten Uhrzeit des Schiri-Handys). Daraus entsteht nach dem
// Spieltag die Schnittliste für die Spiel-Videos.
//
// Bewusst KOMPLETT getrennt vom Speichern des Spiels (api/matches/[id].ts): Die
// Schiri-App schickt das Protokoll als eigene Anfrage im Hintergrund hinterher.
// Klappt hier etwas nicht, läuft die Schiri-App trotzdem ganz normal weiter.
//
// Speicher: je Spiel EIN settings-Eintrag (key 'liga-protocol:<matchId>', JSON-
// Array) – keine Schema-Änderung. Anhängen passiert atomar in einer Anweisung,
// damit sich zwei Felder (zwei Schiris) nicht gegenseitig überschreiben.
//
// POST   /api/match-protocol            { matchId, entries: Entry[] } → anhängen (Schiri/Ergebnisse/Tracking)
// GET    /api/match-protocol?matchday=4[&seasonId=…]  → { protocols: { [matchId]: Entry[] } }
// GET    /api/match-protocol?matchId=…  → { protocols: { [matchId]: Entry[] } }
// DELETE /api/match-protocol?matchId=…  → Protokoll eines Spiels leeren (nur Super-Admin, z. B. nach einem Test)

type EntryType = 'kickoff' | 'goal' | 'goal_undo' | 'pause' | 'resume' | 'end' | 'field';
type Entry = { id: string; type: EntryType; at: string; serverAt?: string; team?: 'home' | 'away'; field?: number };

const TYPES: EntryType[] = ['kickoff', 'goal', 'goal_undo', 'pause', 'resume', 'end', 'field'];
const MAX_PER_REQUEST = 20;
const MAX_PER_MATCH = 400;
const keyOf = (matchId: string) => `liga-protocol:${matchId}`;

function cleanEntry(raw: unknown, receivedAt: string): Entry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.id !== 'string' || !/^[A-Za-z0-9-]{6,64}$/.test(e.id)) return null;
  if (typeof e.type !== 'string' || !TYPES.includes(e.type as EntryType)) return null;
  if (typeof e.at !== 'string' || Number.isNaN(Date.parse(e.at))) return null;
  const out: Entry = { id: e.id, type: e.type as EntryType, at: new Date(e.at).toISOString(), serverAt: receivedAt };
  if (e.team === 'home' || e.team === 'away') out.team = e.team;
  if (Number.isInteger(e.field) && (e.field as number) >= 1 && (e.field as number) <= 9) out.field = e.field as number;
  return out;
}

// Doppelte Einträge (gleiche id, z. B. nach einem erneuten Senden bei schlechtem
// WLAN) nur einmal zählen und nach Uhrzeit des Handys sortieren.
function tidy(list: unknown): Entry[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: Entry[] = [];
  for (const e of list as Entry[]) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const append = requireMatchWrite(async (req: VercelRequest, res: VercelResponse) => {
  const { matchId, entries } = (req.body ?? {}) as { matchId?: unknown; entries?: unknown };
  if (typeof matchId !== 'string' || !matchId || matchId.length > 120) return badRequest(res, 'Ungültiges Spiel.');
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_PER_REQUEST) {
    return badRequest(res, 'Ungültige Protokoll-Einträge.');
  }
  const exists = await sql`SELECT 1 FROM matches WHERE id = ${matchId}`;
  if (exists.length === 0) return res.status(404).json({ error: 'Spiel nicht gefunden.' });

  const receivedAt = new Date().toISOString();
  const clean = entries.map((e) => cleanEntry(e, receivedAt)).filter((e): e is Entry => !!e);
  if (clean.length === 0) return badRequest(res, 'Ungültige Protokoll-Einträge.');

  await sql`
    INSERT INTO settings (key, value) VALUES (${keyOf(matchId)}, ${JSON.stringify(clean)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value
    WHERE jsonb_array_length(settings.value) < ${MAX_PER_MATCH}
  `;
  return res.json({ ok: true, saved: clean.length });
});

const read = requireMatchWrite(async (req: VercelRequest, res: VercelResponse) => {
  let ids: string[] = [];
  if (typeof req.query.matchId === 'string' && req.query.matchId) {
    ids = [req.query.matchId];
  } else {
    const matchday = Number(req.query.matchday);
    if (!Number.isInteger(matchday) || matchday < 1 || matchday > 99) return badRequest(res, 'Spieltag oder Spiel angeben.');
    let seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : '';
    if (!seasonId) {
      const cur = await sql`SELECT id FROM seasons WHERE is_current = true LIMIT 1`;
      seasonId = String((cur[0] as { id?: string } | undefined)?.id ?? '');
    }
    const rows = (await sql`SELECT id FROM matches WHERE season_id = ${seasonId} AND matchday = ${matchday}`) as { id: string }[];
    ids = rows.map((r) => r.id);
  }
  const protocols: Record<string, Entry[]> = {};
  if (ids.length) {
    const keys = ids.map(keyOf);
    const rows = (await sql`SELECT key, value FROM settings WHERE key = ANY(${keys}::text[])`) as { key: string; value: unknown }[];
    for (const r of rows) protocols[r.key.slice('liga-protocol:'.length)] = tidy(r.value);
  }
  return res.json({ protocols });
});

const clear = requireSuperadmin(async (req: VercelRequest, res: VercelResponse) => {
  const matchId = typeof req.query.matchId === 'string' ? req.query.matchId : '';
  if (!matchId) return badRequest(res, 'Spiel angeben.');
  const rows = await sql`DELETE FROM settings WHERE key = ${keyOf(matchId)} RETURNING key`;
  return res.json({ ok: true, removed: rows.length > 0 });
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === 'POST') return append(req, res);
    if (req.method === 'GET') return read(req, res);
    if (req.method === 'DELETE') return clear(req, res);
    return res.status(405).json({ error: 'Nicht unterstützt' });
  } catch (err) {
    console.error('Fehler in /api/match-protocol:', err);
    return res.status(500).json({ error: 'Interner Fehler' });
  }
}
