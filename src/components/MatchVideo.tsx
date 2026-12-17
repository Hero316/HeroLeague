import { useEffect, useState } from 'react';

// Ganzes Spiel als Video (Bunny Stream) über der Spielstatistik.
// Die Zuordnung Spiel → Video kommt aus /api/videos. Solange die Videos nicht
// öffentlich sind, liefert der Server sie nur an Super-Admins aus – alle anderen
// bekommen nichts und sehen hier auch nichts.

type Video = { libraryId: string; videoId: string };

export default function MatchVideo({ matchId }: { matchId: string }) {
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

  const src = `https://iframe.mediadelivery.net/embed/${encodeURIComponent(video.libraryId)}/${encodeURIComponent(video.videoId)}?autoplay=false&preload=false&responsive=true`;

  return (
    <div className="hl-card p-2 sm:p-3 mb-6">
      {!isPublic && (
        <div className="mb-2 px-1 text-[11px] font-bold text-[#E9C46A]">👑 Vorschau · nur Super-Admins sehen das Video</div>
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
    </div>
  );
}
