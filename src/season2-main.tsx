import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import Season2Landing from './components/season2/Season2Landing.tsx';
import { apiFetch } from './lib/apiFetch';
import { startPresence } from './lib/presence';
import type { HighlightsConfig, HeroImages, Match, MatchPlayerStat, PlayerStat, Season, Team } from './types';
import './index.css';

// ===========================================================================
// Eigener, schlanker Einstieg für /season2 (season2.html, siehe vercel.json).
// Die Buchungsseite wird fast nur direkt aus WhatsApp/Instagram am Handy
// geöffnet. Früher musste dafür erst die komplette Website-App laden. Hier
// startet nur die Landingpage; die Season-1-Zahlen kommen danach dazu.
// Beim Wechsel INNERHALB der Website zeigt weiterhin App.tsx dieselbe Seite.
// ===========================================================================

const NO_IMAGES: HeroImages = { match: '', pom: '', table: '' };
const go = (path: string) => window.location.assign(path);

type Demo = { active: boolean; seasonId: string; teamIds: string[] };
const NO_DEMO: Demo = { active: false, seasonId: '', teamIds: [] };

function Season2Page() {
  const [teams, setTeams] = useState<Team[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [players, setPlayers] = useState<PlayerStat[]>([]);
  const [trackingRows, setTrackingRows] = useState<MatchPlayerStat[]>([]);
  const [highlights, setHighlights] = useState<HighlightsConfig>({ items: [], albums: [] });

  useEffect(() => {
    let alive = true;
    // Gleiche Auswahl wie in App.tsx: laufende Saison, Demo- und Entwurf-Teams ausgeblendet.
    (async () => {
      const [t, m, seasons, demo] = await Promise.all([
        apiFetch<Team[]>('/api/teams'),
        apiFetch<Match[]>('/api/matches'),
        apiFetch<Season[]>('/api/seasons'),
        apiFetch<Demo>('/api/seasons?demo=1').catch(() => NO_DEMO),
      ]);
      const season = (demo.active ? seasons.find((s) => s.id === demo.seasonId) : null) ?? seasons.find((s) => s.isCurrent) ?? null;
      const demoIds = new Set(demo.teamIds);
      const visible = t.filter((x) => demoIds.has(x.id) === demo.active);
      if (!alive) return;
      setTeams(demo.active || !season ? visible : visible.filter((x) => !x.seasonIds?.length || x.seasonIds.includes(season.id)));
      setMatches(season ? m.filter((x) => x.seasonId === season.id) : m);
      const q = season ? `season=${encodeURIComponent(season.id)}` : '';
      apiFetch<PlayerStat[]>(`/api/players${q ? `?${q}` : ''}`)
        .then((p) => alive && setPlayers(p))
        .catch(() => { /* Bereich „Top-Torjäger" bleibt aus */ });
      if (!season) return;
      apiFetch<{ rows: MatchPlayerStat[] }>(`/api/stats?resource=public&${q}${demo.active ? '&all=1' : ''}`)
        .then((r) => alive && setTrackingRows(Array.isArray(r.rows) ? r.rows : []))
        .catch(() => { /* Kachel „Getrackte Aktionen" bleibt aus */ });
    })().catch((err) => console.error('Fehler beim Laden der Liga-Daten', err));
    apiFetch<HighlightsConfig>('/api/twitch?resource=highlights')
      .then((d) => alive && setHighlights({ items: Array.isArray(d?.items) ? d.items : [], albums: Array.isArray(d?.albums) ? d.albums : [] }))
      .catch(() => { /* Bilder-Laufband bleibt aus */ });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => startPresence(), []); // Besucherzählung wie auf der Website

  const images = useMemo(() => NO_IMAGES, []);
  return (
    <Season2Landing
      teams={teams}
      matches={matches}
      players={players}
      trackingRows={trackingRows}
      highlights={highlights}
      heroImages={images}
      onNavigate={go}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Season2Page />
    </ErrorBoundary>
  </StrictMode>,
);

// Wie in main.tsx: Selbstheilungs-Sperre lösen, Service Worker (ohne Caching) anmelden.
try {
  sessionStorage.removeItem('hl-recovered');
  sessionStorage.removeItem('hl-chunk-reload');
} catch {
  /* ignore */
}
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  });
}
