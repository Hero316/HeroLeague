import type { EventProtocolEntry } from '../types';

// Schiri-Protokoll für LIGA-Spiele – läuft unsichtbar im Hintergrund.
//
// Grundregel: Das Protokoll darf die Schiri-App NIE stören. Deshalb
//  • kein await im Bedienablauf – der Tipp ist längst fertig, wenn hier gesendet wird,
//  • jeder Schritt in try/catch, nichts wirft nach außen, nichts wird angezeigt,
//  • eigene Anfrage an /api/match-protocol, getrennt vom Speichern des Spiels.
//
// Die Uhrzeit (`at`) wird beim Tippen festgehalten. Geht das Senden schief (WLAN
// in der Halle), bleiben die Einträge in einer kleinen Warteschlange auf dem Handy
// (localStorage) und werden später nachgeschickt – die Uhrzeit bleibt die echte.

type Queued = EventProtocolEntry & { id: string; matchId: string };

const STORE_KEY = 'hl-liga-protokoll';
const MAX_QUEUE = 500;
const BATCH = 20;
const TIMEOUT_MS = 10_000;

let queue: Queued[] | null = null;
let flushing = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 5_000;

function load(): Queued[] {
  if (queue) return queue;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    queue = Array.isArray(arr) ? (arr as Queued[]) : [];
  } catch {
    queue = [];
  }
  return queue;
}

function persist() {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(queue ?? []));
  } catch {
    /* Speicher voll oder gesperrt – dann eben nur im Arbeitsspeicher */
  }
}

function makeId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* Fallback unten */
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function scheduleRetry() {
  try {
    if (retryTimer) return;
    const wait = retryDelay;
    retryDelay = Math.min(retryDelay * 2, 60_000);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void flush();
    }, wait);
  } catch {
    /* egal */
  }
}

// 'ok' = gespeichert, 'drop' = Server lehnt die Einträge dauerhaft ab (z. B. Spiel
// gelöscht) – nicht endlos neu senden, 'retry' = später nochmal versuchen.
async function send(matchId: string, batch: Queued[]): Promise<'ok' | 'drop' | 'retry'> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetch('/api/match-protocol', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      keepalive: true,
      signal: ctrl?.signal,
      body: JSON.stringify({
        matchId,
        entries: batch.map((e) => ({ id: e.id, type: e.type, at: e.at, team: e.team, field: e.field })),
      }),
    });
    if (res.ok) return 'ok';
    if (res.status === 400 || res.status === 404) return 'drop';
    return 'retry'; // 401 (neu anmelden), 403, 429, 5xx …
  } catch {
    return 'retry'; // kein Netz / Zeitüberschreitung
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function flush(): Promise<void> {
  if (flushing) return;
  flushing = true;
  let again = false;
  try {
    const pending = load();
    if (!pending.length) return;
    const matchId = pending[0].matchId;
    const batch = pending.filter((e) => e.matchId === matchId).slice(0, BATCH);
    const result = await send(matchId, batch);
    if (result === 'retry') {
      scheduleRetry();
      return;
    }
    const done = new Set(batch.map((e) => e.id));
    queue = load().filter((e) => !done.has(e.id));
    persist();
    retryDelay = 5_000;
    again = queue.length > 0;
  } catch {
    scheduleRetry();
  } finally {
    flushing = false;
  }
  if (again) setTimeout(() => void flush(), 0);
}

// Einträge eines Liga-Spiels festhalten und im Hintergrund senden. Wirft nie.
export function logLeagueProtocol(matchId: string, entries: EventProtocolEntry[]): void {
  try {
    if (!matchId || !entries.length) return;
    const q = load();
    for (const e of entries) q.push({ ...e, id: makeId(), matchId });
    if (q.length > MAX_QUEUE) q.splice(0, q.length - MAX_QUEUE);
    persist();
    setTimeout(() => void flush(), 0);
  } catch {
    /* Protokoll darf die Schiri-App nie stören */
  }
}

// Liegengebliebenes beim Öffnen der Schiri-App und sobald wieder Netz da ist nachschicken.
try {
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => void flush());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void flush();
    });
    setTimeout(() => void flush(), 3_000);
  }
} catch {
  /* egal */
}
