import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronsLeft, ChevronsRight, Download, Play, Volume1, Volume2, VolumeX } from 'lucide-react';
import VideoIntro, { INTRO_MS } from './VideoIntro';
import type { Team } from '../types';
import type { IntroDuel } from '../lib/introDuel';
import MatchDownloadSheet, { type MatchClip } from './MatchDownloadSheet';
import { connectBunnyPlayer, type BunnyPlayer } from '../lib/bunnyPlayer';

// Ganzes Spiel als Video (Bunny Stream) im Spielbericht – unter Ergebnis und
// Torschützen, über der Team-Statistik. Die Zuordnung Spiel → Video kommt aus
// /api/videos. Solange die Videos nicht öffentlich sind, liefert der Server sie
// nur an Super-Admins aus – alle anderen bekommen nichts und sehen hier nichts.
// Download: Originaldatei direkt vom Bunny-CDN (Teams schneiden daraus Highlights).
// Gibt es Tor-/Aktions-Clips, öffnet der Knopf eine Auswahl (MatchDownloadSheet):
// ganzes Spiel (vorausgewählt), alle Tore oder einzelne Clips.
// Abspielen: erst Vorschau mit Play-Knopf, dann die Intro (VideoIntro, nicht
// überspringbar). Der Bunny-Player lädt schon unter der Intro, und sie blendet erst
// aus, wenn das Spiel wirklich läuft – nie ein Standbild dazwischen (Maik, 26.12.2026:
// „nur Animation und dann direkt Spiel“).
// Die Intro lässt sich zentral abschalten (/api/videos → intro: false, Super-Admin);
// dann startet das Spiel direkt nach dem Tipp auf Play. Zum Ausprobieren trotzdem:
// ?intro=1 an die Adresse des Spielberichts hängen.
// Tastatur (Desktop), solange das Spiel läuft und der Player sichtbar ist:
// Leertaste Play/Pause, ←/→ 5 s zurück/vor, ↑/↓ Lautstärke ±10 %.
// Lautstärke und Sprung werden kurz eingeblendet (wie bei YouTube): Lautstärke
// oben mittig in Prozent, Sprung links/rechts mittig (schnelles Mehrfachdrücken summiert).
// Hat der Player selbst den Fokus (ins Video geklickt), greifen Bunnys eigene
// Tasten (Leertaste/K, ←/→ 10 s, ↑/↓) – unsere Seite bekommt die Tasten dann nicht.
// Tor-Leiste unter dem Video: ein Knopf je Tor-Markierung (/api/videos → goals).
// Ein Tipp springt immer exakt auf die Markierung („magnetisch“) – anders als
// Bunnys eigene Zeitleiste, die an die Mausposition springt. Läuft das Spiel noch
// nicht, startet es (ggf. nach der Intro) und springt dann auf die Markierung.
// Die Tor-Leiste bricht um (mehrzeilig), damit niemand seitlich wischen muss.
// Tempo: 0,5× bis 2× unter dem Video; die Wahl gilt auch, wenn das Spiel erst danach startet.

const SEEK_S = 5;
const SPEEDS = [0.5, 1, 1.5, 2] as const;
const VOLUME_STEP = 10;
const HUD_SHOW_MS = 700;
// Kurz vor Ende der Intro anspielen, damit beim Ausblenden schon das Spiel läuft.
const INTRO_START_MS = INTRO_MS - 900;
// So lange wartet die Intro höchstens auf das Spiel (langsames Netz).
const INTRO_WAIT_MS = 2000;
// Lässt der Browser den Start mit Ton nicht zu, hier aufgeben und den Player zeigen:
// dann genügt ein Tipp auf seinen Play-Knopf.
const INTRO_BLOCKED_MS = 700;

// Safari und alle Browser auf iPhone/iPad starten ein Video mit Ton nur, wenn der Tipp
// direkt im Player landet – ein Tipp auf unseren Play-Knopf zählt dort nicht, weil der
// Player in einem eigenen iframe steckt (Maik, 26.12.2026: Spiel startete auf dem iPhone
// nach der Intro nicht). Deshalb liegt der Player dort schon unter der Vorschau, die
// Tipps durchlässt: Der Tipp trifft Bunnys Play-Knopf, wir halten sofort an, zeigen die
// Intro und dürfen das Spiel danach selbst starten. ?intro=tipp erzwingt das zum Testen.
const introParam = () => new URLSearchParams(window.location.search).get('intro');
const TAP_IN_PLAYER = (() => {
  const ua = navigator.userAgent;
  const ios = /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const safari = /Safari\//.test(ua) && !/Chrom|CriOS|FxiOS|Edg|Android/.test(ua);
  return ios || safari || introParam() === 'tipp';
})();
// Bunnys Play-Knopf ist 60 px groß und sitzt in der Mitte. Unter der Vorschau vergrößert,
// damit auch ein Tipp daneben trifft.
const TAP_SCALE = 5;

