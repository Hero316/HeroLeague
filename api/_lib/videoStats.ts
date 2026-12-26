import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { sql } from './db.js';

// Aufrufe und Wiedergabezeit der Spiel-Videos – Quelle ist Bunny Stream, das jeden
// Start im Player selbst zählt (ein Aufruf je Besuch und Video). Hier wird nur gelesen
// und den Spielen zugeordnet; auf der Website läuft dafür kein eigenes Tracking.
//
// Schlüssel: der „Read-only API Key" der Bunny-Bibliothek. Ein Super-Admin trägt ihn
// einmal in der Team-App ein. Er liegt verschlüsselt in settings (Schlüssel aus
// SESSION_SECRET abgeleitet) und wird nie an den Browser zurückgegeben.
// Alternativ geht die Vercel-Variable BUNNY_STREAM_KEY, sie hat Vorrang.

const KEY = 'bunny-stats-key';
const API = 'https://video.bunnycdn.com';
const TIMEOUT_MS = 8000;
const CACHE_MS = 5 * 60 * 1000;
const PAGE_SIZE = 100;
const MAX_PAGES = 15;
export const BUNNY_KEY = /^[A-Za-z0-9-]{20,120}$/;

export type VideoLink = { matchId: string; videoIds: string[] };

export interface VideoGameStat {
  matchId: string;
  matchday: number;
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
  views: number;
  watchSeconds: number | null; // null = nicht abgefragt bzw. gerade nicht verfügbar
  length: number; // Länge des Spiel-Videos in Sekunden
}
export interface VideoStatsResult {
  configured: boolean;
  days: number;
  views: number; // im Zeitraum
  watchSeconds: number; // im Zeitraum
  daily: { day: string; views: number; watchSeconds: number }[];
  games: VideoGameStat[]; // gesamte Laufzeit, meistgesehen zuerst
  error?: string;
}

function secretKey(): Buffer | null {
  const s = process.env.SESSION_SECRET;
  return s ? createHash('sha256').update(`bunny-stats:${s}`).digest() : null;
}

