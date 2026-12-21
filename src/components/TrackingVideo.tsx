import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Maximize2, Minimize2, Pause, Play } from 'lucide-react';
import { connectBunnyPlayer, type BunnyPlayer } from '../lib/bunnyPlayer';

// Spiel-Video direkt im Tracking (Statistics Center), damit beim Tracken kein
// externer Player nötig ist. Quelle: /api/videos – solange die Videos nicht
// öffentlich sind, liefert der Server sie nur an Super-Admins aus; alle anderen
// bekommen nichts und sehen hier nichts (Tracking bleibt wie bisher).
// Bevorzugt die Roh-Aufnahme (rawVideoId, ohne Einblendungen), sonst die
// Stream-Fassung. Bleibt beim Scrollen oben stehen (unter der Kopfzeile),
// ist einklappbar und hat zwei Größen.
// Tastatur (solange ausgeklappt, nicht beim Tippen): Leertaste Play/Pause,
// ←/→ 5 s, J/L 10 s. Die Leertaste wird dabei immer abgefangen, damit sie nicht
// versehentlich den zuletzt angeklickten Tracking-Knopf noch einmal auslöst.

type Video = {
  libraryId: string;
  videoId: string;
  quality?: string | null;
  rawVideoId?: string | null;
  rawQuality?: string | null;
  goals?: { t: number; label: string }[];
};

type Source = 'raw' | 'stream';

const SPEEDS = [0.5, 1, 1.5, 2] as const;
const PREF_KEY = 'hl-trackvid';

function loadPref(): { collapsed: boolean; big: boolean } {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    const p = raw ? (JSON.parse(raw) as { collapsed?: unknown; big?: unknown }) : {};
    return { collapsed: p.collapsed === true, big: p.big === true };
  } catch {
    return { collapsed: false, big: false };
  }
}

function savePref(p: { collapsed: boolean; big: boolean }) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    /* egal – gilt dann nur bis zum Neuladen */
  }
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  return !!t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}

// „1:0 Phalanx United“ → „1:0“ (kurz fürs Handy).
function splitScore(label: string): string {
  const m = /(\d{1,2}:\d{1,2})/.exec(label);
  return m ? m[1] : label.replace(/^⚽\s*/, '').slice(0, 6);
}