type Hud = { kind: 'volume'; value: number } | { kind: 'seek'; dir: -1 | 1; total: number };

// Bei mehreren Videos auf einer Seite steuert die Tastatur nur das zuletzt gestartete.
let activeVideo: object | null = null;

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  return !!t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}

type Video = {
  libraryId: string;
  videoId: string;
  cdnHost?: string;
  quality?: string | null;
  clips?: MatchClip[];
  goalsVideoId?: string | null;
  goals?: GoalMark[];
  rawVideoId?: string | null;
  rawQuality?: string | null;
};

type GoalMark = { t: number; label: string };

// „1:0 Ninetys F.C.“ → Spielstand + Team (beides optional).
function splitGoalLabel(label: string): { score: string; team: string } {
  const m = /^(\d{1,2}:\d{1,2})\s*(.*)$/.exec(label.replace(/^⚽\s*/, ''));
  return m ? { score: m[1], team: m[2] } : { score: '', team: label.replace(/^⚽\s*/, '') };
}

// Springt exakt auf t und prüft kurz nach; weicht der Player ab, einmal nachsetzen.
async function seekExact(player: BunnyPlayer, t: number): Promise<void> {
  player.call('setCurrentTime', t);
  player.call('play');
  await new Promise((r) => window.setTimeout(r, 450));
  const cur = await player.get<number>('getCurrentTime', 500);
  if (typeof cur === 'number' && Number.isFinite(cur) && Math.abs(cur - t) > 1.5) {
    player.call('setCurrentTime', t);
  }
}

