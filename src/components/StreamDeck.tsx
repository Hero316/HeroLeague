import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Mic, MicOff, Minus, Plus, Radio } from 'lucide-react';
import { apiFetch } from '../lib/api';

// ===========================================================================
// Handy-Stream-Deck (/deck, nur Super-Admins): Szenen und Ton beider OBS vom
// Handy steuern – auch über mobile Daten. Das Handy spricht nie direkt mit OBS:
// Befehle gehen an /api/obs-deck, das Overlay im jeweiligen OBS holt sie ab
// (~0,5 s) und führt sie aus. Wischen: links Feld 1, rechts Feld 2.
// ===========================================================================

type InputState = { muted: boolean | null; db: number | null };
type FieldState = { obs: boolean; scene: string | null; replay: boolean; inputs: Record<string, InputState>; age: number } | null;
type DeckData = {
  config: { scenes: string[]; audio: string[] };
  audio: Record<string, string[]>;
  fields: Record<string, FieldState>;
  key: string;
};
type Cmd = { type: 'scene'; scene: string } | { type: 'mute'; input: string; muted: boolean } | { type: 'volume'; input: string; db: number };

const FIELD_COLOR: Record<number, string> = { 1: '#22DFC9', 2: '#FFB020' };
const ONLINE_MS = 4000; // so frisch muss die Meldung des Overlays sein
const STEP_DB = 3;

const fmtDb = (db: number | null) => (db === null ? '–' : db <= -60 ? '−∞' : `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(Math.round(db * 10) / 10).toString().replace('.', ',')} dB`);