function fmt(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function TrackingVideo({ matchId }: { matchId: string }) {
  const [video, setVideo] = useState<Video | null>(null);
  const [source, setSource] = useState<Source>('raw');
  const [pref, setPref] = useState(loadPref);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(true);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const playerRef = useRef<BunnyPlayer | null>(null);
  // Beim Wechsel Roh ↔ Stream an derselben Stelle weitermachen.
  const resumeRef = useRef<{ t: number; play: boolean } | null>(null);
  const speedRef = useRef(1);
  speedRef.current = speed;

  useEffect(() => {
    let alive = true;
    setVideo(null);
    fetch(`/api/videos?matchId=${encodeURIComponent(matchId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { video?: Video | null } | null) => {
        if (!alive) return;
        const v = d?.video ?? null;
        setVideo(v);
        setSource(v?.rawVideoId ? 'raw' : 'stream');
        setPaused(true);
      })
      .catch(() => {
        /* kein Video – Tracking bleibt wie bisher */
      });
    return () => {
      alive = false;
    };
  }, [matchId]);

  const updatePref = (next: Partial<{ collapsed: boolean; big: boolean }>) => {
    setPref((p) => {
      const merged = { ...p, ...next };
      savePref(merged);
      return merged;
    });
  };

  const currentId = video ? (source === 'raw' && video.rawVideoId ? video.rawVideoId : video.videoId) : '';

  // Player verbinden, sobald der iframe für die gewählte Quelle steht.
  useEffect(() => {
    const iframe = frameRef.current;
    if (!iframe || !currentId || pref.collapsed) return;
    const player = connectBunnyPlayer(iframe);
    playerRef.current = player;
    let alive = true;
    let tries = 0;
    let timer: number | undefined;
    // Warten, bis der Player antwortet; dann Tempo setzen und ggf. weiterspielen.
    const init = async () => {
      const d = await player.get<number>('getDuration', 400);
      if (!alive) return;
      if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
        if (speedRef.current !== 1) player.call('setPlaybackRate', speedRef.current);
        const r = resumeRef.current;
        resumeRef.current = null;
        if (r) {
          player.call('setCurrentTime', Math.min(r.t, Math.max(0, d - 0.5)));
          if (r.play) {
            player.call('play');
            setPaused(false);
          }
        }
        return;
      }
      if (++tries < 40) timer = window.setTimeout(() => void init(), 300);
    };
    void init();
    // Klick ins Video gibt den Fokus an den iframe ab – zurückholen, damit die Tasten hier ankommen.
    const onWindowBlur = () => {
      window.setTimeout(() => {
        if (document.activeElement === iframe) {
          iframe.blur();
          window.focus();
        }
      }, 0);
    };
    window.addEventListener('blur', onWindowBlur);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.removeEventListener('blur', onWindowBlur);
      player.dispose();
      if (playerRef.current === player) playerRef.current = null;
    };
  }, [currentId, pref.collapsed]);

  const togglePlay = useCallback(async () => {
    const player = playerRef.current;
    if (!player) return;
    const p = await player.get<boolean>('getPaused', 400);
    const isPaused = typeof p === 'boolean' ? p : paused;
    player.call(isPaused ? 'play' : 'pause');
    setPaused(!isPaused);
  }, [paused]);

  const lastSeek = useRef<{ to: number; at: number } | null>(null);
  const seek = useCallback(async (delta: number) => {
    const player = playerRef.current;
    if (!player) return;
    let base: number | undefined;
    const now = Date.now();
    if (lastSeek.current && now - lastSeek.current.at < 1200) base = lastSeek.current.to;
    else {
      const t = await player.get<number>('getCurrentTime');
      if (typeof t !== 'number' || !Number.isFinite(t)) return;
      base = t;
    }
    const to = Math.max(0, base + delta);
    lastSeek.current = { to, at: Date.now() };
    player.call('setCurrentTime', to);
  }, []);

  const jump = (t: number) => {
    const player = playerRef.current;
    if (!player) return;
    lastSeek.current = { to: t, at: Date.now() };
    player.call('setCurrentTime', t);
    player.call('play');
    setPaused(false);
  };

  const changeSpeed = (s: number) => {
    setSpeed(s);
    playerRef.current?.call('setPlaybackRate', s);
  };

  const switchSource = async (next: Source) => {
    if (next === source) return;
    const player = playerRef.current;
    if (player) {
      const [t, p] = await Promise.all([player.get<number>('getCurrentTime', 400), player.get<boolean>('getPaused', 400)]);
      resumeRef.current = typeof t === 'number' && Number.isFinite(t) ? { t, play: p === false } : null;
    }
    setSource(next);
  };

  // Tastatur fürs Tracking.
  useEffect(() => {
    if (!video || pref.collapsed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (isTypingTarget(e.target)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      switch (e.key) {
        case ' ':
        case 'Spacebar':
          e.preventDefault();
          if (!e.repeat) void togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          void seek(-5);
          break;
        case 'ArrowRight':
          e.preventDefault();
          void seek(5);
          break;
        case 'j':
        case 'J':
          void seek(-10);
          break;
        case 'l':
        case 'L':
          void seek(10);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [video, pref.collapsed, togglePlay, seek]);

  if (!video) return null;

  const hasRaw = !!video.rawVideoId;
  const quality = source === 'raw' && hasRaw ? video.rawQuality : video.quality;
  const goals = video.goals ?? [];
  const src = `https://iframe.mediadelivery.net/embed/${encodeURIComponent(video.libraryId)}/${encodeURIComponent(currentId)}?autoplay=false&preload=true&responsive=true`;

  const btn =
    'h-8 min-w-8 px-2 inline-flex items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/5 text-[11px] font-bold tabular-nums text-hl-mute hover:text-hl-text hover:bg-white/10 transition active:scale-95 cursor-pointer shrink-0';
  const on = 'border-brand-accent/50 bg-brand-accent/15 text-brand-accent-light';

  return (
    <div
      className="hl-app-bar sticky z-20 -mx-4 -mt-5 px-4 pt-2 pb-2 mb-4 backdrop-blur-xl border-b border-white/10"
      style={{ top: 'calc(env(safe-area-inset-top) + 3.6rem + 1px)' }}
    >
      {pref.collapsed ? (
        <button onClick={() => updatePref({ collapsed: false })} className={`${btn} w-full sm:w-auto`}>
          <ChevronDown className="w-3.5 h-3.5" /> Video
        </button>
      ) : (
        <div className="flex flex-col lg:flex-row lg:items-start gap-2 lg:gap-4">
          <div
            className="relative aspect-video bg-black rounded-xl overflow-hidden w-full shrink-0 mx-auto lg:mx-0"
            style={{ maxWidth: `calc(${pref.big ? '55vh' : '35vh'} * 16 / 9)` }}
          >
            <iframe
              key={currentId}
              ref={frameRef}
              src={src}
              title="Spiel-Video"
              loading="eager"
              allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              className="absolute inset-0 w-full h-full border-0"
            />
          </div>
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <button onClick={() => void togglePlay()} className={`${btn} px-3`} aria-label={paused ? 'Abspielen' : 'Pause'}>
                {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              </button>
              <button onClick={() => void seek(-10)} className={btn}>−10</button>
              <button onClick={() => void seek(-5)} className={btn}>−5</button>
              <button onClick={() => void seek(5)} className={btn}>+5</button>
              <button onClick={() => void seek(10)} className={btn}>+10</button>
              <span className="hidden sm:block w-px h-5 bg-white/10 mx-0.5" />
              <span className="hidden sm:contents">
                {SPEEDS.map((s) => (
                  <button key={s} onClick={() => changeSpeed(s)} className={`${btn} ${speed === s ? on : ''}`}>
                    {String(s).replace('.', ',')}×
                  </button>
                ))}
              </span>
              {/* Handy: ein Knopf, der das Tempo durchschaltet (spart Platz). */}
              <span className="contents sm:hidden">
                <button
                  onClick={() => changeSpeed(SPEEDS[(SPEEDS.indexOf(speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length])}
                  className={`${btn} ${speed !== 1 ? on : ''}`}
                  aria-label="Tempo ändern"
                >
                  {String(speed).replace('.', ',')}×
                </button>
                <button onClick={() => updatePref({ collapsed: true })} className={`${btn} ml-auto`} aria-label="Video einklappen">
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {hasRaw && (
                <>
                  <button onClick={() => void switchSource('raw')} className={`${btn} ${source === 'raw' ? on : ''}`}>Roh</button>
                  <button onClick={() => void switchSource('stream')} className={`${btn} ${source === 'stream' ? on : ''}`}>Stream</button>
                </>
              )}
              {quality && <span className="text-[11px] font-bold text-hl-dim">{quality}</span>}
              <span className="contents sm:hidden">
                {goals.map((g, i) => (
                  <button key={`${g.t}-${i}`} onClick={() => jump(g.t)} className={btn} title={g.label}>
                    {splitScore(g.label)}
                  </button>
                ))}
              </span>
              <span className="hidden sm:contents">
                <button
                  onClick={() => updatePref({ big: !pref.big })}
                  className={`${btn} ml-auto`}
                  aria-label={pref.big ? 'Video kleiner' : 'Video größer'}
                >
                  {pref.big ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                </button>
                <button onClick={() => updatePref({ collapsed: true })} className={btn} aria-label="Video einklappen">
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
              </span>
            </div>
            {goals.length > 0 && (
              <div className="hidden sm:flex flex-wrap items-center gap-1.5">
                {goals.map((g, i) => (
                  <button key={`${g.t}-${i}`} onClick={() => jump(g.t)} className={btn} title={g.label}>
                    <span className="text-hl-dim">{fmt(g.t)}</span>
                    <span className="truncate max-w-[9rem]">{g.label.replace(/^⚽\s*/, '')}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
