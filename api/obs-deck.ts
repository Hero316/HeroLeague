import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from './_lib/db.js';
import { requireHumanSuperadmin, requireSuperadmin } from './_lib/auth.js';
import { badRequest } from './_lib/validate.js';

// ===========================================================================
// Handy-Stream-Deck: Szenen und Ton der beiden OBS (Feld 1/2) vom Handy steuern.
//
// Das Handy spricht NIE direkt mit OBS. Ablauf:
//   Handy (Super-Admin) ── POST action=cmd ──► settings 'obsdeck:cmd:N'
//   Overlay in OBS ── POST action=sync (alle ~0,5 s) ──► holt neue Befehle,
//        führt sie per obs-websocket im eigenen OBS aus und meldet den Zustand
//        (Szene, Stumm/Lautstärke) zurück ──► settings 'obsdeck:state:N'
//   Handy ── GET ──► Zustand beider Felder (leuchtende Taste, verbunden ja/nein)
//
// Erlaubt sind NUR: Szene wechseln, Ton stumm/an, Lautstärke. Niemals Stream
// oder Aufnahme starten/stoppen – das prüft der Server UND das Overlay.
//
// Das Overlay läuft ohne Login (OBS-Browserquelle). Es weist sich mit einem
// Overlay-Schlüssel aus (aus SESSION_SECRET abgeleitet, nur für Super-Admins
// im Admin sichtbar, wird lokal in OBS an den Link gehängt: &key=…). Mit dem
// Schlüssel kann man nur den Zustand melden und Befehle LESEN, nie senden.
//
// Kein Schema-Change: alles in der settings-Tabelle (eigene Keys).
// ===========================================================================

const FIELDS = [1, 2] as const;
const DEFAULT_SCENES = ['Spielfeld', 'Spielfeld + Facecam', 'Live-Cam', 'Schiri-Cam'];
const DEFAULT_AUDIO = ['DJI Interview', 'DJI Bande Feld {feld}', 'Ton Feld {feld}'];
const MAX_KEEP = 20; // so viele Befehle bleiben je Feld gespeichert
const CMD_MAX_AGE = 15_000; // ältere Befehle führt das Overlay nicht mehr aus

type Cmd =
  | { type: 'scene'; scene: string }
  | { type: 'mute'; input: string; muted: boolean }
  | { type: 'volume'; input: string; db: number };

interface DeckConfig {
  scenes: string[];
  audio: string[]; // „{feld}" wird durch die Feldnummer ersetzt
}

const str = (v: unknown, max = 60) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function overlayKey(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET ist nicht gesetzt');
  return createHmac('sha256', secret).update('obs-deck-overlay:v1').digest('hex').slice(0, 32);
}

function keyOk(given: unknown): boolean {
  if (typeof given !== 'string' || given.length !== 32) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(overlayKey());
  return a.length === b.length && timingSafeEqual(a, b);
}

function cleanList(v: unknown, fallback: string[], max: number): string[] {
  if (!Array.isArray(v)) return fallback;
  const out = [...new Set(v.map((x) => str(x)).filter(Boolean))].slice(0, max);
  return out.length ? out : fallback;
}

async function getConfig(): Promise<DeckConfig> {
  const rows = await sql`SELECT value FROM settings WHERE key = 'obsdeck:config'`;
  const v = (rows[0]?.value ?? {}) as Partial<DeckConfig>;
  return { scenes: cleanList(v.scenes, DEFAULT_SCENES, 12), audio: cleanList(v.audio, DEFAULT_AUDIO, 10) };
}

const audioFor = (cfg: DeckConfig, field: number) => cfg.audio.map((a) => a.replace(/\{feld\}/gi, String(field)));

function fieldOf(v: unknown): number | null {
  const n = Number(v);
  return (FIELDS as readonly number[]).includes(n) ? n : null;
}

// Befehl prüfen – nur die erlaubten Arten, nur bekannte Szenen/Tonquellen.
function toCmd(v: unknown, cfg: DeckConfig, field: number): Cmd | null {
  if (!v || typeof v !== 'object') return null;
  const b = v as Record<string, unknown>;
  if (b.type === 'scene') {
    const scene = str(b.scene);
    return cfg.scenes.includes(scene) ? { type: 'scene', scene } : null;
  }
  const input = str(b.input);
  if (!audioFor(cfg, field).includes(input)) return null;
  if (b.type === 'mute' && typeof b.muted === 'boolean') return { type: 'mute', input, muted: b.muted };
  if (b.type === 'volume') {
    const db = Number(b.db);
    if (!Number.isFinite(db)) return null;
    return { type: 'volume', input, db: Math.round(Math.max(-60, Math.min(12, db)) * 10) / 10 };
  }
  return null;
}

