import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Mic, MicOff, Minus, Plus, Radio } from 'lucide-react';
import { apiFetch } from '../lib/api';

// ===========================================================================
// Handy-Stream-Deck (/deck, nur Super-Admins): Szenen und Ton beider OBS vom
// Handy steuern – auch über mobile Daten. Das Handy spricht nie direkt mit OBS:
// Befehle gehen an /api/obs-deck, das Overlay im jeweiligen OBS holt sie ab
// (~0,5 s) und führt sie aus. Reiter/Wischen: Feld 1 · Feld 2 · Beide.
// ===========================================================================

type InputState = { muted: boolean | null; db: number | null };
type FieldState = {
  obs: boolean;
  scene: string | null;
  replay: boolean;
  inputs: Record<string, InputState>;
  levels?: Record<string, [number, number][]>; // je Kanal [magnitude, peak] in dB
  age: number;
} | null;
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

type Tab = 1 | 2 | 'both';
const TABS: Tab[] = [1, 2, 'both'];
const INTRO_SCENE = 'Intro';
const INTRO_MS = 30_000; // Intro-Video 29,8 s – so lange keine Szenen wechseln
const LIVE_MSG_MS = 20_000; // danach so lange „LIVE – ihr seid drauf"
const SPECIAL = ['Warteschleife', 'Gleich los', 'Gleich weiter'];
const INTRO_STORE = 'hl-deck-intro';

