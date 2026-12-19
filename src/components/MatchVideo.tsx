import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronsLeft, ChevronsRight, Download, Play, Volume1, Volume2, VolumeX } from 'lucide-react';
import VideoIntro from './VideoIntro';
import MatchDownloadSheet, { type MatchClip } from './MatchDownloadSheet';
import { connectBunnyPlayer } from '../lib/bunnyPlayer';

// Ganzes Spiel als Video (Bunny Stream) im Spielbericht – unter Ergebnis und
// Torschützen, über der Team-Statistik. Die Zuordnung Spiel → Video kommt aus
// /api/videos. Solange die Videos nicht öffentlich sind, liefert der Server sie
// nur an Super-Admins aus – alle anderen bekommen nichts und sehen hier nichts.
// Download: Originaldatei direkt vom Bunny-CDN (Teams schneiden daraus Highlights).
// Gibt es Tor-/Aktions-Clips, öffnet der Knopf eine Auswahl (MatchDownloadSheet):
// ganzes Spiel (vorausgewählt), alle Tore oder einzelne Clips.
// Abspielen: erst Vorschau mit Play-Knopf, dann die Intro (VideoIntro, nicht
// überspringbar), danach lädt der Bunny-Player und das Spiel startet sofort.
// Die Intro lässt sich zentral abschalten (/api/videos → intro: false, Super-Admin);
// dann startet das Spiel direkt nach dem Tipp auf Play.
// Tastatur (Desktop), solange das Spiel läuft und der Player sichtbar ist:
// Leertaste Play/Pause, ←/→ 5 s zurück/vor, ↑/↓ Lautstärke ±10 %.
// Lautstärke und Sprung werden kurz eingeblendet (wie bei YouTube): Lautstärke
// oben mittig in Prozent, Sprung links/rechts mittig (schnelles Mehrfachdrücken summiert).
// Hat der Player selbst den Fokus (ins Video geklickt), greifen Bunnys eigene
// Tasten (Leertaste/K, ←/→ 10 s, ↑/↓) – unsere Seite bekommt die Tasten dann nicht.

const SEEK_S = 5;
const VOLUME_STEP = 10;
const HUD_SHOW_MS = 700;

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
};

export default function MatchVideo({ matchId, className = '' }: { matchId: string; className?: string }) {
  const [video, setVideo] = useState<Video | null>(null);
  const [isPublic, setIsPublic] = useState(true);
  const [introOn, setIntroOn] = useState(true);
  const [phase, setPhase] = useState<'vorschau' | 'intro' | 'spiel'>('vorschau');
  const [pickOpen, setPickOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const pickOpenRef = useRef(pickOpen);
  const [hud, setHud] = useState<Hud | null>(null);
  const [hudVisible, setHudVisible] = useState(false);
  const hudTimer = useRef<number | undefined>(undefined);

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

  // Tastatursteuerung für den laufenden Bunny-Player.
  useEffect(() => {
    if (phase !== 'spiel') return;
    const box = boxRef.current;
    const iframe = frameRef.current;
    if (!box || !iframe) return;

    const player = connectBunnyPlayer(iframe);
    const me = {};
    activeVideo = me;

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
      io?.disconnect();
      player.dispose();
      if (activeVideo === me) activeVideo = null;
    };
  }, [phase, video?.videoId, showHud]);

  useEffect(() => {
    let alive = true;
    setVideo(null);
    setPhase('vorschau');
    fetch(`/api/videos?matchId=${encodeURIComponent(matchId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { video?: Video | null; public?: boolean; intro?: boolean } | null) => {
        if (!alive) return;
        setVideo(d?.video ?? null);
        setIsPublic(d?.public === true);
        setIntroOn(d?.intro !== false);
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
  const src = `https://iframe.mediadelivery.net/embed/${lib}/${vid}?autoplay=true&preload=true&responsive=true`;
  const poster = video.cdnHost ? `https://${video.cdnHost}/${vid}/thumbnail.jpg` : '';
  const downloadUrl = video.cdnHost ? `https://${video.cdnHost}/${vid}/original` : '';
  const clips = video.clips ?? [];
  const hasChoice = clips.length > 0 || !!video.goalsVideoId;
  const downloadClass =
    'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/[.06] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-white/[.12] active:scale-[0.97]';

  return (
    <div className={className}>
      {!isPublic && (
        <div className="mb-2 text-[11px] font-bold text-[#E9C46A]">👑 Vorschau · nur Super-Admins sehen das Video</div>
      )}
      <div ref={boxRef} className="relative w-full aspect-video overflow-hidden rounded-[18px] bg-black">
        {phase === 'vorschau' && (
          <button
            type="button"
            onClick={() => setPhase(introOn ? 'intro' : 'spiel')}
            aria-label="Spiel abspielen"
            className="group absolute inset-0 flex items-center justify-center bg-brand-dark cursor-pointer"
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
        {phase === 'intro' && <VideoIntro onDone={() => setPhase('spiel')} />}
        {phase === 'spiel' && (
          <iframe
            ref={frameRef}
            src={src}
            title="Spiel-Video"
            className="absolute inset-0 h-full w-full border-0"
            allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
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
      {downloadUrl && (
        <div className="mt-3 flex flex-wrap justify-end">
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
      {hasChoice && video.cdnHost && (
        <MatchDownloadSheet
          open={pickOpen}
          onClose={() => setPickOpen(false)}
          cdnHost={video.cdnHost}
          videoId={video.videoId}
          quality={video.quality}
          clips={clips}
          goalsVideoId={video.goalsVideoId}
        />
      )}
    </div>
  );
}
