import { useEffect, useState } from 'react';
import { Download, Play } from 'lucide-react';
import VideoIntro from './VideoIntro';
import MatchDownloadSheet, { type MatchClip } from './MatchDownloadSheet';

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
      <div className="relative w-full aspect-video overflow-hidden rounded-[18px] bg-black">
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
            src={src}
            title="Spiel-Video"
            className="absolute inset-0 h-full w-full border-0"
            allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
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