export default function MatchVideo({
  matchId,
  home,
  away,
  duel = null,
  className = '',
}: {
  matchId: string;
  home?: Team; // Logos und letztes Duell für die Intro
  away?: Team;
  duel?: IntroDuel | null;
  className?: string;
}) {
  const [video, setVideo] = useState<Video | null>(null);
  const [isPublic, setIsPublic] = useState(true);
  const [introOn, setIntroOn] = useState(true);
  const [phase, setPhase] = useState<'vorschau' | 'intro' | 'spiel'>('vorschau');
  // Spiel läuft unter der Intro → Intro darf ausblenden.
  const [introLeaves, setIntroLeaves] = useState(false);
  // Mit Intro darf der Player nicht von allein loslegen, solange sie noch läuft.
  const [viaIntro, setViaIntro] = useState(false);
  // Player unter der Vorschau ist bereit für den Tipp (nur TAP_IN_PLAYER).
  const [tapReady, setTapReady] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const pickOpenRef = useRef(pickOpen);
  const [hud, setHud] = useState<Hud | null>(null);
  const [hudVisible, setHudVisible] = useState(false);
  const hudTimer = useRef<number | undefined>(undefined);
  const playerRef = useRef<BunnyPlayer | null>(null);
  // Tor-Sprung, der erst ausgeführt wird, sobald der Player läuft.
  const pendingSeekRef = useRef<number | null>(null);
  const [activeGoal, setActiveGoal] = useState<number | null>(null);
  const [speed, setSpeed] = useState<number>(1);
  const speedRef = useRef(1);
  speedRef.current = speed;

  useEffect(() => {
    pickOpenRef.current = pickOpen;
  }, [pickOpen]);

  // Kurze Einblendung bei Tastenbedienung; neuer Tastendruck verlängert sie.
  const showHud = useCallback((next: Hud) => {
    setHud(next);
    setHudVisible(true);
    window.clearTimeout(hudTimer.current);
    hudTimer.current = window.setTimeout(() => setHudVisible(false), HUD_SHOW_MS);
  }, []);

  useEffect(() => {
    if (phase === 'spiel') return;
    window.clearTimeout(hudTimer.current);
    setHudVisible(false);
    setHud(null);
  }, [phase]);

  useEffect(() => () => window.clearTimeout(hudTimer.current), []);

  // iPhone/Safari: Player schon unter der Vorschau laden und auf den Tipp warten, der
  // direkt bei ihm landet (siehe TAP_IN_PLAYER). Erst wenn er geladen ist, lässt die
  // Vorschau Tipps durch; bis dahin startet sie wie überall sonst.
  const tap = introOn && TAP_IN_PLAYER;
  useEffect(() => {
    const iframe = frameRef.current;
    if (!tap || phase !== 'vorschau' || !video || !iframe) return;
    const player = connectBunnyPlayer(iframe);
    const timers: number[] = [];
    player.onStatus((event) => {
      if (event !== 'play') return;
      setIntroLeaves(false);
      setPhase('intro');
    });
    // Ob der Player schon zuhört, verrät er nicht – deshalb mehrmals anmelden, zusätzlich
    // sobald der Fokus ins iframe wandert (Tipp). Doppelte Meldungen stören nicht.
    const activate = () => player.command('activate');
    const onLoad = () => {
      for (const ms of [200, 800, 2000, 5000]) timers.push(window.setTimeout(activate, ms));
      timers.push(window.setTimeout(() => setTapReady(true), 900));
    };
    iframe.addEventListener('load', onLoad);
    window.addEventListener('blur', activate);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      iframe.removeEventListener('load', onLoad);
      window.removeEventListener('blur', activate);
      player.dispose();
      setTapReady(false);
    };
  }, [tap, phase, video]);

  // Während der Intro: Player im Hintergrund laden, ggf. schon ans gewählte Tor springen,
  // kurz vor Schluss anspielen und die Intro ausblenden, sobald das Bild wirklich läuft.
  useEffect(() => {
    const iframe = frameRef.current;
    if (phase !== 'intro' || !iframe) return;
    const player = connectBunnyPlayer(iframe);
    const begin = performance.now();
    let alive = true;
    let timer: number | undefined;
    let firstPlay = 0;
    let lastPlay = 0;
    let lastTime: number | null = null;
    // Stand des Players, aus beiden Kanälen. `loading`: Es kommen Daten an.
    let paused: boolean | undefined;
    let time: number | undefined;
    let loading = false;
    const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    const play = () => {
      player.command('play');
      player.call('play');
    };
    const pause = () => {
      player.command('pause');
      player.call('pause');
    };
    player.onStatus((event, status) => {
      if (event === 'progress' || event === 'timeupdate') loading = true;
      if (typeof status.paused === 'boolean') paused = status.paused;
      if (isNum(status.currentTime)) time = status.currentTime;
    });
    player.command('activate');

    const step = async () => {
      const [duration, p, t] = await Promise.all([
        player.get<number>('getDuration', 150),
        player.get<boolean>('getPaused', 150),
        player.get<number>('getCurrentTime', 150),
      ]);
      if (!alive) return;
      if (typeof p === 'boolean') {
        paused = p;
        loading = true;
      }
      if (isNum(t)) time = t;
      const now = performance.now();
      const ms = now - begin;
      let leave = ms > INTRO_MS + INTRO_WAIT_MS;
      if (isNum(duration) && duration > 0 && pendingSeekRef.current !== null) {
        player.call('setCurrentTime', Math.min(pendingSeekRef.current, Math.max(0, duration - 0.5)));
        pendingSeekRef.current = null;
        lastTime = null;
      } else {
        if (ms < INTRO_START_MS) {
          // Nach dem Tipp im Player (TAP_IN_PLAYER) läuft er schon: kurz laden lassen,
          // dann anhalten, bis die Intro durch ist.
          if (paused !== true && (loading || (TAP_IN_PLAYER && ms > 1000))) pause();
        } else if (paused === false && isNum(time) && lastTime !== null && time > lastTime) {
          leave = true;
        } else if (paused !== false && now - lastPlay > 500) {
          lastPlay = now;
          firstPlay ||= now;
          play();
        }
        if (firstPlay && (paused === true || (TAP_IN_PLAYER && paused === undefined)) && now - firstPlay > INTRO_BLOCKED_MS) {
          leave = true;
        }
        lastTime = isNum(time) ? time : null;
      }
      if (leave) setIntroLeaves(true);
      else timer = window.setTimeout(() => void step(), 100);
    };
    void step();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      player.dispose();
    };
  }, [phase]);

  // Tastatursteuerung für den laufenden Bunny-Player.
  useEffect(() => {
    if (phase !== 'spiel') return;
    const box = boxRef.current;
    const iframe = frameRef.current;
    if (!box || !iframe) return;

    const player = connectBunnyPlayer(iframe);
    playerRef.current = player;
    const me = {};
    activeVideo = me;

    // Steht ein Tor-Sprung an (Tipp vor dem Start), warten bis der Player antwortet.
    let pendingTimer: number | undefined;
    let pendingTries = 0;
    const runPending = async () => {
      const t = pendingSeekRef.current;
      if (t === null) return;
      const d = await player.get<number>('getDuration', 400);
      if (pendingSeekRef.current !== t) return;
      if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
        pendingSeekRef.current = null;
        await seekExact(player, Math.min(t, Math.max(0, d - 0.5)));
        return;
      }
      if (++pendingTries < 300) pendingTimer = window.setTimeout(() => void runPending(), 300);
    };
    void runPending();

    // Gewähltes Tempo setzen, sobald der Player antwortet.
    let speedTimer: number | undefined;
    let speedTries = 0;
    const applySpeed = async () => {
      const d = await player.get<number>('getDuration', 400);
      if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
        if (speedRef.current !== 1) player.call('setPlaybackRate', speedRef.current);
        // Kam das Spiel während der Intro nicht rechtzeitig (langsames Netz), jetzt starten.
        if (viaIntro && (await player.get<boolean>('getPaused', 400)) === true) player.call('play');
        return;
      }
      if (++speedTries < 40) speedTimer = window.setTimeout(() => void applySpeed(), 300);
    };
    void applySpeed();

    let visible = true;
    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
          }, { threshold: 0.25 });
    io?.observe(box);

    // Schnelles Mehrfach-Drücken: vom letzten Ziel weiterrechnen statt neu abzufragen.
    let lastSeek: { to: number; at: number } | null = null;
    // Summe für die Einblendung (gleiche Richtung, innerhalb des Mehrfach-Fensters).
    let seekShown: { dir: -1 | 1; total: number; at: number } | null = null;
    let lastVolume: { to: number; at: number } | null = null;
    let pausedGuess = false;

    const togglePlay = async () => {
      const paused = await player.get<boolean>('getPaused', 400);
      const isPaused = typeof paused === 'boolean' ? paused : pausedGuess;
      player.call(isPaused ? 'play' : 'pause');
      pausedGuess = !isPaused;
    };

    const seek = async (delta: number) => {
      const now = Date.now();
      let base: number | undefined;
      let duration: number | undefined;
      if (lastSeek && now - lastSeek.at < 1200) {
        base = lastSeek.to;
      } else {
        const [t, d] = await Promise.all([player.get<number>('getCurrentTime'), player.get<number>('getDuration')]);
        if (typeof t !== 'number' || !Number.isFinite(t)) return;
        base = t;
        duration = typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : undefined;
      }
      let to = Math.max(0, base + delta);
      if (duration !== undefined) to = Math.min(to, Math.max(0, duration - 0.5));
      lastSeek = { to, at: Date.now() };
      player.call('setCurrentTime', to);

      const moved = Math.abs(to - base);
      if (moved < 0.5) return;
      const dir: -1 | 1 = delta < 0 ? -1 : 1;
      const total =
        seekShown && seekShown.dir === dir && Date.now() - seekShown.at < 1200 ? seekShown.total + moved : moved;
      seekShown = { dir, total, at: Date.now() };
      showHud({ kind: 'seek', dir, total: Math.round(total) });
    };

    const changeVolume = async (delta: number) => {
      const now = Date.now();
      let base: number | undefined;
      if (lastVolume && now - lastVolume.at < 1200) {
        base = lastVolume.to;
      } else {
        const v = await player.get<number>('getVolume');
        if (typeof v !== 'number' || !Number.isFinite(v)) return;
        base = v;
      }
      const to = Math.max(0, Math.min(100, Math.round((base + delta) / VOLUME_STEP) * VOLUME_STEP));
      lastVolume = { to, at: Date.now() };
      player.call('setVolume', to);
      showHud({ kind: 'volume', value: to });
      if (delta > 0 && to > 0) {
        const muted = await player.get<boolean>('getMuted', 400);
        if (muted === true) player.call('unmute');
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (activeVideo !== me || !visible || document.visibilityState !== 'visible') return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (pickOpenRef.current || document.querySelector('[aria-modal="true"]')) return;
      if (isTypingTarget(e.target)) return;
      const t = e.target instanceof HTMLElement ? e.target : null;

      switch (e.key) {
        case ' ':
        case 'Spacebar':
          // Fokussierte Knöpfe/Links behalten ihre normale Leertasten-Funktion.
          if (t?.closest('button, a, [role="button"], summary')) return;
          e.preventDefault();
          if (!e.repeat) void togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          void seek(-SEEK_S);
          break;
        case 'ArrowRight':
          e.preventDefault();
          void seek(SEEK_S);
          break;
        case 'ArrowUp':
          e.preventDefault();
          void changeVolume(VOLUME_STEP);
          break;
        case 'ArrowDown':
          e.preventDefault();
          void changeVolume(-VOLUME_STEP);
          break;
      }
    };
    window.addEventListener('keydown', onKey);

    // Ein Klick ins Video (Play, Zeitleiste …) gibt den Tastatur-Fokus an den Bunny-iframe ab.
    // Dort kommen Leertaste und Pfeile nicht mehr bei uns an, und Bunnys eigene Tasten reagieren
    // nicht (getestet 19.12.2026). Deshalb den Fokus gleich zurückholen – die Maus-Bedienung im
    // Player läuft trotzdem weiter.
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
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onWindowBlur);
      window.clearTimeout(pendingTimer);
      window.clearTimeout(speedTimer);
      io?.disconnect();
      player.dispose();
      if (playerRef.current === player) playerRef.current = null;
      if (activeVideo === me) activeVideo = null;
    };
  }, [phase, video?.videoId, showHud]);

  useEffect(() => {
    let alive = true;
    setVideo(null);
    setPhase('vorschau');
    setActiveGoal(null);
    pendingSeekRef.current = null;
    fetch(`/api/videos?matchId=${encodeURIComponent(matchId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { video?: Video | null; public?: boolean; intro?: boolean } | null) => {
        if (!alive) return;
        setVideo(d?.video ?? null);
        setIsPublic(d?.public === true);
        setIntroOn(d?.intro !== false || introParam() !== null);
      })
      .catch(() => {
        /* kein Video – Seite bleibt wie bisher */
      });
    return () => {
      alive = false;
    };
  }, [matchId]);

  if (!video) return null;

  const lib = encodeURIComponent(video.libraryId);
  const vid = encodeURIComponent(video.videoId);
  const src = `https://iframe.mediadelivery.net/embed/${lib}/${vid}?autoplay=${!viaIntro && !tap}&preload=${!tap}&responsive=true`;
  const poster = video.cdnHost ? `https://${video.cdnHost}/${vid}/thumbnail.jpg` : '';
  const downloadUrl = video.cdnHost ? `https://${video.cdnHost}/${vid}/original` : '';
  const clips = video.clips ?? [];
  const hasChoice = clips.length > 0 || !!video.goalsVideoId || !!video.rawVideoId;
  const goals = video.goals ?? [];

  const start = () => {
    setIntroLeaves(false);
    setViaIntro(introOn);
    setPhase(introOn ? 'intro' : 'spiel');
  };
  const jumpTo = (t: number, i: number) => {
    setActiveGoal(i);
    const player = playerRef.current;
    if (phase === 'spiel' && player) {
      pendingSeekRef.current = null;
      void seekExact(player, t);
      return;
    }
    pendingSeekRef.current = t;
    if (phase === 'vorschau') start();
  };
  const changeSpeed = (s: number) => {
    setSpeed(s);
    playerRef.current?.call('setPlaybackRate', s);
  };
  const downloadClass =
    'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/[.06] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-white/[.12] active:scale-[0.97]';

  return (
    <div className={className}>
      {!isPublic && (
        <div className="mb-2 text-[11px] font-bold text-[#E9C46A]">👑 Vorschau · nur Super-Admins sehen das Video</div>
      )}
      <div ref={boxRef} className="relative w-full aspect-video overflow-hidden rounded-[18px] bg-black">
        {(phase !== 'vorschau' || tap) && (
          <iframe
            ref={frameRef}
            src={src}
            title="Spiel-Video"
            className="absolute inset-0 h-full w-full border-0"
            style={phase === 'vorschau' ? { transform: `scale(${TAP_SCALE})` } : undefined}
            allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        )}
        {phase === 'vorschau' && (
          <button
            type="button"
            onClick={start}
            aria-label="Spiel abspielen"
            className={`group absolute inset-0 flex items-center justify-center bg-brand-dark cursor-pointer ${tapReady ? 'pointer-events-none' : ''}`}
          >
            {poster && (
              <img
                src={poster}
                alt=""
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover opacity-60"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            )}
            <span className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-brand-accent-light text-brand-dark shadow-[0_8px_30px_rgba(34,223,201,0.35)] transition-transform duration-200 [transition-timing-function:var(--ease-out)] group-hover:scale-105 group-active:scale-[0.95]">
              <Play className="ml-1 h-7 w-7 fill-current" />
            </span>
          </button>
        )}
        {phase === 'intro' && (
          <VideoIntro home={home} away={away} duel={duel} leave={introLeaves} onDone={() => setPhase('spiel')} />
        )}
        {phase === 'spiel' && hud && (
          <div
            role="status"
            aria-live="polite"
            className={`pointer-events-none absolute inset-0 transition-opacity duration-200 [transition-timing-function:var(--ease-out)] motion-reduce:transition-none ${
              hudVisible ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {hud.kind === 'volume' ? (
              <div className="absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 text-[13px] font-bold tabular-nums text-white sm:top-4 sm:text-sm">
                {hud.value === 0 ? (
                  <VolumeX className="h-4 w-4 shrink-0" aria-hidden />
                ) : hud.value < 50 ? (
                  <Volume1 className="h-4 w-4 shrink-0" aria-hidden />
                ) : (
                  <Volume2 className="h-4 w-4 shrink-0" aria-hidden />
                )}
                <span>
                  <span className="sr-only">Lautstärke </span>
                  {hud.value} %
                </span>
              </div>
            ) : (
              <div
                className={`absolute top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 text-[13px] font-bold tabular-nums text-white sm:text-sm ${
                  hud.dir < 0 ? 'left-[8%]' : 'right-[8%]'
                }`}
              >
                {hud.dir < 0 && <ChevronsLeft className="h-4 w-4 shrink-0" aria-hidden />}
                <span>
                  {hud.dir < 0 ? '−' : '+'}
                  {hud.total} s
                </span>
                {hud.dir > 0 && <ChevronsRight className="h-4 w-4 shrink-0" aria-hidden />}
              </div>
            )}
          </div>
        )}
      </div>
      {goals.length > 0 && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
          {goals.map((g, i) => {
            const { score, team } = splitGoalLabel(g.label);
            const active = activeGoal === i;
            return (
              <button
                key={`${g.t}-${i}`}
                type="button"
                onClick={() => jumpTo(g.t, i)}
                aria-label={`Zum Tor springen: ${g.label || 'Tor'}`}
                className={`inline-flex min-w-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-left text-xs font-bold text-white sm:shrink-0 transition duration-200 [transition-timing-function:var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent-light ${
                  active
                    ? 'border-brand-accent-light/60 bg-brand-accent-light/15'
                    : 'border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,.07),rgba(255,255,255,.02))] hover:bg-white/[.08]'
                }`}
              >
                <span aria-hidden>⚽</span>
                {score && <span className="tabular-nums">{score}</span>}
                {team && <span className="min-w-0 break-words font-semibold text-white/70">{team}</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Tempo" className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[.04] p-1">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => changeSpeed(s)}
              aria-pressed={speed === s}
              className={`rounded-full px-2.5 py-1 text-xs font-bold tabular-nums transition duration-200 [transition-timing-function:var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent-light ${
                speed === s ? 'bg-white/[.14] text-white' : 'text-white/55 hover:text-white'
              }`}
            >
              {String(s).replace('.', ',')}×
            </button>
          ))}
        </div>
      {downloadUrl && (
        <div className="flex flex-wrap justify-end">
          {hasChoice ? (
            <button
              type="button"
              onClick={() => setPickOpen(true)}
              className={downloadClass}
            >
              <Download className="h-4 w-4" /> Spiel herunterladen
            </button>
          ) : (
            <a
              href={downloadUrl}
              target="_blank"
              /* Kein „noreferrer“: Bunny liefert Dateien nur mit Referer aus (ohne → 403/401). */
              rel="noopener"
              referrerPolicy="strict-origin-when-cross-origin"
              download
              className={downloadClass}
            >
              <Download className="h-4 w-4" /> Spiel herunterladen
              {video.quality && <span className="normal-case">({video.quality})</span>}
            </a>
          )}
        </div>
      )}
      </div>
      {hasChoice && video.cdnHost && (
        <MatchDownloadSheet
          open={pickOpen}
          onClose={() => setPickOpen(false)}
          cdnHost={video.cdnHost}
          videoId={video.videoId}
          quality={video.quality}
          rawVideoId={video.rawVideoId}
          rawQuality={video.rawQuality}
          clips={clips}
          goalsVideoId={video.goalsVideoId}
        />
      )}
    </div>
  );
}
