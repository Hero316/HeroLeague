import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';

// Ganzes Spiel als Video (Bunny Stream) im Spielbericht – unter Ergebnis und
// Torschützen, über der Team-Statistik. Die Zuordnung Spiel → Video kommt aus
// /api/videos. Solange die Videos nicht öffentlich sind, liefert der Server sie
// nur an Super-Admins aus – alle anderen bekommen nichts und sehen hier nichts.
// Download: Originaldatei direkt vom Bunny-CDN (Teams schneiden daraus Highlights).

type Video = { libraryId: string; videoId: string; cdnHost?: string; quality?: string | null };

export default function MatchVideo({ matchId, className = '' }: { matchId: string; className?: string }) {
  const [video, setVideo] = useState<Video | null>(null);
  const [isPublic, setIsPublic] = useState(true);

  useEffect(() => {
    let alive = true;
    setVideo(null);
    fetch(`/api/videos?matchId=${encodeURIComponent(matchId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { video?: Video | null; public?: boolean } | null) => {
        if (!alive) return;
        setVideo(d?.video ?? null);
        setIsPublic(d?.public === true);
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
  const src = `https://iframe.mediadelivery.net/embed/${lib}/${vid}?autoplay=false&preload=false&responsive=true`;
  const downloadUrl = video.cdnHost ? `https://${video.cdnHost}/${vid}/original` : '';

  return (
    <div className={className}>
      {!isPublic && (
        <div className="mb-2 text-[11px] font-bold text-[#E9C46A]">👑 Vorschau · nur Super-Admins sehen das Video</div>
      )}
      <div className="relative w-full aspect-video overflow-hidden rounded-[18px] bg-black">
        <iframe
          src={src}
          title="Spiel-Video"
          loading="lazy"
          className="absolute inset-0 h-full w-full border-0"
          allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
        />
      </div>
      {downloadUrl && (
        <div className="mt-3 flex flex-wrap justify-end">
          <a
            href={downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            download
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/[.06] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-white/[.12] active:scale-[0.97]"
          >
            <Download className="h-4 w-4" /> Spiel herunterladen
            {video.quality && <span className="normal-case">({video.quality})</span>}
          </a>
        </div>
      )}
    </div>
  );
}