function encrypt(plain: string): string | null {
  const key = secretKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

function decrypt(stored: unknown): string | null {
  const key = secretKey();
  if (!key || typeof stored !== 'string') return null;
  try {
    const [iv, tag, data] = stored.split('.').map((p) => Buffer.from(p, 'base64'));
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch {
    return null; // SESSION_SECRET geändert oder Eintrag beschädigt → neu eintragen
  }
}

async function readKey(): Promise<string | null> {
  const env = process.env.BUNNY_STREAM_KEY?.trim();
  if (env) return env;
  const rows = await sql`SELECT value FROM settings WHERE key = ${KEY}`;
  const v = rows[0]?.value as { enc?: unknown } | undefined;
  return decrypt(v?.enc);
}

class BunnyError extends Error {
  constructor(readonly status: number) {
    super(`Bunny ${status}`);
  }
}

async function bunny<T>(path: string, key: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    headers: { AccessKey: key, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new BunnyError(res.status);
  return (await res.json()) as T;
}

// Schlüssel erst gegen Bunny prüfen, dann speichern.
export async function saveBunnyKey(libraryId: string, key: string): Promise<'ok' | 'invalid' | 'unreachable' | 'no-secret'> {
  try {
    await bunny(`/library/${libraryId}/videos?page=1&itemsPerPage=1`, key);
  } catch (err) {
    return err instanceof BunnyError && err.status < 500 ? 'invalid' : 'unreachable';
  }
  const enc = encrypt(key);
  if (!enc) return 'no-secret';
  await sql`
    INSERT INTO settings (key, value) VALUES (${KEY}, ${JSON.stringify({ enc })}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  cache.clear();
  return 'ok';
}

type BunnyVideo = { guid?: string; title?: string; length?: number; views?: number };
type BunnyPage = { totalItems?: number; items?: BunnyVideo[] };
type BunnyStats = { viewsChart?: Record<string, number> | null; watchTimeChart?: Record<string, number> | null };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

async function allVideos(libraryId: string, key: string): Promise<BunnyVideo[]> {
  const page = (n: number) => bunny<BunnyPage>(`/library/${libraryId}/videos?page=${n}&itemsPerPage=${PAGE_SIZE}&orderBy=date`, key);
  const first = await page(1);
  const pages = Math.min(MAX_PAGES, Math.ceil(num(first.totalItems) / PAGE_SIZE));
  const rest = pages > 1 ? await Promise.all(Array.from({ length: pages - 1 }, (_, i) => page(i + 2))) : [];
  return [first, ...rest].flatMap((p) => p.items ?? []);
}

// Wiedergabezeit je Video: Die Videoliste liefert sie nicht (dort steht immer 0), nur die
// Statistik des einzelnen Videos. Abgefragt wird, was schon Aufrufe hat, höchstens
// WATCH_PARALLEL gleichzeitig; Werte ohne neue Aufrufe bleiben eine Stunde gemerkt.
const WATCH_PARALLEL = 12;
const WATCH_CACHE_MS = 60 * 60 * 1000;
const WATCH_DAYS = 364; // Bunny hebt die Statistik ein Jahr auf
const watchCache = new Map<string, { at: number; views: number; seconds: number }>();

async function watchTimes(libraryId: string, key: string, videos: { guid: string; views: number }[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const now = new Date();
  const range = `dateFrom=${new Date(now.getTime() - WATCH_DAYS * 86_400_000).toISOString()}&dateTo=${now.toISOString()}`;
  const queue = [...videos];
  const worker = async () => {
    for (let v = queue.shift(); v; v = queue.shift()) {
      const hit = watchCache.get(v.guid);
      if (hit && hit.views === v.views && now.getTime() - hit.at < WATCH_CACHE_MS) {
        out.set(v.guid, hit.seconds);
        continue;
      }
      try {
        const s = await bunny<BunnyStats>(`/library/${libraryId}/statistics?videoGuid=${encodeURIComponent(v.guid)}&${range}`, key);
        const seconds = Object.values(s.watchTimeChart ?? {}).reduce((sum, n) => sum + num(n), 0);
        watchCache.set(v.guid, { at: now.getTime(), views: v.views, seconds });
        out.set(v.guid, seconds);
      } catch (err) {
        console.error('Bunny-Wiedergabezeit', v.guid, err instanceof Error ? err.message : err);
      }
    }
  };
  await Promise.all(Array.from({ length: WATCH_PARALLEL }, worker));
  return out;
}

const cache = new Map<string, { at: number; data: VideoStatsResult }>();

const empty = (days: number): VideoStatsResult => ({ configured: false, days, views: 0, watchSeconds: 0, daily: [], games: [] });

// detail = zusätzlich die Wiedergabezeit je Spiel (eine Bunny-Abfrage je Video, nur für die volle Ansicht).
export async function readVideoStats(libraryId: string, links: VideoLink[], days: number, detail: boolean): Promise<VideoStatsResult> {
  const key = await readKey();
  if (!key || !libraryId) return empty(days);

  const cacheKey = `${libraryId}:${days}:${detail}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  // Bunny rechnet in UTC-Tagen: heute und die (days − 1) Tage davor.
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
  let videos: BunnyVideo[];
  let stats: BunnyStats;
  try {
    [videos, stats] = await Promise.all([
      allVideos(libraryId, key),
      bunny<BunnyStats>(`/library/${libraryId}/statistics?dateFrom=${from.toISOString()}&dateTo=${now.toISOString()}`, key),
    ]);
  } catch (err) {
    console.error('Bunny-Statistik', err instanceof Error ? err.message : err);
    const denied = err instanceof BunnyError && (err.status === 401 || err.status === 403);
    return { ...empty(days), configured: !denied, error: denied ? 'Der Bunny-Schlüssel gilt nicht mehr.' : 'Bunny ist gerade nicht erreichbar.' };
  }

  const matches = (await sql`
    SELECT m.id, m.matchday, m.import_ref AS "importRef", m.home_score AS "homeScore", m.away_score AS "awayScore",
           h.name AS home, a.name AS away
    FROM matches m
    LEFT JOIN teams h ON h.id = m.home_team_id
    LEFT JOIN teams a ON a.id = m.away_team_id
  `) as { id: string; matchday: number; importRef: string | null; homeScore: number | null; awayScore: number | null; home: string | null; away: string | null }[];
  const byId = new Map(matches.map((m) => [m.id, m]));
  // Spielnummer (HL-…) aus dem Videotitel als Rückfall: so zählen auch ältere Fassungen
  // eines Spiels mit, die inzwischen durch ein neues Video ersetzt wurden.
  const byRef = new Map<string, string | null>();
  for (const m of matches) {
    if (m.importRef) byRef.set(m.importRef, byRef.has(m.importRef) ? null : m.id); // doppelt = nicht eindeutig
  }
  const byVideo = new Map(links.flatMap((l) => l.videoIds.map((v) => [v.toLowerCase(), l.matchId] as const)));

  const assigned = videos.flatMap((v) => {
    const ref = /\bHL-\d+\b/.exec(v.title ?? '')?.[0];
    const matchId = byVideo.get((v.guid ?? '').toLowerCase()) ?? (ref ? byRef.get(ref) : null);
    const m = matchId ? byId.get(matchId) : undefined;
    return m ? [{ guid: v.guid ?? '', views: num(v.views), length: num(v.length), m }] : [];
  });
  const watched = detail ? await watchTimes(libraryId, key, assigned.filter((v) => v.guid && v.views > 0)) : null;

  const games = new Map<string, VideoGameStat>();
  for (const { guid, views, length, m } of assigned) {
    const g = games.get(m.id) ?? {
      matchId: m.id,
      matchday: m.matchday,
      home: m.home ?? '',
      away: m.away ?? '',
      homeScore: m.homeScore,
      awayScore: m.awayScore,
      views: 0,
      watchSeconds: watched ? 0 : null,
      length: 0,
    };
    g.views += views;
    // Fehlt der Wert eines Videos, lieber keine Zeit zeigen als eine zu kleine.
    const seconds = views > 0 ? watched?.get(guid) : 0;
    g.watchSeconds = g.watchSeconds === null || seconds === undefined ? null : g.watchSeconds + seconds;
    g.length = Math.max(g.length, length);
    games.set(m.id, g);
  }

  const perDay = new Map<string, { views: number; watchSeconds: number }>();
  for (let i = 0; i < days; i++) {
    perDay.set(new Date(from.getTime() + i * 86_400_000).toISOString().slice(0, 10), { views: 0, watchSeconds: 0 });
  }
  for (const [t, n] of Object.entries(stats.viewsChart ?? {})) {
    const d = perDay.get(t.slice(0, 10));
    if (d) d.views += num(n);
  }
  for (const [t, n] of Object.entries(stats.watchTimeChart ?? {})) {
    const d = perDay.get(t.slice(0, 10));
    if (d) d.watchSeconds += num(n);
  }
  const daily = [...perDay].map(([day, d]) => ({ day, ...d }));

  const data: VideoStatsResult = {
    configured: true,
    days,
    views: daily.reduce((s, d) => s + d.views, 0),
    watchSeconds: daily.reduce((s, d) => s + d.watchSeconds, 0),
    daily,
    games: [...games.values()].sort((a, b) => b.views - a.views || (b.watchSeconds ?? 0) - (a.watchSeconds ?? 0)),
  };
  if (!detail || data.games.every((g) => g.watchSeconds !== null)) cache.set(cacheKey, { at: Date.now(), data });
  return data;
}