// GET (Handy): Zustand beider Felder + Einstellungen + Overlay-Schlüssel.
const getDeck = requireSuperadmin(async (_req: VercelRequest, res: VercelResponse) => {
  const [cfg, rows] = await Promise.all([
    getConfig(),
    sql`SELECT key, value FROM settings WHERE key IN ('obsdeck:state:1', 'obsdeck:state:2')`,
  ]);
  const now = Date.now();
  const fields: Record<string, unknown> = {};
  for (const f of FIELDS) {
    const row = rows.find((r) => r.key === `obsdeck:state:${f}`);
    const st = (row?.value ?? null) as { at?: number } | null;
    fields[f] = st ? { ...st, age: Math.max(0, now - (Number(st.at) || 0)) } : null;
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.json({
    config: cfg,
    audio: { 1: audioFor(cfg, 1), 2: audioFor(cfg, 2) },
    fields,
    key: overlayKey(),
  });
});

// POST action=cmd (Handy): Befehl für ein Feld anhängen – atomar in EINER
// SQL-Anweisung (laufende Nummer seq), damit bei schnellen Taps nichts verloren geht.
const postCmd = requireHumanSuperadmin(async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const field = fieldOf(b.field);
  if (!field) return badRequest(res, 'Unbekanntes Feld.');
  const cfg = await getConfig();
  const cmd = toCmd(b.cmd, cfg, field);
  if (!cmd) return badRequest(res, 'Befehl nicht erlaubt.');
  const entry = JSON.stringify({ ...cmd, at: Date.now() });
  const key = `obsdeck:cmd:${field}`;
  const rows = await sql`
    INSERT INTO settings (key, value)
    VALUES (${key}, jsonb_build_object('seq', 1, 'cmds', jsonb_build_array(${entry}::jsonb || '{"seq":1}'::jsonb)))
    ON CONFLICT (key) DO UPDATE SET value = (
      SELECT jsonb_build_object(
        'seq', n.seq,
        'cmds', COALESCE((
          SELECT jsonb_agg(e ORDER BY (e->>'seq')::int)
          FROM (
            SELECT e FROM jsonb_array_elements(COALESCE(settings.value->'cmds', '[]'::jsonb)) e
            ORDER BY (e->>'seq')::int DESC
            LIMIT ${MAX_KEEP - 1}
          ) t
        ), '[]'::jsonb) || jsonb_build_array(${entry}::jsonb || jsonb_build_object('seq', n.seq))
      )
      FROM (SELECT COALESCE((settings.value->>'seq')::int, 0) + 1 AS seq) n
    )
    RETURNING (value->>'seq')::int AS seq
  `;
  return res.json({ ok: true, seq: rows[0]?.seq ?? null });
});

// POST action=config (Handy): Szenen- und Tonquellen-Namen.
const postConfig = requireHumanSuperadmin(async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const cfg: DeckConfig = { scenes: cleanList(b.scenes, DEFAULT_SCENES, 12), audio: cleanList(b.audio, DEFAULT_AUDIO, 10) };
  await sql`
    INSERT INTO settings (key, value) VALUES ('obsdeck:config', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  return res.json(cfg);
});

// POST action=sync (Overlay, mit Schlüssel): Zustand melden + neue Befehle holen.
async function postSync(req: VercelRequest, res: VercelResponse) {
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (!keyOk(b.key)) return res.status(403).json({ error: 'Falscher Overlay-Schlüssel.' });
  const field = fieldOf(b.field);
  if (!field) return badRequest(res, 'Unbekanntes Feld.');

  // Zustand: nur bekannte, kleine Felder übernehmen.
  const s = (b.state ?? {}) as Record<string, unknown>;
  const inputs: Record<string, { muted: boolean | null; db: number | null }> = {};
  if (s.inputs && typeof s.inputs === 'object') {
    for (const [name, v] of Object.entries(s.inputs as Record<string, unknown>).slice(0, 12)) {
      const o = (v ?? {}) as Record<string, unknown>;
      inputs[str(name)] = {
        muted: typeof o.muted === 'boolean' ? o.muted : null,
        db: Number.isFinite(Number(o.db)) && o.db !== null ? Math.round(Number(o.db) * 10) / 10 : null,
      };
    }
  }
  // Pegel je Quelle: bis 2 Kanäle, je [magnitude, peak] in dB (−100 = still).
  const levels: Record<string, [number, number][]> = {};
  if (s.levels && typeof s.levels === 'object') {
    for (const [name, v] of Object.entries(s.levels as Record<string, unknown>).slice(0, 12)) {
      if (!Array.isArray(v)) continue;
      const chs = v.slice(0, 2).map((ch) => {
        const a = Array.isArray(ch) ? ch : [];
        const db = (x: unknown) => (Number.isFinite(Number(x)) ? Math.max(-100, Math.min(6, Number(x))) : -100);
        return [db(a[0]), db(a[1])] as [number, number];
      });
      if (chs.length) levels[str(name)] = chs;
    }
  }
  const state = {
    obs: s.obs === true,
    levels,
    scene: str(s.scene) || null,
    replay: s.replay === true,
    inputs,
    at: Date.now(),
  };
  const after = Number(b.after);
  const [, cmdRows, cfg] = await Promise.all([
    sql`
      INSERT INTO settings (key, value) VALUES (${`obsdeck:state:${field}`}, ${JSON.stringify(state)}::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `,
    sql`SELECT value FROM settings WHERE key = ${`obsdeck:cmd:${field}`}`,
    getConfig(),
  ]);
  const v = (cmdRows[0]?.value ?? {}) as { seq?: number; cmds?: (Cmd & { seq: number; at: number })[] };
  const seq = Number(v.seq) || 0;
  const now = Date.now();
  // Erster Abruf (after < 0): nur die aktuelle Nummer, KEINE alten Befehle nachspielen.
  const cmds =
    Number.isFinite(after) && after >= 0
      ? (v.cmds ?? []).filter((c) => c.seq > after && now - c.at < CMD_MAX_AGE)
      : [];
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ seq, cmds, scenes: cfg.scenes, audio: audioFor(cfg, field) });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === 'GET') return getDeck(req, res);
    if (req.method === 'POST') {
      const action = (req.body ?? {}).action;
      if (action === 'sync') return postSync(req, res);
      if (action === 'cmd') return postCmd(req, res);
      if (action === 'config') return postConfig(req, res);
      return badRequest(res, 'Unbekannte Aktion.');
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Methode nicht erlaubt' });
  } catch (err) {
    console.error('obs-deck', err);
    return res.status(500).json({ error: 'Serverfehler' });
  }
}