export default function StreamDeck({ onExit }: { onExit: () => void }) {
  const [data, setData] = useState<DeckData | null>(null);
  const [error, setError] = useState('');
  const [field, setField] = useState(1);
  const [sendError, setSendError] = useState('');
  // Optimistisch: zuletzt gedrückte Szene / Stumm / Lautstärke, bis OBS sie bestätigt.
  const [pending, setPending] = useState<Record<string, { value: unknown; until: number }>>({});
  const lastTap = useRef<Record<string, number>>({});
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const d = await apiFetch<DeckData>('/api/obs-deck');
      setData(d);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Fehler beim Laden');
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      if (document.visibilityState === 'visible') await load();
      if (alive) timer = setTimeout(loop, 800);
    };
    loop();
    const t = setInterval(() => setTick((n) => n + 1), 500);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(t);
    };
  }, [load]);

  const pend = (k: string) => {
    const p = pending[k];
    return p && p.until > Date.now() ? p.value : undefined;
  };

  const send = async (f: number, cmd: Cmd, tapKey: string, optimistic: { key: string; value: unknown }) => {
    // Doppeltippen: dieselbe Taste innerhalb von 0,4 s zählt nur einmal.
    const now = Date.now();
    if (now - (lastTap.current[tapKey] ?? 0) < 400) return;
    lastTap.current[tapKey] = now;
    setPending((p) => ({ ...p, [optimistic.key]: { value: optimistic.value, until: now + 3000 } }));
    try {
      await apiFetch('/api/obs-deck', { method: 'POST', body: JSON.stringify({ action: 'cmd', field: f, cmd }) });
      setSendError('');
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Befehl nicht gesendet');
      setPending((p) => {
        const n = { ...p };
        delete n[optimistic.key];
        return n;
      });
    }
  };

  // Wischen zwischen Feld 1 und 2
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const t = touch.current;
    touch.current = null;
    if (!t) return;
    const dx = e.changedTouches[0].clientX - t.x;
    const dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    setField(dx < 0 ? 2 : 1);
  };

  const color = FIELD_COLOR[field];
  const st = data?.fields?.[field] ?? null;
  const overlayOnline = !!st && st.age < ONLINE_MS;
  const online = overlayOnline && !!st?.obs;
  const scenes = data?.config.scenes ?? [];
  const audio = data?.audio?.[field] ?? [];

  return (
    <div
      className="min-h-[100dvh] bg-[#05090A] text-white font-sans flex flex-col select-none"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}
    >
      {/* Kopf: Feld groß in Feldfarbe + Status */}
      <header
        className="sticky top-0 z-10 bg-[#05090A]/95 backdrop-blur border-b border-white/10 px-4 pb-3"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 0.75rem)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onExit}
            className="flex items-center gap-1 text-[12px] font-bold uppercase tracking-wider text-white/60 py-2 pr-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Website
          </button>
          <div className="flex gap-1.5">
            {[1, 2].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setField(f)}
                className="px-3 py-1.5 rounded-lg text-[12px] font-black uppercase tracking-wider cursor-pointer"
                style={f === field ? { background: FIELD_COLOR[f], color: '#061012' } : { background: 'rgba(255,255,255,.06)', color: 'rgba(255,255,255,.6)' }}
              >
                Feld {f}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="font-display font-black uppercase leading-none text-[56px]" style={{ color }}>
            Feld {field}
          </div>
          <div className="text-right pb-1 min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-black uppercase tracking-wider">
              <span className={`w-2.5 h-2.5 rounded-full ${online ? 'bg-emerald-400' : 'bg-hl-red'}`} />
              <span className={online ? 'text-emerald-300' : 'text-[#FF8A7D]'}>
                {!data ? 'Lädt …' : online ? 'OBS verbunden' : overlayOnline ? 'OBS nicht verbunden' : 'Overlay offline'}
              </span>
            </div>
            {online && st?.scene && <div className="text-[12px] text-white/55 truncate">Läuft: {st.scene}</div>}
          </div>
        </div>
        {online && st?.replay && (
          <div className="mt-2 rounded-lg bg-hl-red/20 border border-hl-red/40 px-3 py-2 text-[13px] font-bold text-[#FFB4AA]">
            Replay läuft – eine Szenen-Taste wirkt direkt danach.
          </div>
        )}
        {(error || sendError) && (
          <div className="mt-2 rounded-lg bg-hl-red/20 border border-hl-red/40 px-3 py-2 text-[13px] font-bold text-[#FFB4AA]">{sendError || error}</div>
        )}
      </header>

      <main className={`flex-1 px-4 pt-4 space-y-6 transition-opacity ${online ? '' : 'opacity-40 pointer-events-none grayscale'}`}>
        {/* Szenen */}
        <section className="grid grid-cols-2 gap-3">
          {scenes.map((sc) => {
            const want = pend(`${field}:scene`);
            const active = (want ?? st?.scene) === sc;
            const confirmed = st?.scene === sc;
            return (
              <button
                key={sc}
                type="button"
                onClick={() => send(field, { type: 'scene', scene: sc }, `${field}:scene:${sc}`, { key: `${field}:scene`, value: sc })}
                className="min-h-[96px] rounded-2xl px-3 py-4 text-center font-display font-black uppercase leading-tight text-[20px] active:scale-[.97] transition-all cursor-pointer border-2"
                style={
                  active
                    ? {
                        background: confirmed ? color : 'transparent',
                        color: confirmed ? '#061012' : color,
                        borderColor: color,
                        boxShadow: confirmed ? `0 0 28px -4px ${color}` : 'none',
                      }
                    : { background: 'rgba(255,255,255,.05)', borderColor: 'rgba(255,255,255,.08)', color: '#fff' }
                }
              >
                {sc}
              </button>
            );
          })}
        </section>

        {/* Ton */}
        <section className="space-y-3">
          {audio.map((name) => {
            const s = st?.inputs?.[name];
            const mutedWant = pend(`${field}:mute:${name}`) as boolean | undefined;
            const muted = mutedWant ?? s?.muted ?? null;
            const dbWant = pend(`${field}:vol:${name}`) as number | undefined;
            const db = dbWant ?? s?.db ?? null;
            const missing = !!st && online && s && s.muted === null && s.db === null;
            const setVol = (delta: number) => {
              const base = db ?? 0;
              const next = Math.round(Math.max(-60, Math.min(12, base + delta)) * 10) / 10;
              send(field, { type: 'volume', input: name, db: next }, `${field}:vol:${name}:${delta}`, { key: `${field}:vol:${name}`, value: next });
            };
            return (
              <div key={name} className="rounded-2xl bg-white/[.04] border border-white/10 p-3">
                <div className="flex items-center justify-between gap-2 mb-2 min-w-0">
                  <span className="font-bold text-[15px] truncate">{name}</span>
                  <span className="text-[13px] font-bold tabular-nums text-white/60 shrink-0">{missing ? 'nicht in OBS' : fmtDb(db)}</span>
                </div>
                <div className="grid grid-cols-[1fr_64px_64px] gap-2">
                  <button
                    type="button"
                    disabled={muted === null}
                    onClick={() =>
                      send(field, { type: 'mute', input: name, muted: !muted }, `${field}:mute:${name}`, { key: `${field}:mute:${name}`, value: !muted })
                    }
                    className={`min-h-[64px] rounded-xl flex items-center justify-center gap-2 font-black uppercase tracking-wide text-[16px] active:scale-[.97] transition-all cursor-pointer disabled:opacity-40 ${
                      muted ? 'bg-hl-red text-white' : 'bg-emerald-500/90 text-[#04120d]'
                    }`}
                  >
                    {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                    {muted === null ? '–' : muted ? 'Stumm' : 'An'}
                  </button>
                  <button
                    type="button"
                    disabled={db === null}
                    onClick={() => setVol(-STEP_DB)}
                    aria-label={`${name} leiser`}
                    className="min-h-[64px] rounded-xl bg-white/[.07] border border-white/10 flex items-center justify-center active:scale-[.95] cursor-pointer disabled:opacity-40"
                  >
                    <Minus className="w-6 h-6" />
                  </button>
                  <button
                    type="button"
                    disabled={db === null}
                    onClick={() => setVol(STEP_DB)}
                    aria-label={`${name} lauter`}
                    className="min-h-[64px] rounded-xl bg-white/[.07] border border-white/10 flex items-center justify-center active:scale-[.95] cursor-pointer disabled:opacity-40"
                  >
                    <Plus className="w-6 h-6" />
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      </main>

      {data && <DeckSettings data={data} onSaved={load} />}
    </div>
  );
}

// Unten: Namen in OBS anpassen (weitere Mikros) + Overlay-Links mit Schlüssel.
function DeckSettings({ data, onSaved }: { data: DeckData; onSaved: () => void }) {
  const [scenes, setScenes] = useState(data.config.scenes.join('\n'));
  const [audio, setAudio] = useState(data.config.audio.join('\n'));
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [copied, setCopied] = useState<number | null>(null);
  const base = typeof window !== 'undefined' ? window.location.origin : '';

  const save = async () => {
    setState('saving');
    try {
      await apiFetch('/api/obs-deck', {
        method: 'POST',
        body: JSON.stringify({
          action: 'config',
          scenes: scenes.split('\n').map((s) => s.trim()).filter(Boolean),
          audio: audio.split('\n').map((s) => s.trim()).filter(Boolean),
        }),
      });
      setState('saved');
      onSaved();
    } catch {
      setState('error');
    }
  };

  const link = (f: number) => `${base}/overlay?feld=${f}&replay=1&obs=${4454 + f}&key=${data.key}`;
  const copy = async (f: number) => {
    try {
      await navigator.clipboard.writeText(link(f));
      setCopied(f);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      window.prompt('Link kopieren:', link(f));
    }
  };

  return (
    <details className="mx-4 mt-8 rounded-2xl border border-white/10 bg-white/[.03]">
      <summary className="px-4 py-3 text-[13px] font-bold uppercase tracking-wider text-white/60 cursor-pointer">Einstellungen & OBS-Links</summary>
      <div className="px-4 pb-4 space-y-4">
        <label className="block">
          <span className="text-[12px] font-bold uppercase tracking-wider text-white/50">Szenen (je Zeile, genau wie in OBS)</span>
          <textarea
            value={scenes}
            onChange={(e) => setScenes(e.target.value)}
            rows={4}
            className="mt-1 w-full rounded-xl bg-black/40 border border-white/10 p-3 text-[15px] text-white"
          />
        </label>
        <label className="block">
          <span className="text-[12px] font-bold uppercase tracking-wider text-white/50">Tonquellen (je Zeile, {'{feld}'} = Feldnummer)</span>
          <textarea
            value={audio}
            onChange={(e) => setAudio(e.target.value)}
            rows={4}
            className="mt-1 w-full rounded-xl bg-black/40 border border-white/10 p-3 text-[15px] text-white"
          />
        </label>
        <button
          type="button"
          onClick={save}
          disabled={state === 'saving'}
          className="w-full min-h-[48px] rounded-xl bg-brand-accent text-white font-black uppercase tracking-wider disabled:opacity-60 cursor-pointer"
        >
          {state === 'saving' ? 'Speichert …' : state === 'saved' ? 'Gespeichert' : state === 'error' ? 'Fehler – nochmal' : 'Speichern'}
        </button>

        <div className="space-y-2">
          <span className="text-[12px] font-bold uppercase tracking-wider text-white/50 flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5" /> Overlay-Link mit Deck-Schlüssel (in OBS noch &pw=… anhängen)
          </span>
          {[1, 2].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => copy(f)}
              className="w-full flex items-center gap-2 rounded-xl bg-black/40 border border-white/10 px-3 py-2.5 text-left cursor-pointer min-w-0"
            >
              <span className="text-[12px] font-black uppercase shrink-0" style={{ color: FIELD_COLOR[f] }}>
                Feld {f}
              </span>
              <span className="text-[12px] text-white/60 truncate min-w-0 flex-1">{link(f)}</span>
              {copied === f ? <Check className="w-4 h-4 text-emerald-400 shrink-0" /> : <Copy className="w-4 h-4 text-white/50 shrink-0" />}
            </button>
          ))}
        </div>
      </div>
    </details>
  );
}
