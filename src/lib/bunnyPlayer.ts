// Minimaler Client für die Playback Control API des Bunny-Stream-Players
// (iframe.mediadelivery.net). Bunny spricht das player.js-Protokoll per
// postMessage: JSON-String { context: 'player.js', version, method, value?, listener? }.
// Getter (getPaused, getCurrentTime …) antworten mit demselben `listener`.
// Bewusst ohne Bunnys Script (assets.mediadelivery.net): kein Fremd-Script, kein
// „ready“-Handshake nötig – Befehle kommen an, sobald der Player im iframe läuft.

const CONTEXT = 'player.js';
const VERSION = '0.1.0';
let seq = 0;

export type BunnyStatus = { paused?: boolean; currentTime?: number };

export type BunnyPlayer = {
  call: (method: string, value?: unknown) => void;
  get: <T>(method: string, timeoutMs?: number) => Promise<T | undefined>;
  // Bunnys zweiter Kanal („bunnystream“). player.js antwortet erst, wenn das Video Daten
  // geladen hat – auf dem iPhone also nie vor dem ersten Abspielen (gemessen 26.12.2026).
  // Dieser Kanal geht schon vorher: command('activate') schaltet die Meldungen ein,
  // danach gehen 'play' und 'pause'.
  command: (name: 'activate' | 'play' | 'pause') => void;
  onStatus: (handler: (event: string, status: BunnyStatus) => void) => void;
  dispose: () => void;
};

export function connectBunnyPlayer(iframe: HTMLIFrameElement): BunnyPlayer {
  let origin = '*';
  try {
    origin = new URL(iframe.src).origin;
  } catch {
    /* ungültige src – dann an jeden Empfänger (enthält keine Daten) */
  }
  const pending = new Map<string, (value: unknown) => void>();
  let statusHandler: ((event: string, status: BunnyStatus) => void) | null = null;

  const onMessage = (e: MessageEvent) => {
    if (e.source !== iframe.contentWindow) return;
    let data: unknown = e.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (!data || typeof data !== 'object') return;
    const s = data as { channel?: unknown; event?: unknown; status?: BunnyStatus };
    if (s.channel === 'bunnystream') {
      statusHandler?.(String(s.event), s.status ?? {});
      return;
    }
    const d = data as { context?: unknown; listener?: unknown; value?: unknown };
    if (d.context !== CONTEXT || d.listener == null) return;
    const key = String(d.listener);
    const resolve = pending.get(key);
    if (!resolve) return;
    pending.delete(key);
    resolve(d.value);
  };
  window.addEventListener('message', onMessage);

  const post = (msg: Record<string, unknown>) => {
    iframe.contentWindow?.postMessage(JSON.stringify({ context: CONTEXT, version: VERSION, ...msg }), origin);
  };

  return {
    call(method, value) {
      post(value === undefined ? { method } : { method, value });
    },
    get<T>(method: string, timeoutMs = 600) {
      return new Promise<T | undefined>((resolve) => {
        const listener = `hl-${++seq}`;
        const timer = window.setTimeout(() => {
          pending.delete(listener);
          resolve(undefined);
        }, timeoutMs);
        pending.set(listener, (value) => {
          window.clearTimeout(timer);
          resolve(value as T);
        });
        post({ method, listener });
      });
    },
    command(name) {
      iframe.contentWindow?.postMessage({ command: name }, origin);
    },
    onStatus(handler) {
      statusHandler = handler;
    },
    dispose() {
      window.removeEventListener('message', onMessage);
      pending.clear();
      statusHandler = null;
    },
  };
}