function loadIntro(): Record<number, number> {
  try {
    const v = JSON.parse(localStorage.getItem(INTRO_STORE) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export default function StreamDeck({ onExit }: { onExit: () => void }) {
  const [data, setData] = useState<DeckData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>(1);
  const [sendError, setSendError] = useState('');
  // Optimistisch: zuletzt gedrückte Szene / Stumm / Lautstärke, bis OBS sie bestätigt.
  const [pending, setPending] = useState<Record<string, { value: unknown; until: number }>>({});
  const lastTap = useRef<Record<string, number>>({});
  const [, setTick] = useState(0);
  // Intro: Startzeit je Feld (übersteht ein Neuladen der Seite).
  const [intro, setIntro] = useState<Record<number, number>>(loadIntro);
  // Intro-Taste: erst „scharf", zweiter Tipp (oder Halten) startet.
  const [armed, setArmed] = useState<string | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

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
      if (alive) timer = setTimeout(loop, 500);
    };
    loop();
    const t = setInterval(() => setTick((n) => n + 1), 250);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(t);
      clearTimeout(armTimer.current);
      clearTimeout(holdTimer.current);
    };
  }, [load]);

  const now = Date.now();
  const pend = (k: string) => {
    const p = pending[k];
    return p && p.until > Date.now() ? p.value : undefined;
  };
  const info = (f: number) => {
    const st = data?.fields?.[f] ?? null;
    const overlayOnline = !!st && st.age < ONLINE_MS;
    return { st, overlayOnline, online: overlayOnline && !!st?.obs };
  };
  const introLeft = (f: number) => {
    const t = intro[f];
    return t ? Math.max(0, INTRO_MS - (now - t)) : 0;
  };
  const sceneLocked = (f: number) => introLeft(f) > 0;

  const send = async (f: number, cmd: Cmd, tapKey: string, optimistic: { key: string; value: unknown }) => {
    // Doppeltippen: dieselbe Taste innerhalb von 0,4 s zählt nur einmal.
    const t = Date.now();
    if (t - (lastTap.current[tapKey] ?? 0) < 400) return true;
    lastTap.current[tapKey] = t;
    setPending((p) => ({ ...p, [optimistic.key]: { value: optimistic.value, until: t + 3000 } }));
    try {
      await apiFetch('/api/obs-deck', { method: 'POST', body: JSON.stringify({ action: 'cmd', field: f, cmd }) });
      return true;
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Befehl nicht gesendet');
      setPending((p) => {
        const n = { ...p };
        delete n[optimistic.key];
        return n;
      });
      return false;
    }
  };

  // Szene an ein oder beide Felder. Offline-Felder werden übersprungen und rot gemeldet.
  const sendScene = async (fields: number[], scene: string) => {
    const ok = fields.filter((f) => info(f).online && !sceneLocked(f));
    const off = fields.filter((f) => !info(f).online);
    const results = await Promise.all(
      ok.map((f) => send(f, { type: 'scene', scene }, `${f}:scene:${scene}`, { key: `${f}:scene`, value: scene }))
    );
    if (off.length) setSendError(`${off.map((f) => `Feld ${f}`).join(' und ')} nicht verbunden`);
    else if (results.every(Boolean)) setSendError('');
    return ok;
  };

  const startIntro = async (fields: number[]) => {
    setArmed(null);
    const started = await sendScene(fields, INTRO_SCENE);
    if (!started.length) return;
    const t = Date.now();
    setIntro((prev) => {
      const next = { ...prev };
      for (const f of started) next[f] = t;
      try {
        localStorage.setItem(INTRO_STORE, JSON.stringify(next));
      } catch {
        /* egal */
      }
      return next;
    });
  };

  // Intro-Taste: erster Tipp macht scharf (3 s), zweiter startet. Halten (0,6 s) startet sofort.
  const introTap = (key: string, fields: number[]) => {
    if (armed === key) return startIntro(fields);
    setArmed(key);
    clearTimeout(armTimer.current);
    armTimer.current = setTimeout(() => setArmed(null), 3000);
  };
  const introHold = (fields: number[]) => ({
    onPointerDown: () => {
      clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => startIntro(fields), 600);
    },
    onPointerUp: () => clearTimeout(holdTimer.current),
    onPointerLeave: () => clearTimeout(holdTimer.current),
    onPointerCancel: () => clearTimeout(holdTimer.current),
  });

  // Wischen: Feld 1 ⇄ Feld 2 ⇄ Beide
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
    const i = TABS.indexOf(tab);
    setTab(TABS[Math.max(0, Math.min(TABS.length - 1, i + (dx < 0 ? 1 : -1)))]);
  };

  const both = tab === 'both';
  const fieldsHere = both ? [1, 2] : [tab];
  const color = both ? '#FFFFFF' : FIELD_COLOR[tab];
  const scenes = data?.config.scenes ?? [];
  const anyOnline = fieldsHere.some((f) => info(f).online);

  // Intro-Countdown / LIVE-Meldung für die Felder dieses Reiters
  const introRun = fieldsHere.map((f) => introLeft(f)).filter((l) => l > 0);
  const liveNow = fieldsHere.some((f) => intro[f] && now - intro[f] >= INTRO_MS && now - intro[f] < INTRO_MS + LIVE_MSG_MS);

  // ---- Bausteine ----------------------------------------------------------
  const sceneButton = (sc: string, fields: number[], big = false) => {
    const isIntro = sc === INTRO_SCENE;
    const key = `intro:${fields.join('')}`;
    const locked = fields.every((f) => sceneLocked(f) || !info(f).online);
    const states = fields.map((f) => {
      const want = pend(`${f}:scene`);
      const cur = info(f).st?.scene;
      return { f, active: (want ?? cur) === sc, confirmed: cur === sc };
    });
    const single = fields.length === 1 ? states[0] : null;
    const c = single ? FIELD_COLOR[single.f] : '#FFFFFF';
    const lit = single ? single.active : states.every((s) => s.active);
    const confirmed = single ? single.confirmed : states.every((s) => s.confirmed);
    const isArmed = isIntro && armed === key;
    return (
      <button
        key={`${sc}-${fields.join('')}`}
        type="button"
        disabled={locked}
        onClick={() => (isIntro ? introTap(key, fields) : sendScene(fields, sc))}
        {...(isIntro ? introHold(fields) : {})}
        className={`relative ${big ? 'min-h-[84px] text-[22px]' : 'min-h-[96px] text-[20px]'} rounded-2xl px-3 py-4 text-center font-display font-black uppercase leading-tight active:scale-[.97] transition-all cursor-pointer border-2 disabled:opacity-35 disabled:cursor-not-allowed ${isArmed ? 'animate-pulse' : ''}`}
        style={
          isArmed
            ? { background: '#E6238E', borderColor: '#E6238E', color: '#fff' }
            : lit
              ? {
                  background: confirmed ? c : 'transparent',
                  color: confirmed ? '#061012' : c,
                  borderColor: c,
                  boxShadow: confirmed ? `0 0 28px -4px ${c}` : 'none',
                }
              : { background: 'rgba(255,255,255,.05)', borderColor: 'rgba(255,255,255,.08)', color: '#fff' }
        }
      >
        {isArmed ? 'Nochmal tippen = Intro starten' : isIntro ? 'Intro starten' : sc}
        {/* Im Reiter „Beide": welches Feld steht gerade auf dieser Szene? */}
        {!single && (
          <span className="absolute top-2 right-2 flex gap-1">
            {states.map((s) => (
              <span
                key={s.f}
                className="w-5 h-5 rounded-full text-[11px] font-sans font-black flex items-center justify-center border"
                style={
                  s.confirmed
                    ? { background: FIELD_COLOR[s.f], borderColor: FIELD_COLOR[s.f], color: '#061012' }
                    : s.active
                      ? { borderColor: FIELD_COLOR[s.f], color: FIELD_COLOR[s.f] }
                      : { borderColor: 'rgba(255,255,255,.15)', color: 'rgba(255,255,255,.3)' }
                }
              >
                {s.f}
              </span>
            ))}
          </span>
        )}
      </button>
    );
  };

  const audioCard = (f: number, name: string) => {
    const { st, online } = info(f);
    const s = st?.inputs?.[name];
    const mutedWant = pend(`${f}:mute:${name}`) as boolean | undefined;
    const muted = mutedWant ?? s?.muted ?? null;
    const dbWant = pend(`${f}:vol:${name}`) as number | undefined;
    const db = dbWant ?? s?.db ?? null;
    const missing = !!st && online && s && s.muted === null && s.db === null;
    const setVol = (delta: number) => {
      const base = db ?? 0;
      const next = Math.round(Math.max(-60, Math.min(12, base + delta)) * 10) / 10;
      send(f, { type: 'volume', input: name, db: next }, `${f}:vol:${name}:${delta}`, { key: `${f}:vol:${name}`, value: next });
    };
    return (
      <div
        key={`${f}-${name}`}
        className={`rounded-2xl bg-white/[.04] border border-white/10 p-3 transition-opacity ${online ? '' : 'opacity-40 pointer-events-none grayscale'}`}
      >
        <div className="flex items-center justify-between gap-2 mb-2 min-w-0">
          <span className="font-bold text-[15px] truncate">{name}</span>
          <span className="text-[13px] font-bold tabular-nums text-white/60 shrink-0">{missing ? 'nicht in OBS' : fmtDb(db)}</span>
        </div>
        <div className="grid grid-cols-[1fr_64px_64px] gap-2">
          <button
            type="button"
            disabled={muted === null}
            onClick={() => send(f, { type: 'mute', input: name, muted: !muted }, `${f}:mute:${name}`, { key: `${f}:mute:${name}`, value: !muted })}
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
        <LevelMeter levels={st?.levels?.[name] ?? null} muted={!!muted} />
      </div>
    );
  };

  const statusChip = (f: number) => {
    const { online, overlayOnline } = info(f);
    return (
      <span key={f} className="inline-flex items-center gap-1.5 text-[12px] font-black uppercase tracking-wider">
        <span className={`w-2.5 h-2.5 rounded-full ${online ? 'bg-emerald-400' : 'bg-hl-red'}`} />
        <span className={online ? 'text-emerald-300' : 'text-[#FF8A7D]'}>
          {both
            ? `F${f} ${online ? '✓' : '✗'}`
            : !data
              ? 'Lädt …'
              : online
                ? 'OBS verbunden'
                : overlayOnline
                  ? 'OBS nicht verbunden'
                  : 'Overlay offline'}
        </span>
      </span>
    );
  };

  const singleSt = both ? null : info(tab).st;
  const replayFields = fieldsHere.filter((f) => info(f).online && info(f).st?.replay);
  const specials = [...SPECIAL, INTRO_SCENE].filter((s) => scenes.includes(s));

  return (
    <div
      className="min-h-[100dvh] bg-[#05090A] text-white font-sans flex flex-col select-none"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}
    >
      {/* Kopf: Reiter + Titel in Feldfarbe + Status */}
      <header
        className="sticky top-0 z-10 bg-[#05090A]/95 backdrop-blur border-b border-white/10 px-4 pb-3"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 0.75rem)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onExit}
            className="flex items-center gap-1 text-[12px] font-bold uppercase tracking-wider text-white/60 py-2 pr-2 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" /> Website
          </button>
          <div className="flex gap-1.5">
            {TABS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className="px-3 py-1.5 rounded-lg text-[12px] font-black uppercase tracking-wider cursor-pointer"
                style={
                  t === tab
                    ? { background: t === 'both' ? '#FFFFFF' : FIELD_COLOR[t], color: '#061012' }
                    : { background: 'rgba(255,255,255,.06)', color: 'rgba(255,255,255,.6)' }
                }
              >
                {t === 'both' ? 'Beide' : `Feld ${t}`}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="font-display font-black uppercase leading-none text-[56px]" style={{ color }}>
            {both ? 'Beide' : `Feld ${tab}`}
          </div>
          <div className="text-right pb-1 min-w-0 flex flex-col items-end gap-1">
            <div className="flex gap-3">{fieldsHere.map(statusChip)}</div>
            {!both && info(tab).online && singleSt?.scene && <div className="text-[12px] text-white/55 truncate">Läuft: {singleSt.scene}</div>}
          </div>
        </div>
        {introRun.length > 0 && (
          <div className="mt-2 rounded-lg bg-[#E6238E]/20 border border-[#E6238E]/50 px-3 py-2">
            <div className="flex items-center justify-between text-[14px] font-black uppercase tracking-wider text-[#FF9FD0]">
              <span>Intro läuft …</span>
              <span className="tabular-nums">{Math.ceil(Math.max(...introRun) / 1000)} s</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-[#E6238E]" style={{ width: `${100 - (Math.max(...introRun) / INTRO_MS) * 100}%` }} />
            </div>
          </div>
        )}
        {introRun.length === 0 && liveNow && (
          <div className="mt-2 rounded-lg bg-emerald-500/20 border border-emerald-400/50 px-3 py-2 text-[15px] font-black uppercase tracking-wider text-emerald-300">
            LIVE – ihr seid drauf
          </div>
        )}
        {replayFields.length > 0 && (
          <div className="mt-2 rounded-lg bg-hl-red/20 border border-hl-red/40 px-3 py-2 text-[13px] font-bold text-[#FFB4AA]">
            {both ? `Feld ${replayFields.join(' + ')}: ` : ''}Replay läuft – eine Szenen-Taste wirkt direkt danach.
          </div>
        )}
        {(error || sendError) && (
          <div className="mt-2 rounded-lg bg-hl-red/20 border border-hl-red/40 px-3 py-2 text-[13px] font-bold text-[#FFB4AA]">{sendError || error}</div>
        )}
      </header>

      <main className={`flex-1 px-4 pt-4 space-y-6 transition-opacity ${anyOnline ? '' : 'opacity-40 pointer-events-none grayscale'}`}>
        {both ? (
          <>
            {/* Sondertasten für beide Felder */}
            {specials.length > 0 && <section className="grid grid-cols-1 gap-3">{specials.map((sc) => sceneButton(sc, [1, 2], true))}</section>}
            <section className="grid grid-cols-2 gap-3">
              {scenes.filter((s) => !specials.includes(s)).map((sc) => sceneButton(sc, [1, 2]))}
            </section>
            {[1, 2].map((f) => (
              <section key={f} className="space-y-3">
                <h3 className="font-display font-black uppercase text-[22px] leading-none" style={{ color: FIELD_COLOR[f] }}>
                  Ton Feld {f}
                </h3>
                {(data?.audio?.[f] ?? []).map((name) => audioCard(f, name))}
              </section>
            ))}
          </>
        ) : (
          <>
            <section className="grid grid-cols-2 gap-3">{scenes.map((sc) => sceneButton(sc, [tab]))}</section>
            <section className="space-y-3">{(data?.audio?.[tab] ?? []).map((name) => audioCard(tab, name))}</section>
          </>
        )}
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

// ---------------------------------------------------------------------------
// Pegelanzeige wie im OBS-Mixer: grün bis −20 dB, gelb bis −9 dB, dann rot.
// Die Werte kommen ~2×/s (Spitzenwert je Abgleich) – hier wird per
// requestAnimationFrame flüssig nachgezogen (steigt sofort, fällt langsam).
// Stumm → grau, Pegel bleibt sichtbar. Stereo → zwei dünne Balken (L/R).
// ---------------------------------------------------------------------------
const MIN_DB = -60;
const pct = (db: number) => Math.max(0, Math.min(1, (db - MIN_DB) / -MIN_DB)) * 100;
const SCALE = [-60, -45, -30, -20, -9, 0];
const ZONES = `linear-gradient(90deg, #22C55E 0 ${pct(-20)}%, #F5B014 ${pct(-20)}% ${pct(-9)}%, #EF4444 ${pct(-9)}% 100%)`;
const FALL_DB_PER_S = 20; // wie OBS (schnell)
const HOLD_MS = 1500;

function LevelMeter({ levels, muted }: { levels: [number, number][] | null; muted: boolean }) {
  const channels = Math.max(1, Math.min(2, levels?.length ?? 1));
  const target = useRef<[number, number][]>([]);
  target.current = levels ?? [];
  const peakRefs = useRef<(HTMLDivElement | null)[]>([]);
  const magRefs = useRef<(HTMLDivElement | null)[]>([]);
  const holdRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const shown = [0, 1].map(() => ({ mag: -100, peak: -100, hold: -100, holdAt: 0 }));
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      for (let i = 0; i < 2; i++) {
        const t = target.current[i] ?? [-100, -100];
        const c = shown[i];
        // steigt sofort, fällt gleichmäßig
        c.mag = t[0] >= c.mag ? t[0] : Math.max(t[0], c.mag - FALL_DB_PER_S * dt);
        c.peak = t[1] >= c.peak ? t[1] : Math.max(t[1], c.peak - FALL_DB_PER_S * dt);
        if (c.peak >= c.hold || now - c.holdAt > HOLD_MS) {
          if (c.peak >= c.hold) c.holdAt = now;
          c.hold = c.peak >= c.hold ? c.peak : Math.max(c.peak, c.hold - FALL_DB_PER_S * 2 * dt);
        }
        const p = peakRefs.current[i];
        const m = magRefs.current[i];
        const h = holdRefs.current[i];
        if (p) p.style.clipPath = `inset(0 ${100 - pct(c.peak)}% 0 0)`;
        if (m) m.style.width = `${pct(c.mag)}%`;
        if (h) {
          h.style.left = `${pct(c.hold)}%`;
          h.style.opacity = c.hold > MIN_DB ? '1' : '0';
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="mt-3">
      <div className="flex flex-col gap-[3px]">
        {Array.from({ length: channels }, (_, i) => (
          <div key={i} className={`relative w-full overflow-hidden rounded-[3px] bg-white/[.07] ${channels === 2 ? 'h-[7px]' : 'h-[12px]'}`}>
            {/* Spitzenwert: farbiger Balken */}
            <div
              ref={(el) => {
                peakRefs.current[i] = el;
              }}
              className="absolute inset-0"
              style={{ background: ZONES, clipPath: 'inset(0 100% 0 0)', filter: muted ? 'grayscale(1) brightness(.75)' : undefined }}
            />
            {/* Magnitude: dunklere Füllung darüber */}
            <div
              ref={(el) => {
                magRefs.current[i] = el;
              }}
              className="absolute inset-y-0 left-0 bg-black/30"
              style={{ width: '0%' }}
            />
            {/* Peak-Hold: dünner Strich */}
            <div
              ref={(el) => {
                holdRefs.current[i] = el;
              }}
              className="absolute inset-y-0 w-[2px] -ml-[1px] bg-white"
              style={{ left: '0%', opacity: 0 }}
            />
          </div>
        ))}
      </div>
      <div className="relative h-4 mt-1 text-[10px] font-bold tabular-nums text-white/40">
        {SCALE.map((db) => (
          <span
            key={db}
            className="absolute top-0"
            style={{ left: `${pct(db)}%`, transform: db === MIN_DB ? 'none' : db === 0 ? 'translateX(-100%)' : 'translateX(-50%)' }}
          >
            {db === 0 ? '0' : `−${Math.abs(db)}`}
          </span>
        ))}
      </div>
    </div>
  );
}
