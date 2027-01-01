import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePolling } from './lib/usePolling';
import { fetchTicketConfig } from './lib/register';
import { Absence, BestPlayer, Goalkeeper, Match, PlayerStat, Scorer, Season, SessionUser, Team, ActiveTab, EventArchive, HighlightsConfig, HeroImages, CountdownConfig, HomeVideoConfig, HomeMemorialConfig, NewsItem, RosterMap, EveningRoster, PlayerOfMonth, MatchPlayerStat, ScoringConfig, StreamsConfig, RefereeMatchPatch } from './types';
import { apiFetch, setUnauthorizedHandler } from './lib/api';
import { fetchPublicStats, fetchEventStats, fetchScoring, saveEventMatch, saveEventAttendance, FEATURE_STARTING_FIVE, FEATURE_TEAMS_OF_SEASON } from './lib/stats';
import { eventTeamsAsTeams, eventMatchesAsMatches, eventPlayers } from './lib/eventView';
import { DEFAULT_SCORING } from './lib/scoring';
import { startPresence } from './lib/presence';
import { disablePush, syncPush } from './lib/push';
import { seasonName } from './lib/heroAward';
import { lazyPage } from './lib/lazyPage';
import { rememberScroll, restoreScroll, savedScroll } from './lib/historyState';
import Navbar from './components/Navbar';
import Hero from './components/Hero';
import Tabelle from './components/Tabelle';
import Spielplan from './components/Spielplan';
import HeroOne from './components/HeroOne';
import Statistiken from './components/Statistiken';
const AdminPanel = lazyPage(() => import('./components/AdminPanel'));
const AdminDashboard = lazyPage(() => import('./components/AdminDashboard'));
import AdminLogin from './components/AdminLogin';
const UserManager = lazyPage(() => import('./components/UserManager'));
const MatchManager = lazyPage(() => import('./components/MatchManager'));
const RefereeMode = lazyPage(() => import('./components/RefereeMode'));
const StreamDeck = lazyPage(() => import('./components/StreamDeck'));
import TeamDetail from './components/TeamDetail';
import LiveBanner from './components/LiveBanner';
import LiveMatchTakeover from './components/LiveMatchTakeover';
import LiveTicker from './components/LiveTicker';
const TippspielPage = lazyPage(() => import('./components/TippspielPage'));
const TippAdmin = lazyPage(() => import('./components/TippAdmin'));
const TippBonusAdmin = lazyPage(() => import('./components/TippBonusAdmin'));
import TippReminder from './components/TippReminder';
import StreamStage, { LeagueStreamStage } from './components/StreamStage';
import StreamAdmin, { ObsLinks } from './components/StreamAdmin';
const StudioRegie = lazyPage(() => import('./components/StudioRegie'));
import { fetchStreams, fetchLeagueStreams } from './lib/streams';
import InstallPrompt from './components/InstallPrompt';
const Ergebniszettel = lazyPage(() => import('./components/Ergebniszettel'));
const LegalPage = lazyPage(() => import('./components/LegalPage'));
import PageBackground from './components/PageBackground';
import MobileDock from './components/MobileDock';
import Countdown from './components/Countdown';
import HomeVideo, { showsHomeVideo } from './components/HomeVideo';
import EventPage, { EventTab } from './components/EventPage';
import HomeMemorial from './components/HomeMemorial';
import EventBanner from './components/EventBanner';
const SeasonSignup = lazyPage(() => import('./components/SeasonSignup'));
import SeasonSignupBanner from './components/SeasonSignupBanner';
const Season2Landing = lazyPage(() => import('./components/season2/Season2Landing'));
const PartnerAdmin = lazyPage(() => import('./components/PartnerAdmin'));
// Partner-Landingpage nur bei Bedarf laden (bringt die Livestream-Vorschau mit).
const PartnerLanding = React.lazy(() => import('./components/partner/PartnerLanding'));
const PartnerLandingNeu = React.lazy(() => import('./components/partner/PartnerLandingNeu'));
const Season2BookingAdmin = lazyPage(() => import('./components/Season2BookingAdmin'));
const StorageAdmin = lazyPage(() => import('./components/StorageAdmin'));
import { FadeIn, Reveal } from './components/anim';
import HomeIntro from './components/HomeIntro';
import HomeNumbers from './components/HomeNumbers';
import { withNextMatchday } from './lib/nextMatchday';
import { Snowfall } from './components/Winter';
import { isWinter } from './lib/winter';
import HomeMatchRow from './components/HomeMatchRow';
const EventTickets = lazyPage(() => import('./components/EventTickets'));
const SelfCheckin = lazyPage(() => import('./components/SelfCheckin'));
const TicketScanner = lazyPage(() => import('./components/TicketScanner'));
const ManagerKader = lazyPage(() => import('./components/ManagerKader'));
const SignupAdmin = lazyPage(() => import('./components/SignupAdmin'));
const TicketAdmin = lazyPage(() => import('./components/TicketAdmin'));
const EventErgebniszettel = lazyPage(() => import('./components/EventErgebniszettel'));
import HighlightsHome from './components/HighlightsHome';
import HighlightsPage from './components/HighlightsPage';
const ChatApp = lazyPage(() => import('./components/ChatApp'));
import Avatar from './components/Avatar';
import DeepLinkModal from './components/DeepLinkModal';
import { PageHeader, Footer, AccordionGroup, AccordionSection, loadPartners } from './components/ui';
import { Shield, Sparkles, LogOut, ArrowLeft, CalendarPlus, History, Users, Printer, Pencil, Ticket, Trophy, ChevronRight, Target, Star, Twitch, MonitorPlay, Crown, Clapperboard, Handshake, HardDrive } from 'lucide-react';
const TrackingCenter = lazyPage(() => import('./components/TrackingCenter'));
const HeroOneAdmin = lazyPage(() => import('./components/HeroOneAdmin'));
// Admin-Vorschau „Starting Five" (/starting-five) – nur für Super-Admins.
const StartingFiveSection = lazyPage(() => import('./components/StartingFiveSection'));
import { effectivePermissions } from './lib/permissions';
import { PARTNER_SEITE_NEU } from './lib/partnerSeite';
import { setMatchdayStarts } from './lib/playerCards';
import SpielberichtPage from './components/SpielberichtPage';
import WertungenPage from './components/WertungenPage';

// Öffentliche Tabs haben eigene URLs, damit man nach einem Reload dort bleibt, wo man war.
const TAB_PATHS: Record<ActiveTab, string> = {
  home: '/',
  spielplan: '/spielplan',
  tabelle: '/tabelle',
  heroone: '/hero-one',
  statistiken: '/statistiken',
  highlights: '/highlights',
};

const tabFromPath = (path: string): ActiveTab => {
  const clean = path.replace(/\/+$/, '') || '/';
  const entry = (Object.entries(TAB_PATHS) as [ActiveTab, string][]).find(([, p]) => p === clean);
  return entry ? entry[0] : 'home';
};

// Neue Partnerseite (public/partner.html): aus der App heraus die fertige Datei laden.
function ZurPartnerseite() {
  useEffect(() => {
    window.location.replace('/partner.html');
  }, []);
  return <div className="min-h-screen bg-[#140A2E]" />;
}

export default function App() {
  const [currentPath, setCurrentPath] = useState<string>(window.location.pathname);
  // Aktiver Tab wird aus der URL abgeleitet – überlebt so den Reload
  const activeTab = tabFromPath(currentPath);

  const [teams, setTeams] = useState<Team[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [players, setPlayers] = useState<PlayerStat[]>([]);
  // Statistics Center: veröffentlichte getrackte Zähler + Score-Einstellungen
  // (für Spieler-FIFA-Karten und den Spielbericht). Öffentlich, ohne Login.
  const [trackingRows, setTrackingRows] = useState<MatchPlayerStat[]>([]);
  // Spieltage, die nur als Super-Admin-Vorschau sichtbar sind (Hinweis-Pille).
  const [statsPreview, setStatsPreview] = useState<string[]>([]);
  const [statsFeatures, setStatsFeatures] = useState<string[]>([]); // freigeschaltete Website-Teile (z. B. Starting Five)
  const [eventTrackingRows, setEventTrackingRows] = useState<MatchPlayerStat[]>([]);
  const [scoring, setScoring] = useState<ScoringConfig>(DEFAULT_SCORING);
  // Erst wenn Tracking-Werte UND Score-Einstellungen da sind, zeigen Seiten die
  // daraus berechneten Dinge (z. B. Beste Aufstellung) – sonst „springt" es.
  const [trackingLoaded, setTrackingLoaded] = useState(false);
  const [scoringLoaded, setScoringLoaded] = useState(false);
  // Spieler des Monats schon beim Laden holen, damit der Hero direkt mit finaler
  // Höhe erscheint (sonst kommt der Slide asynchron dazu und der Hero „springt").
  const [pom, setPom] = useState<PlayerOfMonth | null>(null);
  const [eventArchive, setEventArchive] = useState<EventArchive | null>(null);
  const [highlights, setHighlights] = useState<HighlightsConfig>({ items: [], albums: [] });
  // Wenn aus der Story-Ansicht ein Ordner geöffnet wird: der Galerie-Seite mitgeben,
  // welcher Ordner direkt aufgeklappt starten soll. Wird nach dem Öffnen geleert.
  const [highlightsAlbumId, setHighlightsAlbumId] = useState<string | null>(null);
  // Eigene Hero-Hintergrundbilder (Startseite) – leer = Standard-Design
  const [heroImages, setHeroImages] = useState<HeroImages>({ match: '', pom: '', table: '' });
  const [heroReady, setHeroReady] = useState(false); // Bild-Einstellungen geladen?
  // Countdown bis zum Anstoß (Startseite). active=false ⇒ normal.
  const [countdown, setCountdown] = useState<CountdownConfig>({ active: false, target: '2026-10-04T19:00', title: 'Till Season begins' });
  // Freie News fürs Laufband (im Admin gepflegt) – leer = nur automatische Ticker-Einträge
  const [news, setNews] = useState<NewsItem[]>([]);
  const [streams, setStreams] = useState<StreamsConfig | null>(null);
  const [leagueStreams, setLeagueStreams] = useState<StreamsConfig | null>(null);
  // Handy-Modus: Bottom-Dock zur Daumen-Steuerung. Pro Gerät gespeichert.
  const [mobileMode, setMobileMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hl-mobile-mode') === '1';
    } catch {
      return false;
    }
  });
  const toggleMobileMode = () => setMobileMode((v) => !v);
  useEffect(() => {
    try {
      localStorage.setItem('hl-mobile-mode', mobileMode ? '1' : '0');
    } catch {
      /* localStorage nicht verfügbar – Modus bleibt für die Sitzung */
    }
  }, [mobileMode]);
  // Inline-Bearbeiten der Highlights (nur für angemeldete Admins wirksam)
  const [editMode, setEditMode] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false); // Login-Status geladen?
  // Aus einer Benachrichtigung direkt geöffnetes Ticket/Aufgabe (Deep-Link).
  const [deepOpen, setDeepOpen] = useState<{ type: 'ticket' | 'task'; id: string } | null>(null);
  const isAdmin = sessionUser !== null;
  const isSuperadmin = sessionUser?.role === 'superadmin';
  const isReferee = sessionUser?.role === 'referee';
  const isMatchAdmin = sessionUser?.role === 'match_admin';
  const isTeamMember = sessionUser?.role === 'team_member';
  // Backoffice-Bereiche dieser Person (Super-Admin: alle; sonst individuell
  // angehakt oder Standard der Rolle – siehe Benutzerverwaltung → „Rechte").
  // Geschützt wird serverseitig; hier wird nur ein-/ausgeblendet.
  const perms = useMemo(
    () => effectivePermissions(sessionUser?.role, sessionUser?.permissions),
    [sessionUser?.role, sessionUser?.permissions]
  );
  // Backoffice sieht, wer mind. einen Bereich hat. Schiedsrichter nie (nur
  // Schiedsrichtermodus); reine Team-Mitglieder ohne Bereich nur die Team-App.
  const canAccessBackoffice = isAdmin && !isReferee && perms.length > 0;
  // Interne Team-App (Chat/Aufgaben/Kalender/Tickets/Ideen): für alle
  // eingeloggten Rollen AUSSER Schiedsrichter. Ein Schiri pfeift nur Spiele und
  // darf die internen Team-Daten GAR NICHT sehen (weder Oberfläche noch Daten).
  const canUseTeamApp = isAdmin && !isReferee;
  // Team-App-Tickets verwalten (Status/Zuweisung/Löschen) dürfen nur Super-Admins.
  const canManageTickets = isSuperadmin;
  const canTrack = perms.includes('tracking'); // Statistics Center (Tracking)
  const canManageMatches = perms.includes('results'); // Spielplan, Ergebnisse, Ergebniszettel, Schiedsrichtermodus
  const canManageClubs = perms.includes('clubs'); // Klubs & Kader, Kader-Meldung
  const canManageSeason = isSuperadmin; // Saison verwalten
  const canManagePom = perms.includes('awards'); // Auszeichnungen (Spieler/Torwart des Spieltages, HERO ONE intern)
  const canEditHighlights = perms.includes('highlights'); // Highlights (öffentlich, inline)
  const canEditHomepage = perms.includes('homepage'); // Startseite (Hero/Countdown), News-Ticker
  const canManagePartners = perms.includes('partners'); // Partner-Logos, Sponsoren-Klicks, Partneranfragen & /partner
  const canManageBookings = perms.includes('bookings'); // Season-Buchungen, Rechnungen, Vorregistrierungen
  const canManageChannels = perms.includes('channels'); // Twitch/Social, OBS, Streams, Event/Testspiel
  const canManageSignups = perms.includes('signups'); // Tippspiel
  const canManageEventTickets = perms.includes('tickets'); // Zuschauer-Tickets
  const canManageUsers = isSuperadmin; // Benutzerverwaltung
  // Sichtbares Event – rollenabhängig:
  //  • activeId  = öffentlich für ALLE sichtbar (echter Live-Gang).
  //  • previewId = „live", aber NUR für Super-Admins (Test vor dem Live-Gang);
  //    Besucher sehen die normale Seite ohne Event.
  const publicActiveEvent = eventArchive?.events?.find((e) => e.id === eventArchive?.activeId) ?? null;
  const staffPreviewEvent =
    isSuperadmin && eventArchive?.previewId ? eventArchive.events.find((e) => e.id === eventArchive.previewId) ?? null : null;
  const activeEvent = publicActiveEvent ?? staffPreviewEvent;
  // Event ist gerade NUR für Super-Admins sichtbar (Test-Modus) → Hinweis anzeigen.
  const eventStaffPreview = !publicActiveEvent && !!staffPreviewEvent;
  // Läuft gerade ein Spiel im sichtbaren Event?
  const eventHasLive = !!activeEvent?.matches?.some((m) => m.status === 'live');
  // Zuletzt angelegtes Event – Admin darf es auf /testspiel vorab prüfen.
  const lastEvent = eventArchive?.events?.length ? eventArchive.events[eventArchive.events.length - 1] : null;
  // Auf der Testspiel-Seite tatsächlich gezeigtes Event (aktiv, oder Admin-Vorschau).
  const shownEvent = activeEvent ?? (canManageChannels ? lastEvent : null);
  // Backoffice-Rubriken sichtbar, wenn mind. eine Sektion darin zugänglich ist:
  const canSeeLeagueArea = canManageMatches || canManageClubs || canManageSeason;
  // Admin hat den Schiedsrichtermodus manuell geöffnet (per Navbar-Schnellzugang).
  // Abend-Aufstellungen (Schiedsrichtermodus), Schlüssel `${seasonId}:${matchday}`.
  const [roster, setRoster] = useState<RosterMap>({});
  const [selectedSeasonId, setSelectedSeasonId] = useState<string | null>(null);
  // Demo-Modus: komplette Zufalls-Kopie (eigene Teams + Saison). Echte Daten bleiben unberührt.
  const [demo, setDemo] = useState<{ active: boolean; seasonId: string; teamIds: string[] }>({
    active: false,
    seasonId: '',
    teamIds: [],
  });

  // Bei aktiver Demo wird die Demo-Saison als „aktuelle" behandelt (öffentlich + Backend)
  const demoSeason = useMemo(
    () => (demo.active ? seasons.find((s) => s.id === demo.seasonId) ?? null : null),
    [seasons, demo]
  );
  const currentSeason = useMemo(
    () => demoSeason ?? seasons.find((s) => s.isCurrent) ?? null,
    [seasons, demoSeason]
  );
  // Sichtbare Teams: im Demo-Modus nur die Demo-Kopien, sonst nur die echten (Demo ausgeblendet)
  const visibleTeams = useMemo(() => {
    const demoIds = new Set(demo.teamIds);
    return demo.active ? teams.filter((t) => demoIds.has(t.id)) : teams.filter((t) => !demoIds.has(t.id));
  }, [teams, demo]);
  // Saison-Umschalter: die interne Demo-Saison und Entwurf-Saisons (noch nicht
  // veröffentlicht) nie als wählbare Historie zeigen – Entwürfe bleiben öffentlich
  // komplett unsichtbar, bis sie live geschaltet werden.
  const visibleSeasons = useMemo(
    () => seasons.filter((s) => s.id !== demo.seasonId && !s.draft),
    [seasons, demo.seasonId]
  );

  const selectedSeason = useMemo(
    () => visibleSeasons.find((s) => s.id === selectedSeasonId) ?? currentSeason,
    [visibleSeasons, selectedSeasonId, currentSeason]
  );
  const isCurrentSeasonSelected = !selectedSeason || selectedSeason.id === currentSeason?.id;

  // Teams der Liga-Ansichten (Tabelle, Statistiken, HeroOne, Team-Detail): nur
  // die Vereine, die zur AUSGEWÄHLTEN (veröffentlichten) Saison gehören. So
  // tauchen Entwurf-/Season-2-Teams (z.B. Black Eagle) NICHT in Season 1 auf.
  // Rückwärtskompatibel: leere seasonIds = Altbestand → gehört zu allen Saisons.
  // Der Demo-Modus bleibt unberührt (eigene Kopien).
  // Vereine der AKTUELLEN Saison – z. B. für die Suche. Teams einer kommenden
  // Saison (Entwurf) oder nur vom Testspieltag tauchen dort nicht auf.
  const currentSeasonTeams = useMemo(() => {
    if (demo.active || !currentSeason) return visibleTeams;
    return visibleTeams.filter((t) => !t.seasonIds || t.seasonIds.length === 0 || t.seasonIds.includes(currentSeason.id));
  }, [visibleTeams, currentSeason, demo.active]);

  const leagueTeams = useMemo(() => {
    if (demo.active || !selectedSeason) return visibleTeams;
    return visibleTeams.filter((t) => !t.seasonIds || t.seasonIds.length === 0 || t.seasonIds.includes(selectedSeason.id));
  }, [visibleTeams, selectedSeason, demo.active]);

  // Fortlaufende Saison-Nummer (1 = erste je angelegte Saison) für den HERO-Award-Titel:
  // erste Saison = HERO ONE, nächste = HERO TWO … Saisons kommen chronologisch (created_at)
  // vom Server. Die Demo-Saison spiegelt die Nummer der aktuellen echten Saison.
  const selectedSeasonNumber = useMemo(() => {
    const idx = selectedSeason ? visibleSeasons.findIndex((s) => s.id === selectedSeason.id) : -1;
    if (idx >= 0) return idx + 1;
    const currentReal = seasons.find((s) => s.isCurrent);
    const curIdx = currentReal ? visibleSeasons.findIndex((s) => s.id === currentReal.id) : -1;
    if (curIdx >= 0) return curIdx + 1;
    return visibleSeasons.length || 1;
  }, [selectedSeason, visibleSeasons, seasons]);

  // Nummer der aktuellen Saison – für das HERO-Award-Label in der Navigation (immer aktuell).
  const currentSeasonNumber = useMemo(() => {
    const idx = currentSeason ? visibleSeasons.findIndex((s) => s.id === currentSeason.id) : -1;
    return idx >= 0 ? idx + 1 : visibleSeasons.length || 1;
  }, [currentSeason, visibleSeasons]);

  // Anzeigename der Saison – „SEASON ONE/TWO …", abgeleitet aus der fortlaufenden
  // Nummer (analog zum HERO-Award). Ersetzt überall das alte Datums-Label ("2026/27").
  const selectedSeasonName = selectedSeason ? seasonName(selectedSeasonNumber) : '';
  const currentSeasonName = currentSeason ? seasonName(currentSeasonNumber) : '';
  // Name der nächsten (noch nicht angelegten) Saison – für den „Neue Saison"-Dialog.
  const nextSeasonName = seasonName((visibleSeasons.length || 0) + 1);

  // Spiele der ausgewählten Saison – Basis für alle öffentlichen Ansichten
  const seasonMatches = useMemo(
    () => (selectedSeason ? matches.filter((m) => m.seasonId === selectedSeason.id) : matches),
    [matches, selectedSeason]
  );
  // Spiele der aktiven Saison – Basis für die Admin-Pflege
  const currentSeasonMatches = useMemo(
    () => (currentSeason ? matches.filter((m) => m.seasonId === currentSeason.id) : matches),
    [matches, currentSeason]
  );

  const shownCountdown = useMemo(() => withNextMatchday(countdown, currentSeasonMatches), [countdown, currentSeasonMatches]);
  const hasLiveMatch = useMemo(() => currentSeasonMatches.some((m) => m.status === 'live'), [currentSeasonMatches]);

  // Nur die NEUESTE Abfrage darf die Daten setzen: Eine ältere (z. B. ein
  // Live-Nachladen, das vor dem Speichern eines Tores losging) kommt sonst evtl.
  // später an und setzt den Spielstand auf dem Schiri-Handy wieder zurück.
  const fetchSeq = useRef(0);
  const eventSeq = useRef(0);
  const fetchData = useCallback(async () => {
    const seq = ++fetchSeq.current;
    try {
      const [dataTeams, dataMatches, dataSeasons, dataDemo, dataPom] = await Promise.all([
        apiFetch<Team[]>('/api/teams'),
        apiFetch<Match[]>('/api/matches'),
        apiFetch<Season[]>('/api/seasons'),
        apiFetch<{ active: boolean; seasonId: string; teamIds: string[] }>('/api/seasons?demo=1').catch(() => ({
          active: false,
          seasonId: '',
          teamIds: [],
        })),
        apiFetch<PlayerOfMonth>('/api/player-of-the-month').catch(() => null),
        // Partner gleich mitladen – sonst ploppt das Sponsor-Logo auf der Startseite nach.
        loadPartners(),
      ]);
      if (seq !== fetchSeq.current) return; // inzwischen neuer geladen
      setTeams(dataTeams);
      setMatches(dataMatches);
      setMatchdayStarts(dataMatches); // ▲/▼ auf den Karten: 3 Tage vor dem nächsten Spieltag ausblenden
      setSeasons(dataSeasons);
      setDemo(dataDemo);
      setPom(dataPom && (dataPom.name?.trim() || (dataPom.matchday ?? 0) > 0) ? dataPom : null);
    } catch (err) {
      console.error('Fehler beim Laden der Liga-Daten', err);
    } finally {
      if (seq === fetchSeq.current) setIsLoading(false);
    }
  }, []);

  // Spieler des Spieltages nach Login/Logout neu laden – Super-Admins sehen
  // ggf. die „Nur Super-Admins"-Vorschau der Auszeichnung.
  useEffect(() => {
    if (!sessionUser) return;
    apiFetch<PlayerOfMonth>('/api/player-of-the-month')
      .then((p) => setPom(p && (p.name?.trim() || (p.matchday ?? 0) > 0) ? p : null))
      .catch(() => {});
  }, [sessionUser?.role]);

  // Eigene Hero-Hintergrundbilder laden (unkritisch – Fallback bleibt Standard)
  useEffect(() => {
    apiFetch<HeroImages>('/api/twitch?resource=hero')
      .then((data) => setHeroImages({ match: data.match || '', pom: data.pom || '', table: data.table || '', order: data.order }))
      .catch(() => {
        // Kein eigenes Bild gepflegt – Standard-Design bleibt
      })
      .finally(() => setHeroReady(true));
  }, []);

  // Countdown-Konfiguration laden (unkritisch – Fallback: aus)
  useEffect(() => {
    apiFetch<CountdownConfig>('/api/twitch?resource=countdown')
      .then((data) =>
        setCountdown({
          active: !!data.active,
          target: data.target || '2026-10-04T19:00',
          title: typeof data.title === 'string' ? data.title : 'Till Season begins',
          kicker: typeof data.kicker === 'string' ? data.kicker : '',
          backdrop: typeof data.backdrop === 'string' ? data.backdrop : '',
          // Diese drei wurden hier früher verschluckt – dadurch blieb der
          // Countdown türkis und ohne Taste, obwohl im Backend alles stand.
          gold: !!data.gold,
          ctaLabel: typeof data.ctaLabel === 'string' ? data.ctaLabel : '',
          ctaTicketKey: typeof data.ctaTicketKey === 'string' ? data.ctaTicketKey : '',
        })
      )
      .catch(() => {
        /* nicht konfiguriert – Countdown bleibt aus */
      });
  }, []);

  // YouTube-Video ganz oben auf der Startseite. Bis klar ist, ob es an ist, bleibt
  // das Startbild kurz leer (sonst blitzt erst das falsche auf). Der letzte Stand
  // liegt im Browser, beim nächsten Besuch steht es darum sofort richtig da.
  const [homeVideo, setHomeVideo] = useState<HomeVideoConfig | null | undefined>(() => {
    try {
      return JSON.parse(localStorage.getItem('hl-home-video') || 'null') ?? undefined;
    } catch {
      return undefined;
    }
  });
  useEffect(() => {
    const apply = (c: HomeVideoConfig) => {
      setHomeVideo(c);
      try {
        localStorage.setItem('hl-home-video', JSON.stringify(c.active ? c : { active: false, url: '', title: '' }));
      } catch { /* privates Fenster */ }
    };
    const onSaved = (e: Event) => apply((e as CustomEvent<HomeVideoConfig>).detail);
    window.addEventListener('hl-home-video', onSaved);
    const giveUp = () => setHomeVideo((v) => (v === undefined ? null : v));
    const timer = window.setTimeout(giveUp, 1500);
    apiFetch<HomeVideoConfig>('/api/twitch?resource=home-video').then(apply).catch(giveUp);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('hl-home-video', onSaved);
    };
  }, []);

  // Zweite Startseite (Gedenkseite): eingeschaltet steht zwischen Kopf- und Fußzeile
  // nur sie. Bis klar ist, welche gilt, bleibt die Mitte leer, damit nicht erst die
  // normale Startseite aufblitzt. Antwortet der Server nicht, gilt die normale.
  // Vorschau ohne Einschalten: /?vorschau=gedenkseite
  const [homeMemorial, setHomeMemorial] = useState<HomeMemorialConfig | null | undefined>(() => {
    try {
      return JSON.parse(localStorage.getItem('hl-home-memorial') || 'null') ?? undefined;
    } catch {
      return undefined;
    }
  });
  const [memorialPreview] = useState(() => new URLSearchParams(window.location.search).get('vorschau') === 'gedenkseite');
  useEffect(() => {
    const apply = (c: HomeMemorialConfig) => {
      setHomeMemorial(c);
      try {
        localStorage.setItem('hl-home-memorial', JSON.stringify(c));
      } catch { /* privates Fenster */ }
    };
    const onSaved = (e: Event) => apply((e as CustomEvent<HomeMemorialConfig>).detail);
    window.addEventListener('hl-home-memorial', onSaved);
    const giveUp = () => setHomeMemorial((v) => (v === undefined ? null : v));
    const timer = window.setTimeout(giveUp, 4000);
    apiFetch<HomeMemorialConfig>('/api/twitch?resource=home-memorial').then(apply).catch(giveUp);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('hl-home-memorial', onSaved);
    };
  }, []);

  // Ticket-Stand der mit dem Countdown verknüpften Zuschauer-Anmeldung
  // („52 von 75 Tickets vergeben" bzw. „Ausverkauft" unter der Taste).
  const [countdownTickets, setCountdownTickets] = useState<{ capacity: number; remaining: number; hidden?: boolean } | null>(null);
  useEffect(() => {
    const key = countdown.active && countdown.ctaLabel ? countdown.ctaTicketKey : '';
    if (!key) {
      setCountdownTickets(null);
      return;
    }
    let alive = true;
    fetchTicketConfig(key)
      .then((c) => {
        if (alive && c && typeof c.capacity === 'number') setCountdownTickets({ capacity: c.capacity, remaining: c.remaining, hidden: c.hideSeats });
      })
      .catch(() => { /* kein Ticket-Stand – Taste bleibt wie gehabt */ });
    return () => {
      alive = false;
    };
  }, [countdown.active, countdown.ctaLabel, countdown.ctaTicketKey]);

  // Freie News fürs Laufband laden (unkritisch – Fallback: keine)
  useEffect(() => {
    apiFetch<{ active?: boolean; items: NewsItem[] }>('/api/twitch?resource=news')
      // Pausiert (Schalter im Backend aus) ⇒ keine eigenen Nachrichten im Ticker.
      .then((data) => setNews(data?.active !== false && Array.isArray(data?.items) ? data.items : []))
      .catch(() => {
        /* noch keine News gepflegt – Ticker zeigt nur automatische Einträge */
      });
  }, []);

  // Testspieltag-Streams (Feld 1 / Feld 2) laden – Fallback: aus.
  useEffect(() => {
    fetchStreams().then(setStreams).catch(() => { /* nicht konfiguriert – Bereich bleibt aus */ });
    fetchLeagueStreams().then(setLeagueStreams).catch(() => { /* nicht konfiguriert – Bereich bleibt aus */ });
  }, []);

  // Spielerstatistiken hängen an der ausgewählten Saison. Neu laden nur, wenn sich
  // an Spielen/Kadern wirklich etwas geändert hat (nicht bei jedem Live-Nachladen
  // mit identischen Daten); alte Antworten (Saison schnell gewechselt) verwerfen.
  const statsKey = useMemo(
    () =>
      matches.map((m) => `${m.id}:${m.status}:${m.homeScore}:${m.awayScore}:${m.scorers?.length ?? 0}`).join('|') +
      '#' +
      teams.map((t) => `${t.id}:${t.spielerliste?.length ?? 0}`).join('|'),
    [matches, teams]
  );
  useEffect(() => {
    let alive = true;
    const seasonId = selectedSeason?.id;
    const query = seasonId ? `?season=${encodeURIComponent(seasonId)}` : '';
    apiFetch<PlayerStat[]>(`/api/players${query}`)
      .then((p) => alive && setPlayers(p))
      .catch((err) => console.error('Fehler beim Laden der Spielerstatistiken', err));
    return () => {
      alive = false;
    };
  }, [selectedSeason?.id, statsKey]);

  // Solange ein Spiel live ist: regelmäßig nachladen, damit Besucher den Spielstand
  // und die Torschützen ohne Neuladen mitverfolgen. Endet das Spiel, stoppt das Polling.
  // Nur im sichtbaren Tab (usePolling): Im Hintergrund pausiert das Nachladen, damit die
  // nutzungsbasiert abgerechnete Datenbank in ruhigen Phasen schlafen kann.
  // Laufen die Liga-Streams (Spieltag-Abend), wird ebenfalls nachgeladen – so taucht
  // ein frisch angepfiffenes Spiel samt Live-Infos unter dem Stream von selbst auf.
  const leagueStreamsOn = !!(leagueStreams?.active && (leagueStreams.field1?.trim() || leagueStreams.field2?.trim()));
  usePolling(fetchData, 15_000, { enabled: hasLiveMatch || leagueStreamsOn, immediate: false });

  // Beim Zurückkehren zum Tab den aktuellen Stand holen – höchstens alle 30 s
  // (ein Klick in den Stream und zurück löst sonst jedes Mal 7 Anfragen aus).
  const lastFocusFetch = useRef(0);
  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastFocusFetch.current < 30_000) return;
      lastFocusFetch.current = Date.now();
      fetchData();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchData]);

  // Anonyme Besucherzählung: nur echte Website-Besucher melden, nicht das
  // Backoffice oder den Ergebniszettel. Speist die Live-Anzeige im Backend.
  const isPublicPath =
    !currentPath.startsWith('/admin') && !currentPath.startsWith('/ergebniszettel') && !currentPath.startsWith('/chat');
  useEffect(() => {
    if (!isPublicPath) return;
    return startPresence();
  }, [isPublicPath]);

  useEffect(() => {
    setUnauthorizedHandler(() => setSessionUser(null));

    fetchData();
    apiFetch<{ isAdmin: boolean; user: SessionUser | null }>('/api/auth/session')
      .then((data) => setSessionUser(data.user))
      .catch(() => setSessionUser(null))
      .finally(() => setSessionChecked(true));
    apiFetch<EventArchive>('/api/twitch?resource=event')
      .then((data) => setEventArchive(data))
      .catch(() => setEventArchive(null));
    apiFetch<HighlightsConfig>('/api/twitch?resource=highlights')
      .then((data) =>
        setHighlights({
          items: Array.isArray(data?.items) ? data.items : [],
          albums: Array.isArray(data?.albums) ? data.albums : [],
        })
      )
      .catch(() => {
        /* noch nichts gepflegt – Bereich bleibt leer/unsichtbar */
      });

    const handlePopState = () => {
      const path = window.location.pathname;
      // Zurück/Vor auf eine ANDERE Seite: dorthin scrollen, wo man dort war.
      // (Schließt „Zurück" nur ein Fenster/Overlay, bleibt die Seite gleich.)
      if (path !== shownPath.current) {
        const y = savedScroll();
        if (y !== null) restoreScroll(y);
      }
      shownPath.current = path;
      setCurrentPath(path);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [fetchData]);

  // Event-Daten regelmäßig nachladen, damit Live-Ergebnisse/Status ohne
  // Neuladen erscheinen (Tabelle, Torschützen, Live-Anzeige).
  // Nur im sichtbaren Tab (usePolling); ohne laufendes Spiel reicht ein längerer Takt.
  usePolling(
    () => {
      const seq = ++eventSeq.current;
      apiFetch<EventArchive>('/api/twitch?resource=event')
        .then((data) => seq === eventSeq.current && setEventArchive(data))
        .catch(() => {});
    },
    eventHasLive ? 8_000 : streams?.active ? 10_000 : hasLiveMatch ? 20_000 : 60_000,
    // Ohne aktives Testspiel gibt es nichts nachzuladen (kein Dauer-Abfragen).
    { immediate: false, enabled: !!activeEvent },
  );

  // App-Identität je nach Bereich umschalten: unter /chat ist es die eigene
  // „Hero Team"-App (eigenes Manifest, eigenes Symbol, startet direkt im Chat),
  // sonst die Hauptseite „Hero League". Wichtig fürs Installieren:
  //  • Android/Chrome liest das Manifest (eigenes `id` → getrennte App).
  //  • iPhone/iPad liest apple-touch-icon + Titel aus dem <head> im Moment des
  //    „Zum Home-Bildschirm". Deshalb hier dynamisch mitsetzen, damit die
  //    Team-App auf dem iPhone ihr eigenes Symbol und ihren eigenen Namen bekommt.
  useEffect(() => {
    const inChat = currentPath.startsWith('/chat');
    const setAttr = (selector: string, attr: string, value: string) => {
      const el = document.querySelector(selector);
      if (el) el.setAttribute(attr, value);
    };
    setAttr('link[rel="manifest"]', 'href', inChat ? '/chat.webmanifest' : '/manifest.webmanifest');
    setAttr('link[rel="apple-touch-icon"]', 'href', inChat ? '/assets/chat-apple-touch-icon.png' : '/assets/apple-touch-icon.png');
    setAttr('meta[name="apple-mobile-web-app-title"]', 'content', inChat ? 'Hero Team' : 'Hero League');
    setAttr('meta[name="theme-color"]', 'content', inChat ? '#070d0c' : '#060E0F');
  }, [currentPath]);

  // Admin-Vorschau „Starting Five": nur Super-Admins. Alle anderen landen auf der
  // Startseite; die Adresse wird nicht von Suchmaschinen aufgenommen.
  const onStartingFive = (currentPath.replace(/\/+$/, '') || '/') === '/starting-five';
  const showStartingFive = onStartingFive && isSuperadmin;
  useEffect(() => {
    if (onStartingFive && sessionChecked && !isSuperadmin) navigateTo('/');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onStartingFive, sessionChecked, isSuperadmin]);
  useEffect(() => {
    if (!onStartingFive) return;
    const existing = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const meta = existing ?? document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'robots' }));
    const before = existing?.content;
    meta.content = 'noindex, nofollow';
    return () => {
      if (existing) existing.content = before ?? '';
      else meta.remove();
    };
  }, [onStartingFive]);

  // Team-Mitglieder haben kein Backoffice: Wer als team_member auf /admin landet
  // (z.B. nach dem Login über die Anmeldemaske dort), wird auf die normale
  // Startseite geschickt – von dort geht es über das Hamburger-Menü in die
  // Team-App. Andere Rollen (Super-Admin, Spiel-Admin, Schiri) bleiben.
  useEffect(() => {
    if (isAdmin && !canAccessBackoffice && currentPath === '/admin') navigateTo('/');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTeamMember, isReferee, currentPath]);

  // Deep-Link aus einer Handy-Benachrichtigung: /admin?open=ticket&id=… bzw.
  // …?open=task&id=… → das Ticket/die Aufgabe direkt als Fenster öffnen. Danach
  // die URL säubern, damit ein Neuladen nicht erneut öffnet. (Chat-Deep-Links
  // laufen über /chat?c=… und werden dort direkt geöffnet.)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const open = params.get('open');
    const id = params.get('id');
    if ((open === 'ticket' || open === 'task') && id) {
      setDeepOpen({ type: open, id });
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [currentPath]);

  // Merkt sich, ob innerhalb der App navigiert wurde (für „Zurück").
  const navigatedInApp = useRef(false);
  // Pfad der gerade gezeigten Seite – damit „Zurück" Seitenwechsel von
  // geschlossenen Fenstern/Overlays (gleicher Pfad) unterscheiden kann.
  const shownPath = useRef(window.location.pathname);

  const navigateTo = (path: string, opts?: { keepScroll?: boolean }) => {
    rememberScroll(); // Stelle der bisherigen Seite merken – „Zurück" landet wieder dort
    window.history.pushState({}, '', path);
    shownPath.current = window.location.pathname;
    navigatedInApp.current = true;
    setCurrentPath(path);
    // Neue Seite (z.B. Vereinsseite) immer oben starten – außer bei reinen
    // Reiter-Wechseln auf derselben Seite (z.B. Testspiel Tabelle↔Spielplan),
    // da soll die Scroll-Position erhalten bleiben.
    if (!opts?.keepScroll) window.scrollTo({ top: 0 });
  };

  // Ziel einer Benachrichtigung öffnen (Glocke): Chat → eigene Seite, Idee →
  // Ideen-Bereich der Team-App, Ticket/Aufgabe → Detail-Fenster direkt hier.
  const openNotificationTarget = (refType: 'ticket' | 'task' | 'conversation' | 'idea', refId: string) => {
    if (refType === 'conversation') navigateTo(`/chat?c=${encodeURIComponent(refId)}`);
    else if (refType === 'idea') navigateTo(`/chat?tab=ideen&openIdea=${encodeURIComponent(refId)}`);
    else setDeepOpen({ type: refType, id: refId });
  };

  // Zurück zur zuletzt besuchten Seite (statt fest zur Startseite). Wurde die
  // Seite direkt per Link geöffnet (keine In-App-Historie), geht es zur Startseite.
  const goBack = () => {
    if (navigatedInApp.current) window.history.back();
    else navigateTo('/');
  };

  const handleLogout = async () => {
    // Push-Abo dieses Geräts beenden (vor dem Abmelden – braucht die Sitzung),
    // sonst kämen Chat-Vorschauen auf einem weitergegebenen Handy weiter an.
    await Promise.race([disablePush().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Cookie ist ggf. schon abgelaufen – lokal trotzdem abmelden
    }
    setSessionUser(null);
  };

  // Fehler aus Admin-Aktionen sichtbar machen statt still zu schlucken
  const runAdminAction = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await fetchData();
      return true;
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Unbekannter Fehler');
      return false;
    }
  };

  // Abend-Aufstellungen laden (Schiedsrichtermodus).
  const fetchRoster = useCallback(async () => {
    try {
      setRoster(await apiFetch<RosterMap>('/api/twitch?resource=roster'));
    } catch {
      /* Aufstellung ist optional – Bereich bleibt leer */
    }
  }, []);

  // Bearbeiten-Modus nur für Admins – beim Abmelden automatisch verlassen.
  useEffect(() => {
    if (!canEditHighlights) setEditMode(false);
  }, [canEditHighlights]);

  // Score-Einstellungen einmalig laden.
  useEffect(() => {
    fetchScoring()
      .then(setScoring)
      .catch(() => {
        /* Defaults bleiben */
      })
      .finally(() => setScoringLoaded(true));
  }, []);

  // Getrackte Werte (nur veröffentlichte) der AKTIVEN Saison laden – reagiert auf
  // die Demo-Umschaltung, sodass die Website im Demo-Modus nur Demo-Tracking zeigt.
  useEffect(() => {
    const sid = currentSeason?.id;
    if (!sid) {
      setTrackingRows([]);
      return;
    }
    let alive = true;
    // Im Demo-Modus auch Entwürfe zeigen (ohne „Live schalten") – nur Demo-Saison.
    // Super-Admins bekommen zusätzlich die „Nur Super-Admins"-Vorschau – deshalb
    // nach dem Ein-/Ausloggen neu laden.
    fetchPublicStats(sid, demo.active)
      .then((r) => {
        if (!alive) return;
        setTrackingRows(Array.isArray(r.rows) ? r.rows : []);
        setStatsPreview(Array.isArray(r.preview) ? r.preview : []);
        setStatsFeatures(Array.isArray(r.features) ? r.features : []);
      })
      .catch(() => {
        /* keine Daten – Karten bleiben verborgen */
      })
      .finally(() => {
        if (alive) setTrackingLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [currentSeason?.id, demo.active, sessionUser?.role]);

  // HERO ONE: getrackte Werte der AUSGEWÄHLTEN Saison (aktuelle = trackingRows,
  // ältere Saisons werden bei Bedarf nachgeladen).
  const [pastSeasonRows, setPastSeasonRows] = useState<{ sid: string; rows: MatchPlayerStat[] } | null>(null);
  useEffect(() => {
    const sid = selectedSeason?.id;
    if (!sid || isCurrentSeasonSelected || activeTab !== 'heroone' || pastSeasonRows?.sid === sid) return;
    fetchPublicStats(sid)
      .then((r) => setPastSeasonRows({ sid, rows: r.rows }))
      .catch(() => setPastSeasonRows({ sid, rows: [] }));
  }, [selectedSeason?.id, isCurrentSeasonSelected, activeTab, pastSeasonRows?.sid]);
  const heroRows = isCurrentSeasonSelected
    ? trackingRows
    : pastSeasonRows?.sid === selectedSeason?.id
      ? pastSeasonRows.rows
      : [];

  // Spiele, für die es getrackte Werte gibt (→ Spielbericht anklickbar).
  const reportMatchIds = useMemo(() => new Set(trackingRows.map((r) => r.matchId)), [trackingRows]);

  // Spiele mit Video: auch ohne Statistik anklickbar (der Spielbericht zeigt dann das
  // Video). Solange die Videos nicht öffentlich sind, liefert die API die Liste nur an
  // Super-Admins – deshalb nach dem Ein-/Ausloggen neu laden.
  const [videoMatchIds, setVideoMatchIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let alive = true;
    fetch('/api/videos?list=ids', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { matchIds?: unknown } | null) => {
        if (!alive) return;
        const ids = Array.isArray(d?.matchIds) ? d.matchIds.filter((x): x is string => typeof x === 'string') : [];
        setVideoMatchIds(new Set(ids));
      })
      .catch(() => {
        /* keine Liste – nur Spiele mit Statistik bleiben anklickbar */
      });
    return () => {
      alive = false;
    };
  }, [sessionUser?.role]);
  // Anklickbar = veröffentlichte Statistik ODER Video.
  const openableMatchIds = useMemo(() => {
    const s = new Set(reportMatchIds);
    videoMatchIds.forEach((id) => s.add(id));
    return s;
  }, [reportMatchIds, videoMatchIds]);

  // Veröffentlichte Roh-Daten des gezeigten Testspiels laden (Event-Spielberichte).
  useEffect(() => {
    const evId = shownEvent?.id;
    if (!evId) {
      setEventTrackingRows([]);
      return;
    }
    fetchEventStats(evId)
      .then((r) => setEventTrackingRows(r.rows))
      .catch(() => setEventTrackingRows([]));
  }, [shownEvent?.id, eventHasLive, sessionUser?.role]);

  // Event-Spiele, für die es veröffentlichte Werte gibt (→ Spielbericht anklickbar).
  const eventReportMatchIds = useMemo(() => new Set(eventTrackingRows.map((r) => r.matchId)), [eventTrackingRows]);

  // Aufstellungen laden, sobald jemand angemeldet ist (für den Schiedsrichtermodus).
  useEffect(() => {
    if (sessionUser) fetchRoster();
  }, [sessionUser, fetchRoster]);

  // Abend-Aufstellung beim Zurückkehren in die App neu laden – Team-Manager
  // melden ihren Kader inzwischen selbst (/kader); so überschreibt der
  // Schiedsrichter nie mit einem veralteten Stand.
  useEffect(() => {
    if (!sessionUser) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchRoster();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [sessionUser, fetchRoster]);

  // Push-Abo lebendig halten: Sobald jemand angemeldet ist – und jedes Mal, wenn
  // die App wieder in den Vordergrund kommt – ein zuvor gewünschtes (aber vom
  // Browser evtl. verworfenes) Abo wiederherstellen und serverseitig auffrischen.
  // Best-effort – ohne Wunsch/Erlaubnis passiert nichts.
  // WICHTIG: Nur in der Team-App (/chat). Das Backend/die Hero-League-App legt
  // bewusst KEIN Push-Abo mehr an – so kommen dort keine Benachrichtigungen an.
  useEffect(() => {
    if (!sessionUser || !currentPath.startsWith('/chat')) return;
    const beat = () => {
      if (document.visibilityState === 'visible') syncPush().catch(() => {});
    };
    beat();
    document.addEventListener('visibilitychange', beat);
    return () => document.removeEventListener('visibilitychange', beat);
  }, [sessionUser, currentPath]);

  // Highlights speichern (optimistisch): erst lokal setzen, dann serverseitig
  // schützen lassen. Schlägt das Speichern fehl, wird zurückgerollt.
  const persistHighlights = async (next: HighlightsConfig) => {
    const previous = highlights;
    setHighlights(next);
    try {
      const saved = await apiFetch<HighlightsConfig>('/api/twitch?resource=highlights', {
        method: 'POST',
        body: JSON.stringify(next),
      });
      setHighlights({
        items: Array.isArray(saved?.items) ? saved.items : [],
        albums: Array.isArray(saved?.albums) ? saved.albums : [],
      });
    } catch (err) {
      setHighlights(previous);
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern der Highlights.');
    }
  };

  // Menüpunkt „Highlights“ zeigen, sobald Medien/Ordner vorhanden sind – Admins
  // sehen ihn immer (auch leer), um die Galerie pflegen zu können.
  const hasHighlights = highlights.items.length > 0 || highlights.albums.length > 0 || canEditHighlights;

  const handleUpdateMatchScore = (
    matchId: string,
    homeScore: number | null,
    awayScore: number | null,
    status: 'geplant' | 'live' | 'beendet',
    scorers?: Scorer[],
    absentees?: Absence[],
    bestPlayers?: BestPlayer[],
    goalkeepers?: Goalkeeper[]
  ) =>
    runAdminAction(() =>
      apiFetch(`/api/matches/${matchId}`, {
        method: 'PUT',
        body: JSON.stringify({ homeScore, awayScore, status, scorers, absentees, bestPlayers, goalkeepers }),
      })
    );

  const handleUpdateMatchMeta = (
    matchId: string,
    data: { matchday: number; date: string; time: string; homeTeamId: string; awayTeamId: string; venue: string }
  ) =>
    runAdminAction(() =>
      apiFetch(`/api/matches/${matchId}`, { method: 'PUT', body: JSON.stringify(data) })
    );

  // Anstoßzeiten eines Spieltags neu setzen (8 Min Spiel + 3 Min Pause).
  const handleRetimeMatchday = (changes: { id: string; time: string }[]) =>
    runAdminAction(async () => {
      for (const c of changes) {
        await apiFetch(`/api/matches/${c.id}`, { method: 'PUT', body: JSON.stringify({ time: c.time }) });
      }
    });

  // Spontane Spielplan-Umstellung (Backend → Spielplan aus Tabelle): Anstoß,
  // Feld, Heim/Gast und Zeitfenster der bestehenden Spiele setzen.
  const handleApplySchedule = (changes: { id: string; time: string; field: number; homeTeamId: string; awayTeamId: string; slot: number }[]) =>
    runAdminAction(async () => {
      for (const c of changes) {
        await apiFetch(`/api/matches/${c.id}`, {
          method: 'PUT',
          body: JSON.stringify({ time: c.time, field: c.field, homeTeamId: c.homeTeamId, awayTeamId: c.awayTeamId, slot: c.slot }),
        });
      }
    });

  // Aufstellung (Anwesende + Torwart + Spieldauer) für einen Spieltag speichern.
  const handleSaveRoster = (
    seasonId: string,
    matchday: number,
    minutes: number,
    teams: EveningRoster['teams'],
    numbers?: Record<string, Record<string, number | null>>
  ) =>
    runAdminAction(async () => {
      await apiFetch('/api/twitch?resource=roster', {
        method: 'POST',
        body: JSON.stringify({ seasonId, matchday, minutes, teams, numbers }),
      });
      await fetchRoster();
    });

  // Generisches Spiel-Update für den Schiedsrichtermodus (Ergebnis, Status,
  // Torschützen, Torwart, bester Spieler, Spieldauer). Speichert sofort.
  const handleRefereeUpdateMatch = (matchId: string, patch: Partial<Match>) =>
    runAdminAction(() => apiFetch(`/api/matches/${matchId}`, { method: 'PUT', body: JSON.stringify(patch) }));

  // Event-Archiv neu laden (für den Schiedsrichter-Refresh, damit parallele
  // Änderungen am zweiten Feld erscheinen).
  const refetchEventArchive = async () => {
    const seq = ++eventSeq.current;
    try {
      const data = await apiFetch<EventArchive>('/api/twitch?resource=event');
      if (seq === eventSeq.current) setEventArchive(data);
    } catch {
      /* egal – bleibt beim letzten Stand */
    }
  };

  // Schiedsrichter: ein EINZELNES Event-Spiel aktualisieren (live, Tore, Abpfiff).
  const handleRefereeUpdateEventMatch = async (matchId: string, patch: RefereeMatchPatch): Promise<boolean> => {
    if (!shownEvent) return false;
    try {
      const updated = await saveEventMatch(shownEvent.id, matchId, patch);
      eventSeq.current++; // ältere, noch laufende Abrufe verwerfen
      setEventArchive(updated);
      return true;
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
      return false;
    }
  };

  // Schiedsrichter: Anwesenheit + Spieldauer fürs Testspiel setzen (wirkt auch
  // im Statistik-Center, weil beide dieselben Event-Abwesenden lesen).
  const handleRefereeEventAttendance = async (minutes: number, teams: EveningRoster['teams']): Promise<boolean> => {
    if (!shownEvent) return false;
    try {
      const updated = await saveEventAttendance(shownEvent.id, teams, minutes);
      eventSeq.current++;
      setEventArchive(updated);
      return true;
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
      return false;
    }
  };

  const handleAddTeam = (newTeam: Omit<Team, 'id'>) =>
    runAdminAction(() => apiFetch('/api/teams', { method: 'POST', body: JSON.stringify(newTeam) }));

  const handleEditTeam = (teamId: string, updatedData: Partial<Team>) =>
    runAdminAction(() =>
      apiFetch(`/api/teams/${teamId}`, { method: 'PUT', body: JSON.stringify(updatedData) })
    );

  const handleDeleteTeam = (teamId: string) =>
    runAdminAction(() => apiFetch(`/api/teams/${teamId}`, { method: 'DELETE' }));

  // Spieler, den man im Tracking Center spontan anlegt, auch in den echten Kader
  // aufnehmen – damit öffentlicher Kader, Schiedsrichter-Modus und Tracking
  // zusammenpassen. Event → Event-Kader, Liga → Vereins-Spielerliste.
  const handleTrackingAddPlayer = useCallback(
    async (opts: { eventId: string | null; teamKey: string; name: string }) => {
      const name = opts.name.trim();
      if (!name) return;
      const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
      if (opts.eventId) {
        const arch = eventArchive;
        const ev = arch?.events.find((e) => e.id === opts.eventId);
        if (!arch || !ev) return;
        const teamName = opts.teamKey;
        const leagueTeam = teams.find((t) => norm(t.name) === norm(teamName));
        const existing = ev.rosters?.find((r) => norm(r.team) === norm(teamName))?.players ?? leagueTeam?.spielerliste ?? [];
        if (existing.some((p) => norm(p.name) === norm(name))) return;
        const players = [...existing.map((p) => ({ ...p })), { name }];
        const rosters = [...(ev.rosters ?? []).filter((r) => norm(r.team) !== norm(teamName)), { team: teamName, players }];
        const nextArch = { ...arch, events: arch.events.map((e) => (e.id === ev.id ? { ...ev, rosters } : e)) };
        setEventArchive(nextArch);
        try {
          await apiFetch('/api/twitch?resource=event', { method: 'POST', body: JSON.stringify(nextArch) });
        } catch {
          /* lokal ist es schon aktualisiert; nächster Poll gleicht ab */
        }
      } else {
        const team = teams.find((t) => t.id === opts.teamKey) ?? teams.find((t) => norm(t.name) === norm(opts.teamKey));
        if (!team) return;
        if ((team.spielerliste ?? []).some((p) => norm(p.name) === norm(name))) return;
        // Schmaler Server-Weg: hängt NUR den Namen an den echten Kader an – dafür
        // reicht das Recht „Statistics Center" (kein Super-Admin nötig).
        await runAdminAction(() =>
          apiFetch(`/api/teams/${encodeURIComponent(team.id)}`, { method: 'PUT', body: JSON.stringify({ addPlayer: { name } }) })
        );
      }
    },
    [eventArchive, teams]
  );

  const handleAddMatch = (data: {
    matchday: number;
    homeTeamId: string;
    awayTeamId: string;
    date: string;
    time: string;
    venue: string;
  }) => runAdminAction(() => apiFetch('/api/matches', { method: 'POST', body: JSON.stringify(data) }));

  const handleDeleteMatch = (matchId: string) =>
    runAdminAction(() => apiFetch(`/api/matches/${matchId}`, { method: 'DELETE' }));

  const handleStartSeason = async (label: string) => {
    const ok = await runAdminAction(() =>
      apiFetch('/api/seasons', { method: 'POST', body: JSON.stringify({ label }) })
    );
    if (ok) setSelectedSeasonId(null); // auf die neue aktive Saison springen
    return ok;
  };

  // --- Mehr-Saison-System: Entwurf-Saison vorbereiten & veröffentlichen -------
  const handleCreateDraftSeason = (label: string) =>
    runAdminAction(() => apiFetch('/api/seasons', { method: 'POST', body: JSON.stringify({ label, draft: true }) }));
  const handlePublishSeason = async (id: string) => {
    const ok = await runAdminAction(() =>
      apiFetch('/api/seasons', { method: 'POST', body: JSON.stringify({ action: 'publishSeason', id }) })
    );
    if (ok) setSelectedSeasonId(null); // auf die neu veröffentlichte (aktive) Saison springen
    return ok;
  };
  const handleDeleteDraftSeason = (id: string) =>
    runAdminAction(() => apiFetch('/api/seasons', { method: 'POST', body: JSON.stringify({ action: 'deleteDraftSeason', id }) }));
  const handleRenameSeason = (id: string, label: string) =>
    runAdminAction(() => apiFetch('/api/seasons', { method: 'POST', body: JSON.stringify({ action: 'renameSeason', id, label }) }));
  const handleSetCurrentSeason = async (id: string) => {
    const ok = await runAdminAction(() =>
      apiFetch('/api/seasons', { method: 'POST', body: JSON.stringify({ action: 'setCurrentSeason', id }) })
    );
    if (ok) setSelectedSeasonId(null);
    return ok;
  };
  const handleCopySeasonTeams = (fromSeasonId: string, toSeasonId: string) =>
    runAdminAction(() => apiFetch('/api/teams', { method: 'POST', body: JSON.stringify({ action: 'copyToSeason', fromSeasonId, toSeasonId }) }));

  // Demo an-/ausschalten: legt die Zufalls-Kopie an bzw. entfernt sie wieder.
  const handleToggleDemo = async () => {
    const action = demo.active ? 'demoDeactivate' : 'demoActivate';
    const ok = await runAdminAction(() =>
      apiFetch('/api/seasons', { method: 'POST', body: JSON.stringify({ action }) })
    );
    if (ok) setSelectedSeasonId(null); // im Demo-Modus die Demo-Saison zeigen
    return ok;
  };

  // Vereinsseite öffnen; mit playerName direkt das Spieler-Detail (teilbare URL).
  const openTeamDetail = (teamId: string, playerName?: string) =>
    navigateTo(
      playerName
        ? `/verein/${encodeURIComponent(teamId)}/spieler/${encodeURIComponent(playerName)}`
        : `/verein/${encodeURIComponent(teamId)}`
    );

  const goToTab = (tab: ActiveTab) => {
    navigateTo(TAB_PATHS[tab]);
  };

  // Aus der Story-Ansicht heraus direkt in den ganzen Ordner (Galerie) springen.
  const openHighlightsAlbum = (albumId: string) => {
    setHighlightsAlbumId(albumId);
    goToTab('highlights');
  };

  // Aus der Suche zu einem bestimmten Spieltag im Spielplan springen.
  const [spielplanMatchday, setSpielplanMatchday] = useState<number | null>(null);
  const goToMatchday = (matchday: number) => {
    setSpielplanMatchday(matchday);
    goToTab('spielplan');
  };

  // Bottom-Dock (Handy-Modus). onEventPage = gerade die Testspiel-Seite offen.
  const renderMobileDock = (onEventPage = false) =>
    mobileMode ? (
      <MobileDock
        activeTab={activeTab}
        onNavigate={goToTab}
        hasHighlights={hasHighlights}
        eventActive={!!activeEvent}
        eventTitle={activeEvent?.title}
        onOpenEvent={() => navigateTo('/testspiel')}
        onEventPage={onEventPage}
      />
    ) : null;

  if (isLoading) {
    return (
      <div className="min-h-screen bg-brand-dark text-white flex items-center justify-center font-sans">
        <img src="/assets/hero-league-logo.png" alt="Hero League" className="h-24 w-auto" />
      </div>
    );
  }

  // Handy-Stream-Deck (/deck): Szenen & Ton beider OBS vom Handy – nur Super-Admins.
  if (/^\/deck(\/|$)/i.test(currentPath)) {
    if (!sessionChecked) return <div className="min-h-screen bg-[#05090A]" />;
    if (!sessionUser) {
      return (
        <div
          className="min-h-screen text-hl-text font-sans flex flex-col items-center justify-center p-6"
          style={{ paddingTop: 'calc(env(safe-area-inset-top) + 1.5rem)' }}
        >
          <PageBackground page="default" />
          <AdminLogin onLoginSuccess={(user) => setSessionUser(user)} />
        </div>
      );
    }
    if (!isSuperadmin) {
      return (
        <div className="min-h-screen bg-[#05090A] text-white font-sans flex flex-col items-center justify-center gap-4 p-6 text-center">
          <p className="font-bold">Das Stream-Deck ist nur für Super-Admins.</p>
          <button onClick={() => navigateTo('/')} className="text-sm uppercase tracking-wider font-bold text-hl-mute cursor-pointer">
            Zur Website
          </button>
        </div>
      );
    }
    return <StreamDeck onExit={() => navigateTo('/')} />;
  }

  // Fester Einstiegs-Link für Schiedsrichter: <website>/schiedsrichter.
  // Nicht eingeloggt ⇒ Login-Maske; eingeloggt mit Spiel-Rechten ⇒ Modus (unten).
  // Groß-/Kleinschreibung egal: /schiedsrichter, /Schiedsrichter, /SCHIRI-URL …
  const onRefereePath = /^\/schiedsrichter(\/|$)/i.test(currentPath) || /^\/schiri(\/|$)/i.test(currentPath);
  if (onRefereePath && !sessionUser) {
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col justify-between">
        <PageBackground page="default" />
        <header
          className="border-b border-white/[.07] bg-[rgba(7,10,8,.72)] backdrop-blur-xl px-6 py-4"
          style={{ paddingTop: 'calc(env(safe-area-inset-top) + 1rem)' }}
        >
          <div className="max-w-7xl mx-auto flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <img src="/assets/hero-league-logo.png" alt="Hero League" className="h-9 w-auto" />
              <span className="font-sans font-semibold text-[11px] tracking-[2px] text-hl-dim uppercase">Schiedsrichter</span>
            </div>
            <button
              onClick={() => navigateTo('/')}
              className="flex items-center space-x-1 text-xs text-hl-mute hover:text-white transition-colors uppercase tracking-wider font-semibold font-sans cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Zurück zur Website</span>
            </button>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <AdminLogin onLoginSuccess={(user) => setSessionUser(user)} />
        </main>
      </div>
    );
  }

  // Schiedsrichtermodus ist eine echte Route (/schiedsrichter): Schiedsrichter und
  // Match-Admins gelangen über das Hamburger-Menü rein und können jederzeit zurück
  // zur normalen Website. Weil es in der URL steckt, bleibt man beim Aktualisieren
  // / Runterziehen im Modus (kein Sprung zur Startseite mehr).
  if (sessionUser && onRefereePath && (isReferee || canManageMatches)) {
    return (
      <RefereeMode
        user={sessionUser}
        teams={visibleTeams}
        matches={currentSeasonMatches}
        seasonId={currentSeason?.id ?? ''}
        roster={roster}
        onUpdateMatch={handleRefereeUpdateMatch}
        onSaveRoster={handleSaveRoster}
        onRefresh={async () => { await fetchData(); await refetchEventArchive(); }}
        onLogout={handleLogout}
        onExit={() => navigateTo('/')}
        eventTeams={shownEvent ? eventTeamsAsTeams(shownEvent, visibleTeams) : undefined}
        eventMatches={shownEvent ? eventMatchesAsMatches(shownEvent) : undefined}
        eventLabel={shownEvent?.title || 'Testspiel'}
        onUpdateEventMatch={handleRefereeUpdateEventMatch}
        onSaveEventAttendance={handleRefereeEventAttendance}
      />
    );
  }

  // ROUTE: /impressum, /datenschutz & /teilnahmebedingungen – rechtliche Pflichtseiten
  if (currentPath === '/impressum' || currentPath === '/datenschutz' || currentPath === '/teilnahmebedingungen') {
    const kind = currentPath === '/impressum' ? 'impressum' : currentPath === '/teilnahmebedingungen' ? 'teilnahme' : 'datenschutz';
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col">
        <PageBackground page="default" />
        <Navbar
          activeTab={activeTab}
          setActiveTab={goToTab}
          isAdmin={isAdmin}
          canAccessBackoffice={canAccessBackoffice}
          onLogout={handleLogout}
          onOpenLogin={() => navigateTo('/admin')}
          onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
          onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
          demoActive={demo.active}
          seasonLabel={selectedSeasonName}
          seasonNumber={currentSeasonNumber}
          hasLiveMatch={hasLiveMatch}
          eventActive={!!activeEvent}
          eventTitle={activeEvent?.title}
          onOpenEvent={() => navigateTo('/testspiel')}
          hasHighlights={hasHighlights}
          mobileMode={mobileMode}
          onToggleMobileMode={toggleMobileMode}
          teams={currentSeasonTeams}
          matches={currentSeasonMatches}
          onSelectTeam={openTeamDetail}
          onGoToMatchday={goToMatchday}
          albums={highlights.albums}
          onOpenAlbum={openHighlightsAlbum}
        />
        <main className="flex-1">
          <LegalPage kind={kind} onBack={goBack} />
        </main>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </div>
    );
  }

  // ROUTE: /wertungen – öffentliche Auszeichnungen aus getrackten Daten
  if (currentPath.startsWith('/wertungen')) {
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col overflow-x-clip">
        <PageBackground page="heroone" />
        {renderMobileDock()}
        <Navbar
          activeTab={activeTab}
          setActiveTab={goToTab}
          isAdmin={isAdmin}
          canAccessBackoffice={canAccessBackoffice}
          onLogout={handleLogout}
          onOpenLogin={() => navigateTo('/admin')}
          onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
          onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
          demoActive={demo.active}
          seasonLabel={selectedSeasonName}
          seasonNumber={currentSeasonNumber}
          hasLiveMatch={hasLiveMatch}
          eventActive={!!activeEvent}
          eventTitle={activeEvent?.title}
          onOpenEvent={() => navigateTo('/testspiel')}
          hasHighlights={hasHighlights}
          mobileMode={mobileMode}
          onToggleMobileMode={toggleMobileMode}
          teams={currentSeasonTeams}
          matches={currentSeasonMatches}
          onSelectTeam={openTeamDetail}
          onGoToMatchday={goToMatchday}
          albums={highlights.albums}
          onOpenAlbum={openHighlightsAlbum}
        />
        <main className="flex-1">
          <WertungenPage
            rows={trackingRows}
            cfg={scoring}
            teams={visibleTeams}
            matches={currentSeasonMatches}
            seasonLabel={selectedSeasonName}
            onBack={goBack}
            onSelectPlayer={(teamId, name) =>
              navigateTo(`/verein/${encodeURIComponent(teamId)}/spieler/${encodeURIComponent(name)}`)
            }
          />
        </main>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </div>
    );
  }

  // ROUTE: /streams – beide Twitch-Felder untereinander, je eigener Ton-Schalter
  if (currentPath.startsWith('/streams')) {
    const streamFocus = Number(new URLSearchParams(window.location.search).get('feld')) || undefined;
    const anyStreams = !!(streams?.active && (streams.field1?.trim() || streams.field2?.trim()))
      || !!(leagueStreams?.active && (leagueStreams.field1?.trim() || leagueStreams.field2?.trim()));
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col overflow-x-clip">
        <PageBackground page="heroone" />
        {renderMobileDock()}
        <Navbar
          activeTab={activeTab}
          setActiveTab={goToTab}
          isAdmin={isAdmin}
          canAccessBackoffice={canAccessBackoffice}
          onLogout={handleLogout}
          onOpenLogin={() => navigateTo('/admin')}
          onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
          onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
          demoActive={demo.active}
          seasonLabel={selectedSeasonName}
          seasonNumber={currentSeasonNumber}
          hasLiveMatch={hasLiveMatch}
          eventActive={!!activeEvent}
          eventTitle={activeEvent?.title}
          onOpenEvent={() => navigateTo('/testspiel')}
          hasHighlights={hasHighlights}
          mobileMode={mobileMode}
          onToggleMobileMode={toggleMobileMode}
          teams={currentSeasonTeams}
          matches={currentSeasonMatches}
          onSelectTeam={openTeamDetail}
          onGoToMatchday={goToMatchday}
          albums={highlights.albums}
          onOpenAlbum={openHighlightsAlbum}
        />
        <main className="flex-1">
          <div className="max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 pt-4">
            <button onClick={goBack} className="inline-flex items-center gap-1.5 text-xs font-sans font-bold uppercase tracking-wider text-hl-mute hover:text-white cursor-pointer active:scale-95 transition-all">
              <ArrowLeft className="w-3.5 h-3.5" /> Zurück
            </button>
          </div>
          <StreamStage streams={streams} event={activeEvent} mode="page" focusField={streamFocus} />
          <LeagueStreamStage
            streams={leagueStreams}
            matches={currentSeasonMatches}
            teams={leagueTeams}
            focusField={streamFocus}
            mode="page"
            onOpenMatch={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)}
            onSelectTeam={openTeamDetail}
            onOpenTable={() => goToTab('tabelle')}
          />
          {!anyStreams && (
            <div className="max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 py-16 text-center">
              <p className="text-hl-mute font-sans">Aktuell läuft kein Stream. Sobald es losgeht, siehst du hier beide Felder.</p>
            </div>
          )}
        </main>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </div>
    );
  }

  // ROUTE: /spiel/:id – öffentlicher Spielbericht (Einzelnoten aus getrackten Daten)
  if (currentPath.startsWith('/spiel/')) {
    const matchId = decodeURIComponent(currentPath.slice('/spiel/'.length).replace(/\/+$/, ''));
    const match = matches.find((m) => m.id === matchId) ?? null;
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col overflow-x-clip">
        <PageBackground page="tabelle" />
        {renderMobileDock()}
        <Navbar
          activeTab={activeTab}
          setActiveTab={goToTab}
          isAdmin={isAdmin}
          canAccessBackoffice={canAccessBackoffice}
          onLogout={handleLogout}
          onOpenLogin={() => navigateTo('/admin')}
          onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
          onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
          demoActive={demo.active}
          seasonLabel={selectedSeasonName}
          seasonNumber={currentSeasonNumber}
          hasLiveMatch={hasLiveMatch}
          eventActive={!!activeEvent}
          eventTitle={activeEvent?.title}
          onOpenEvent={() => navigateTo('/testspiel')}
          hasHighlights={hasHighlights}
          mobileMode={mobileMode}
          onToggleMobileMode={toggleMobileMode}
          teams={currentSeasonTeams}
          matches={currentSeasonMatches}
          onSelectTeam={openTeamDetail}
          onGoToMatchday={goToMatchday}
          albums={highlights.albums}
          onOpenAlbum={openHighlightsAlbum}
        />
        <main className="flex-1">
          {match ? (
            <SpielberichtPage
              match={match}
              matches={matches}
              teams={visibleTeams}
              rows={trackingRows}
              cfg={scoring}
              onBack={goBack}
              onSelectPlayer={(teamId, name) =>
                navigateTo(`/verein/${encodeURIComponent(teamId)}/spieler/${encodeURIComponent(name)}`)
              }
              onSelectTeam={openTeamDetail}
            />
          ) : (
            <div className="text-center py-24 space-y-4">
              <p className="text-hl-mute font-sans">Dieses Spiel gibt es nicht (mehr).</p>
              <button
                onClick={() => navigateTo('/')}
                className="inline-flex items-center gap-1.5 text-xs font-sans font-bold uppercase tracking-wider text-brand-accent-light hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Zurück zur Übersicht
              </button>
            </div>
          )}
        </main>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </div>
    );
  }

  // ROUTE: /verein/:id – öffentliche Vereins-Detailseite
  if (currentPath.startsWith('/verein/')) {
    // Pfad: /verein/<id>  oder  /verein/<id>/spieler/<name> (Spieler direkt geöffnet)
    const rest = currentPath.slice('/verein/'.length).replace(/\/+$/, '');
    const sepIdx = rest.indexOf('/spieler/');
    const teamId = decodeURIComponent(sepIdx >= 0 ? rest.slice(0, sepIdx) : rest);
    const initialPlayer = sepIdx >= 0 ? decodeURIComponent(rest.slice(sepIdx + '/spieler/'.length)) : undefined;
    const team = visibleTeams.find((t) => t.id === teamId);
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col overflow-x-clip">
        <PageBackground page="tabelle" teamColor={team?.logoColor} teamLogoUrl={team?.logoUrl} />
        {renderMobileDock()}
        <Navbar
          activeTab={activeTab}
          setActiveTab={goToTab}
          isAdmin={isAdmin}
          canAccessBackoffice={canAccessBackoffice}
          onLogout={handleLogout}
          onOpenLogin={() => navigateTo('/admin')}
          onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
          onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
          demoActive={demo.active}
          seasonLabel={selectedSeasonName}
          seasonNumber={currentSeasonNumber}
          hasLiveMatch={hasLiveMatch}
          eventActive={!!activeEvent}
          eventTitle={activeEvent?.title}
          onOpenEvent={() => navigateTo('/testspiel')}
          hasHighlights={hasHighlights}
          mobileMode={mobileMode}
          onToggleMobileMode={toggleMobileMode}
          teams={currentSeasonTeams}
          matches={currentSeasonMatches}
          onSelectTeam={openTeamDetail}
          onGoToMatchday={goToMatchday}
          albums={highlights.albums}
          onOpenAlbum={openHighlightsAlbum}
        />
        <main className="flex-1">
          {team ? (
            <TeamDetail
              team={team}
              teams={leagueTeams}
              matches={seasonMatches}
              players={players}
              seasonLabel={selectedSeasonName}
              initialPlayer={initialPlayer}
              onBack={goBack}
              onSelectTeam={openTeamDetail}
              trackingRows={trackingRows}
              trackingReady={trackingLoaded && scoringLoaded}
              scoringConfig={scoring}
              videoMatchIds={videoMatchIds}
              onOpenMatch={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)}
              onOpenPlayer={(name) => navigateTo(`/verein/${encodeURIComponent(teamId)}/spieler/${encodeURIComponent(name)}`)}
            />
          ) : (
            <div className="text-center py-24 space-y-4">
              <p className="text-hl-mute font-sans">Dieser Verein existiert nicht (mehr).</p>
              <button
                onClick={() => navigateTo('/')}
                className="inline-flex items-center gap-1.5 text-xs font-sans font-bold uppercase tracking-wider text-brand-accent-light hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Zurück zur Übersicht
              </button>
            </div>
          )}
        </main>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </div>
    );
  }

  // ROUTE: /season2 (auch /saison2) – Season-2-Landingpage mit verbindlicher Buchung.
  if (/^\/(season|saison)-?2\/?$/i.test(currentPath)) {
    return (
      <Season2Landing
        teams={currentSeasonTeams}
        matches={currentSeasonMatches}
        players={players}
        trackingRows={trackingRows}
        highlights={highlights}
        heroImages={heroImages}
        onNavigate={navigateTo}
      />
    );
  }

  // ROUTE: /partner-neu – zweite Partnerseite zum Vergleich (Taste-Skill), /partner bleibt unverändert.
  if (/^\/partner-neu\/?$/i.test(currentPath)) {
    return (
      <>
        <React.Suspense fallback={<div className="min-h-screen bg-[#FAF9F6]" />}>
          <PartnerLandingNeu highlights={highlights} onNavigate={navigateTo} />
        </React.Suspense>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </>
    );
  }

  // ROUTE: /partner (auch /partner-werden, /sponsoring) – Partnerprogramm-Landingpage.
  if (/^\/(partner|partner-werden|sponsoring)\/?$/i.test(currentPath)) {
    // Die neue Seite ist eine eigene HTML-Datei (public/partner.html). Hier landet nur noch, wer
    // innerhalb der App dorthin springt: dann die Datei richtig laden.
    if (PARTNER_SEITE_NEU) return <ZurPartnerseite />;
    return (
      <>
        <React.Suspense fallback={<div className="min-h-screen bg-[#050706]" />}>
          <PartnerLanding teams={currentSeasonTeams} matches={currentSeasonMatches} players={players} highlights={highlights} onNavigate={navigateTo} />
        </React.Suspense>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </>
    );
  }

  // ROUTE: /anmeldung – öffentliche, unverbindliche Season-2-Team-Anmeldung.
  if (currentPath.startsWith('/anmeldung')) {
    return <SeasonSignup onNavigate={navigateTo} />;
  }

  // ROUTE: /tippspiel – öffentliches Tippspiel (Ergebnis-Tipps + Rangliste).
  if (currentPath.startsWith('/tippspiel')) {
    return <TippspielPage matches={currentSeasonMatches} teams={leagueTeams} seasonLabel={currentSeasonName} onNavigate={navigateTo} />;
  }

  // ROUTE: /kader (auch /manager) – Team-Manager melden ihren Abend-Kader selbst
  // (Login per E-Mail-Code; die Adresse wird im Backend beim Team hinterlegt).
  if (currentPath.startsWith('/kader') || currentPath.startsWith('/manager')) {
    return <ManagerKader onNavigate={navigateTo} />;
  }

  // ROUTE: /scanner – Einlass-Scanner für Helfer (Link mit Schlüssel aus dem Backoffice).
  if (currentPath.startsWith('/scanner')) return <TicketScanner />;

  // ROUTE: /einchecken (auch /checkin) – Selbst-Check-in am Eingang über den
  // QR-Code auf dem Plakat. Optional ?e=<eventKey>; sonst die eine Veranstaltung,
  // bei der der Selbst-Check-in im Backend eingeschaltet ist.
  if (currentPath.startsWith('/einchecken') || currentPath.startsWith('/checkin')) {
    const key = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('e') || undefined : undefined;
    return <SelfCheckin onNavigate={navigateTo} eventKey={key} />;
  }

  // ROUTE: /tickets/<eventKey> – Zuschauer-Anmeldung einer bestimmten
  // Veranstaltung (Opening Night, Testspieltag, Spieltag …). Ohne Schlüssel
  // wird die erste offene Veranstaltung genommen.
  if (currentPath.startsWith('/tickets')) {
    const key = decodeURIComponent(currentPath.slice('/tickets'.length).replace(/^\/+/, '').replace(/\/+$/, ''));
    // Zurück führt dorthin, wo der Knopf steht: zum Testspieltag, wenn es DESSEN
    // Anmeldung ist – sonst zur Startseite. Früher stand dort immer
    // „Zum Testspieltag", auch bei der Opening Night.
    const fromTestspiel = !!key && key === activeEvent?.ticketKey;
    return (
      <EventTickets
        onNavigate={navigateTo}
        eventKey={key || undefined}
        backTo={fromTestspiel ? '/testspiel' : '/'}
        backLabel={fromTestspiel ? 'Zum Testspieltag' : 'Zur Startseite'}
      />
    );
  }

  // ROUTE: /testspiel/tickets – die Anmeldung DIESES Testspieltags. Der Schlüssel
  // kommt aus dem Event selbst (`ticketKey`); es wird NICHT mehr geraten, sonst
  // landet man beim falschen Event (z.B. Opening Night). Muss VOR /testspiel stehen.
  if (currentPath.startsWith('/testspiel/tickets')) {
    return (
      <EventTickets
        onNavigate={navigateTo}
        eventKey={activeEvent?.ticketKey || undefined}
        backTo="/testspiel"
        backLabel="Zum Testspieltag"
      />
    );
  }

  // ROUTE: /testspiel/spiel/:id – öffentlicher Event-Spielbericht (Einzelnoten aus
  // dem Event-Tracking; komplett isoliert von der Liga). Muss VOR /testspiel stehen.
  if (currentPath.startsWith('/testspiel/spiel/')) {
    const matchId = decodeURIComponent(currentPath.slice('/testspiel/spiel/'.length).replace(/\/+$/, ''));
    const evTeams = shownEvent ? eventTeamsAsTeams(shownEvent, visibleTeams) : [];
    const evMatch = shownEvent ? eventMatchesAsMatches(shownEvent).find((m) => m.id === matchId) ?? null : null;
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col overflow-x-clip">
        <PageBackground page="tabelle" />
        {renderMobileDock()}
        <Navbar
          activeTab={activeTab}
          setActiveTab={goToTab}
          isAdmin={isAdmin}
          canAccessBackoffice={canAccessBackoffice}
          onLogout={handleLogout}
          onOpenLogin={() => navigateTo('/admin')}
          onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
          onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
          demoActive={demo.active}
          seasonLabel={selectedSeasonName}
          seasonNumber={currentSeasonNumber}
          hasLiveMatch={hasLiveMatch}
          eventActive={!!activeEvent}
          eventTitle={activeEvent?.title}
          onOpenEvent={() => navigateTo('/testspiel')}
          hasHighlights={hasHighlights}
          mobileMode={mobileMode}
          onToggleMobileMode={toggleMobileMode}
          teams={currentSeasonTeams}
          matches={currentSeasonMatches}
          onSelectTeam={openTeamDetail}
          onGoToMatchday={goToMatchday}
          albums={highlights.albums}
          onOpenAlbum={openHighlightsAlbum}
        />
        <main className="flex-1">
          {evMatch ? (
            <SpielberichtPage
              match={evMatch}
              teams={evTeams}
              rows={eventTrackingRows}
              cfg={scoring}
              onBack={() => navigateTo('/testspiel')}
              onSelectPlayer={(teamId, name) => navigateTo(`/testspiel/team/${encodeURIComponent(teamId)}/spieler/${encodeURIComponent(name)}`)}
              onSelectTeam={(teamId) => navigateTo(`/testspiel/team/${encodeURIComponent(teamId)}`)}
            />
          ) : (
            <div className="text-center py-24 space-y-4">
              <p className="text-hl-mute font-sans">Dieses Testspiel-Spiel gibt es nicht (mehr) oder ist noch nicht veröffentlicht.</p>
              <button
                onClick={() => navigateTo('/testspiel')}
                className="inline-flex items-center gap-1.5 text-xs font-sans font-bold uppercase tracking-wider text-brand-accent-light hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Zurück zum Testspieltag
              </button>
            </div>
          )}
        </main>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </div>
    );
  }

  // ROUTE: /testspiel/team/:name – Event-Team-Seite (Kader, Einzelnoten, beste
  // Aufstellung – exakt wie die Liga-Vereinsseite, aber mit Event-Daten). Muss
  // VOR /testspiel stehen. Optional /spieler/:name für den direkt geöffneten Spieler.
  if (currentPath.startsWith('/testspiel/team/')) {
    const rest = currentPath.slice('/testspiel/team/'.length).replace(/\/+$/, '');
    const sepIdx = rest.indexOf('/spieler/');
    const teamName = decodeURIComponent(sepIdx >= 0 ? rest.slice(0, sepIdx) : rest);
    const initialPlayer = sepIdx >= 0 ? decodeURIComponent(rest.slice(sepIdx + '/spieler/'.length)) : undefined;
    const evTeams = shownEvent ? eventTeamsAsTeams(shownEvent, visibleTeams) : [];
    const evTeam = evTeams.find((t) => t.id === teamName) ?? null;
    const evMatches = shownEvent ? eventMatchesAsMatches(shownEvent) : [];
    const evPlayers = shownEvent ? eventPlayers(shownEvent, visibleTeams) : [];
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col overflow-x-clip">
        <PageBackground page="tabelle" teamColor={evTeam?.logoColor} teamLogoUrl={evTeam?.logoUrl} />
        {renderMobileDock()}
        <Navbar
          activeTab={activeTab}
          setActiveTab={goToTab}
          isAdmin={isAdmin}
          canAccessBackoffice={canAccessBackoffice}
          onLogout={handleLogout}
          onOpenLogin={() => navigateTo('/admin')}
          onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
          onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
          demoActive={demo.active}
          seasonLabel={selectedSeasonName}
          seasonNumber={currentSeasonNumber}
          hasLiveMatch={hasLiveMatch}
          eventActive={!!activeEvent}
          eventTitle={activeEvent?.title}
          onOpenEvent={() => navigateTo('/testspiel')}
          hasHighlights={hasHighlights}
          mobileMode={mobileMode}
          onToggleMobileMode={toggleMobileMode}
          teams={currentSeasonTeams}
          matches={currentSeasonMatches}
          onSelectTeam={openTeamDetail}
          onGoToMatchday={goToMatchday}
          albums={highlights.albums}
          onOpenAlbum={openHighlightsAlbum}
        />
        <main className="flex-1">
          {evTeam ? (
            <TeamDetail
              team={evTeam}
              teams={evTeams}
              matches={evMatches}
              players={evPlayers}
              seasonLabel={shownEvent?.title || 'Testspiel'}
              initialPlayer={initialPlayer}
              onBack={() => navigateTo('/testspiel')}
              onSelectTeam={(id) => navigateTo(`/testspiel/team/${encodeURIComponent(id)}`)}
              trackingRows={eventTrackingRows}
              scoringConfig={scoring}
              ignoreGamesCap
              onOpenMatch={(id) => navigateTo(`/testspiel/spiel/${encodeURIComponent(id)}`)}
              onOpenPlayer={(name) => navigateTo(`/testspiel/team/${encodeURIComponent(teamName)}/spieler/${encodeURIComponent(name)}`)}
            />
          ) : (
            <div className="text-center py-24 space-y-4">
              <p className="text-hl-mute font-sans">Dieses Testspiel-Team gibt es nicht (mehr).</p>
              <button
                onClick={() => navigateTo('/testspiel')}
                className="inline-flex items-center gap-1.5 text-xs font-sans font-bold uppercase tracking-wider text-brand-accent-light hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Zurück zum Testspieltag
              </button>
            </div>
          )}
        </main>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </div>
    );
  }

  // ROUTE: /testspiel-zettel – Ergebniszettel zum Ausdrucken (nur Admin)
  if (currentPath.startsWith('/testspiel-zettel')) {
    const printEvent = activeEvent ?? eventArchive?.events?.[(eventArchive.events?.length ?? 0) - 1] ?? null;
    if (canManageChannels && printEvent) {
      return <EventErgebniszettel event={printEvent} teams={visibleTeams} onBack={() => navigateTo('/testspiel')} />;
    }
    // Kein Admin / kein Event -> fällt auf die normale Event-Seite zurück
  }

  // ROUTE: /testspiel – Sonder-Event-Seite (zeigt das aktive Event; Admin darf das
  // zuletzt angelegte Event vorab prüfen, auch wenn keins aktiv ist)
  if (currentPath.startsWith('/testspiel')) {
    const previewEvent =
      activeEvent ?? (canManageChannels ? eventArchive?.events?.[(eventArchive.events?.length ?? 0) - 1] ?? null : null);
    const isPreviewOnly = !activeEvent && !!previewEvent;
    // Aktiver Reiter steckt im Pfad (/testspiel, /testspiel/spielplan, …), damit er
    // beim Aktualisieren und „Zurück" erhalten bleibt. Unbekannt ⇒ Tabelle.
    const rawEvTab = currentPath.slice('/testspiel'.length).replace(/^\/+|\/+$/g, '');
    const evTab: EventTab = (['tabelle', 'spielplan', 'statistiken', 'auszeichnungen'] as EventTab[]).includes(
      rawEvTab as EventTab
    )
      ? (rawEvTab as EventTab)
      : 'tabelle';
    return (
      <div className="min-h-screen bg-brand-dark text-hl-text font-sans flex flex-col">
        {renderMobileDock(true)}
        <Navbar
          activeTab={activeTab}
          setActiveTab={goToTab}
          isAdmin={isAdmin}
          canAccessBackoffice={canAccessBackoffice}
          onLogout={handleLogout}
          onOpenLogin={() => navigateTo('/admin')}
          onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
          onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
          demoActive={demo.active}
          seasonLabel={currentSeasonName}
          seasonNumber={currentSeasonNumber}
          hasLiveMatch={hasLiveMatch}
          eventActive={!!activeEvent}
          eventTitle={activeEvent?.title}
          onOpenEvent={() => navigateTo('/testspiel')}
          hasHighlights={hasHighlights}
          mobileMode={mobileMode}
          onToggleMobileMode={toggleMobileMode}
          teams={currentSeasonTeams}
          matches={currentSeasonMatches}
          onSelectTeam={openTeamDetail}
          onGoToMatchday={goToMatchday}
          albums={highlights.albums}
          onOpenAlbum={openHighlightsAlbum}
        />
        <main className="flex-1">
          {previewEvent ? (
            <>
              {isPreviewOnly && (
                <div className="max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 pt-4">
                  <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-2.5 text-xs font-sans text-yellow-200">
                    Vorschau: Dieses Event ist noch <strong>nicht aktiv</strong> und für Besucher unsichtbar. Im Backoffice
                    unter „Testspiel / Event" aktivieren.
                  </div>
                </div>
              )}
              <StreamStage streams={streams} event={previewEvent} mode="page" />
              <EventPage
                event={previewEvent}
                teams={visibleTeams}
                onBack={goBack}
                onSelectTeam={openTeamDetail}
                isAdmin={canManageChannels}
                onPrint={() => navigateTo('/testspiel-zettel')}
                reportMatchIds={eventReportMatchIds}
                onOpenReport={(id) => navigateTo(`/testspiel/spiel/${encodeURIComponent(id)}`)}
                onOpenEventTeam={(name) => navigateTo(`/testspiel/team/${encodeURIComponent(name)}`)}
                onOpenEventPlayer={(team, name) => navigateTo(`/testspiel/team/${encodeURIComponent(team)}/spieler/${encodeURIComponent(name)}`)}
                staffPreview={eventStaffPreview}
                trackingRows={eventTrackingRows}
                scoringConfig={scoring}
                tab={evTab}
                onSelectTab={(t) => navigateTo(t === 'tabelle' ? '/testspiel' : `/testspiel/${t}`, { keepScroll: true })}
                onOpenTickets={activeEvent?.ticketKey ? () => navigateTo(`/tickets/${encodeURIComponent(activeEvent.ticketKey!)}`) : undefined}
              />
            </>
          ) : (
            <div className="text-center py-24 space-y-4">
              <p className="text-hl-mute font-sans">Aktuell ist kein Testspiel aktiv.</p>
              <button
                onClick={() => navigateTo('/')}
                className="inline-flex items-center gap-1.5 text-xs font-sans font-bold uppercase tracking-wider text-brand-accent-light hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Zur Startseite
              </button>
            </div>
          )}
        </main>
        <Footer onNavigate={goToTab} onNavigatePath={navigateTo} />
      </div>
    );
  }

  // ROUTE: /chat – eigenständige „Team-App" (installierbar, Vollbild mit
  // unterer Tab-Leiste Chats · Aufgaben · Tickets). Ohne Login: Anmeldemaske.
  if (currentPath.startsWith('/chat')) {
    if (!isAdmin) {
      return (
        <div className="h-dvh flex flex-col bg-[#060E0F] text-hl-text">
          <div className="flex-1 flex items-center justify-center p-6">
            <AdminLogin onLoginSuccess={(user) => setSessionUser(user)} />
          </div>
        </div>
      );
    }
    // Schiedsrichter haben KEINEN Zugang zur Team-App (nur Website + Schiri-Modus).
    if (!canUseTeamApp) {
      return (
        <div className="h-screen flex flex-col items-center justify-center gap-4 bg-[#060E0F] text-hl-text p-6 text-center">
          <Shield className="w-10 h-10 text-brand-accent-light" />
          <h1 className="font-display font-black text-xl text-white uppercase tracking-tight">Kein Zugriff</h1>
          <p className="text-sm text-hl-mute max-w-xs">
            Die Team-App ist dem internen Team vorbehalten. Als Schiedsrichter nutzt du die Website und den Schiedsrichtermodus.
          </p>
          <button
            onClick={() => navigateTo('/')}
            className="mt-2 px-5 py-2.5 rounded-xl bg-brand-accent-light hover:bg-brand-accent text-white text-xs font-bold uppercase tracking-wider cursor-pointer"
          >
            Zur Website
          </button>
        </div>
      );
    }
    return (
      <ChatApp
        user={sessionUser!}
        currentUserId={sessionUser?.id ?? ''}
        canManageTickets={canManageTickets}
        isSuperadmin={isSuperadmin}
        initialConversationId={new URLSearchParams(window.location.search).get('c')}
        onBack={() => navigateTo(canAccessBackoffice ? '/admin' : '/')}
        onUpdateUser={(p) => setSessionUser((u) => (u ? { ...u, ...p } : u))}
        onGoWebsite={() => navigateTo('/')}
        onLogout={handleLogout}
      />
    );
  }

  // ROUTE: /tracking – Statistics Center (Erfassungs-Editor). Eigene, app-artige
  // Vollbildseite. Nur für Spiel-Admins/Super-Admins; ohne Login: Anmeldemaske.
  if (currentPath.startsWith('/tracking')) {
    if (!isAdmin) {
      return (
        <div className="h-dvh flex flex-col bg-[#060E0F] text-hl-text">
          <div className="flex-1 flex items-center justify-center p-6">
            <AdminLogin onLoginSuccess={(user) => setSessionUser(user)} />
          </div>
        </div>
      );
    }
    if (!canTrack) {
      return (
        <div className="h-screen flex flex-col items-center justify-center gap-4 bg-[#060E0F] text-hl-text p-6 text-center">
          <p className="text-hl-mute">Für das Statistics Center fehlt dir das Recht „Statistics Center (Tracking)".</p>
          <button
            onClick={() => navigateTo('/admin')}
            className="px-5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider bg-white/5 border border-white/10 hover:bg-white/10 cursor-pointer"
          >
            Zurück zum Backoffice
          </button>
        </div>
      );
    }
    return (
      <TrackingCenter
        teams={visibleTeams}
        matches={demo.active ? currentSeasonMatches : matches}
        seasons={demo.active && demoSeason ? [demoSeason] : visibleSeasons}
        roster={roster}
        eventArchive={eventArchive}
        activeSeasonId={currentSeason?.id ?? ''}
        demoActive={demo.active}
        onAddRosterPlayer={handleTrackingAddPlayer}
        onBack={() => navigateTo('/admin')}
      />
    );
  }

  // ROUTE: /admin – geschütztes Backoffice. Team-Mitglieder haben hier nichts zu
  // suchen (siehe Redirect-Effekt oben) – kurz nichts zeigen, bis er greift.
  if (currentPath === '/admin') {
    if (isAdmin && !canAccessBackoffice) return null;
    return (
      <div className="min-h-screen text-hl-text font-sans flex flex-col justify-between">
        <PageBackground page="default" />
        <header
          className="border-b border-white/[.07] bg-[rgba(7,10,8,.72)] backdrop-blur-xl px-6 py-4"
          style={{ paddingTop: 'calc(env(safe-area-inset-top) + 1rem)' }}
        >
          <div className="max-w-7xl mx-auto flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <img src="/assets/hero-league-logo.png" alt="Hero League" className="h-9 w-auto" />
              <span className="font-sans font-semibold text-[11px] tracking-[2px] text-hl-dim uppercase">Backoffice</span>
            </div>

            <button
              onClick={() => navigateTo('/')}
              className="flex items-center space-x-1 text-xs text-hl-mute hover:text-white transition-colors uppercase tracking-wider font-semibold font-sans cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Zurück zur Website</span>
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          {!isAdmin ? (
            <AdminLogin onLoginSuccess={(user) => setSessionUser(user)} />
          ) : (
            /* self-start: Backoffice IMMER oben ausrichten (nicht vertikal zentrieren),
               sonst wächst/springt der Abstand oben je nach Inhaltshöhe. */
            <div className="w-full max-w-7xl mx-auto space-y-8 py-4 self-start">
              <div className="hl-card p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center space-x-3">
                  {sessionUser ? (
                    <Avatar name={sessionUser.name || sessionUser.email || 'Admin'} url={sessionUser.avatarUrl} status={sessionUser.status} size={40} showStatus ring="#0b1210" />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-[rgba(67,229,160,.1)] flex items-center justify-center text-hl-green border border-[rgba(67,229,160,.2)]">
                      <Shield className="w-5 h-5" />
                    </div>
                  )}
                  <div>
                    <h2 className="font-display font-black text-lg text-white uppercase tracking-tight">
                      {isSuperadmin
                        ? 'Eingeloggt als Super-Admin'
                        : isReferee
                          ? 'Eingeloggt als Schiedsrichter'
                          : sessionUser?.role === 'team_member'
                            ? 'Eingeloggt als Team-Mitglied'
                            : 'Eingeloggt als Spiel-Admin'}
                    </h2>
                    <p className="text-xs text-hl-green-soft font-sans mt-0.5">
                      {sessionUser?.name || sessionUser?.email ? `${sessionUser?.name || sessionUser?.email} · ` : ''}
                      Aktive Saison: {currentSeasonName || '–'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => navigateTo('/chat')}
                    className="px-4 py-2 bg-brand-accent-light/10 border border-brand-accent-light/30 hover:bg-brand-accent-light/20 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 text-brand-accent-light cursor-pointer"
                    title="Team-App öffnen"
                  >
                    <img src="/assets/hero-league-logo.png" alt="Hero Team" className="w-5 h-5 rounded" />
                    <span>Team-App</span>
                  </button>
                  <button
                    onClick={handleLogout}
                    className="px-5 py-2 bg-[rgba(255,84,66,.15)] border border-[rgba(255,84,66,.3)] hover:bg-[rgba(255,84,66,.25)] rounded-xl text-xs font-bold uppercase transition-all flex items-center gap-1.5 text-hl-red-soft cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Abmelden</span>
                  </button>
                </div>
              </div>

              {/* Statistics Center: eigene große Seite zum Auswerten der Spieltage. */}
              {canTrack && (
                <button
                  onClick={() => navigateTo('/tracking')}
                  className="hl-card p-5 w-full flex items-center gap-4 text-left hover:border-brand-accent/40 transition-colors cursor-pointer group"
                >
                  <div className="w-12 h-12 rounded-2xl bg-brand-accent/15 border border-brand-accent/30 grid place-items-center text-brand-accent-light shrink-0">
                    <Trophy className="w-6 h-6" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-display font-black uppercase tracking-tight text-lg text-white">Statistics Center</div>
                    <div className="text-xs text-hl-mute mt-0.5">
                      Spieltag Sekunde für Sekunde auswerten · Noten, Quoten &amp; FIFA-Karten
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-hl-faint group-hover:text-brand-accent-light transition-colors shrink-0" />
                </button>
              )}

              {/* Backend als eigener Bereich: Übersicht (Dashboard) als Startseite,
                  darunter die Rubriken-Leiste (am Handy unten, am PC oben). */}
              <AccordionGroup
                searchable
                dashboard={
                  <AdminDashboard
                    teamsCount={visibleTeams.length}
                    matchesCount={currentSeasonMatches.length}
                    canSeeSponsors={canManagePartners}
                    canManageClubs={canManageClubs}
                    canSeeResults={canManageMatches}
                  />
                }
                categories={[
                  // Rubriken nach „Was will ich tun?“. Rubriken ohne sichtbaren Menüpunkt
                  // (fehlende Rechte) blendet die Seitenleiste automatisch aus.
                  { id: 'spieltag', label: 'Spieltag' },
                  { id: 'liga', label: 'Liga & Teams' },
                  { id: 'auszeichnungen', label: 'Auszeichnungen' },
                  { id: 'livestream', label: 'Livestream' },
                  { id: 'website', label: 'Website' },
                  { id: 'partner', label: 'Partner' },
                  { id: 'buchungen', label: 'Buchungen' },
                  { id: 'fans', label: 'Fans & Tippspiel' },
                  ...(canManageUsers ? [{ id: 'zugaenge', label: 'Zugänge' }] : []),
                ]}
              >
                <div className="space-y-4">
                  {canManageMatches && (
                    <>
                      <AccordionSection
                        id="results"
                        category="spieltag" order={1}
                        title="Ergebnisse & LIVE"
                        subtitle="Ergebnisse, Torschützen & Vorlagen zuweisen, Spiele LIVE stellen"
                        icon={<Sparkles className="w-5 h-5" />}
                      >
                        <Spielplan
                          teams={visibleTeams}
                          matches={currentSeasonMatches}
                          isAdmin={isAdmin}
                          onUpdateMatchScore={handleUpdateMatchScore}
                          onUpdateMatchMeta={handleUpdateMatchMeta}
                        />
                      </AccordionSection>

                      <AccordionSection
                        id="schedule"
                        category="spieltag" order={2}
                        title="Spielplan verwalten"
                        subtitle="Spiele anlegen oder löschen"
                        icon={<CalendarPlus className="w-5 h-5" />}
                      >
                        <MatchManager
                          teams={visibleTeams}
                          matches={currentSeasonMatches}
                          onAddMatch={handleAddMatch}
                          onDeleteMatch={handleDeleteMatch}
                          onRetimeMatchday={handleRetimeMatchday}
                          onApplySchedule={handleApplySchedule}
                        />
                      </AccordionSection>
                    </>
                  )}

                  {(canManageClubs || canManageSeason || canEditHomepage || canManagePartners || canManagePom || canManageChannels) && (
                    <AdminPanel
                      teams={visibleTeams}
                      matches={currentSeasonMatches}
                      currentSeasonLabel={currentSeasonName}
                      nextSeasonLabel={nextSeasonName}
                      seasons={seasons.filter((s) => s.id !== demo.seasonId)}
                      currentSeasonId={currentSeason?.id ?? ''}
                      isSuperadmin={isSuperadmin}
                      canManageClubs={canManageClubs}
                      canManageSeason={canManageSeason}
                      canEditHomepage={canEditHomepage}
                      canManagePartners={canManagePartners}
                      canManagePom={canManagePom}
                      canManageChannels={canManageChannels}
                      onAddTeam={handleAddTeam}
                      onEditTeam={handleEditTeam}
                      onDeleteTeam={handleDeleteTeam}
                      onStartSeason={handleStartSeason}
                      onCreateDraftSeason={handleCreateDraftSeason}
                      onPublishSeason={handlePublishSeason}
                      onSetCurrentSeason={handleSetCurrentSeason}
                      onRenameSeason={handleRenameSeason}
                      onDeleteDraftSeason={handleDeleteDraftSeason}
                      onCopySeasonTeams={handleCopySeasonTeams}
                      demoActive={demo.active}
                      onToggleDemo={handleToggleDemo}
                    />
                  )}

                  {canManageChannels && (
                    <AccordionSection
                      id="studio-regie"
                      category="livestream" order={1}
                      title="Live-Regie (Studio-Stream)"
                      subtitle="OBS-Overlay quer & hoch mit Partnern – Konfetti, Links & Einblendungen per Knopfdruck"
                      icon={<Clapperboard className="w-5 h-5" />}
                      accent="#FFC53D"
                    >
                      <StudioRegie />
                    </AccordionSection>
                  )}

                  {canManageChannels && (
                    <AccordionSection
                      id="obs-overlay"
                      category="livestream" order={2}
                      title="OBS-Einblendungen Feld 1 & 2"
                      subtitle="Spielfeld- & Schiri-Cam-Links je Feld, Auto-Replay, Vorschauen & Anleitung"
                      icon={<MonitorPlay className="w-5 h-5" />}
                      accent="#9147FF"
                    >
                      <ObsLinks />
                    </AccordionSection>
                  )}

                  {canManageChannels && (
                    <AccordionSection
                      id="streams"
                      category="livestream" order={4}
                      title="Live-Streams (Testspieltag)"
                      subtitle="Zwei Twitch-Kanäle (Feld 1 & 2) für die Startseite"
                      icon={<Twitch className="w-5 h-5" />}
                      accent="#9147FF"
                    >
                      <StreamAdmin variant="event" />
                    </AccordionSection>
                  )}

                  {canManageChannels && (
                    <AccordionSection
                      id="league-streams"
                      category="livestream" order={3}
                      title="Live-Streams (Liga)"
                      subtitle="Eigene Twitch-Kanäle für den echten Ligabetrieb (Feld 1 & 2)"
                      icon={<Twitch className="w-5 h-5" />}
                      accent="#9147FF"
                    >
                      <StreamAdmin variant="league" />
                    </AccordionSection>
                  )}

                  {canManageBookings && (
                    <>
                      <AccordionSection
                        id="season2-bookings"
                        category="buchungen" order={1}
                        title="Buchungen & Landingpage"
                        subtitle="Verbindliche Buchungen mit Kader & Logo · Rechnungen senden · Zahlung bestätigen · Vorregistrierte einladen · /season2 freigeben"
                        icon={<Trophy className="w-5 h-5" />}
                        accent="#2F5BFF"
                      >
                        <Season2BookingAdmin teams={visibleTeams} seasons={seasons.filter((s) => s.id !== demo.seasonId)} canEditClubs={canManageClubs} onTeamsChanged={fetchData} />
                      </AccordionSection>
                      <AccordionSection
                        id="season-signups"
                        category="buchungen" order={2}
                        title="Vorregistrierungen"
                        subtitle="Season 2 · oben zwischen Teams und einzelnen Spielern umschalten · Captains, Fenster, CSV"
                        icon={<Trophy className="w-5 h-5" />}
                        accent="#12A594"
                      >
                        <SignupAdmin />
                      </AccordionSection>
                    </>
                  )}

                  {canManagePartners && (
                    <AccordionSection
                        id="partner-requests"
                        category="partner" order={2}
                        title="Partneranfragen & /partner"
                        subtitle="„Partner werden“-Anfragen · /partner an- und ausschalten · Zahlen auf der Seite pflegen"
                        icon={<Handshake className="w-5 h-5" />}
                        accent="#F2C14E"
                      >
                        <PartnerAdmin />
                    </AccordionSection>
                  )}

                  {canManageSignups && (
                    <>
                      <AccordionSection
                        id="tipp-users"
                        category="fans" order={2}
                        title="Tippspiel – Teilnehmer"
                        subtitle="Angemeldete Tipper (Name, E-Mail, Alter) · CSV-Export für Gewinne"
                        icon={<Target className="w-5 h-5" />}
                        accent="#22DFC9"
                      >
                        <TippAdmin />
                      </AccordionSection>
                      <AccordionSection
                        id="tipp-bonus"
                        category="fans" order={3}
                        title="Tippspiel – Zusatzfragen (Lösung)"
                        subtitle="Am Saisonende die richtigen Antworten setzen · vergibt die Zusatzpunkte"
                        icon={<Star className="w-5 h-5" />}
                        accent="#FF7A1A"
                      >
                        <TippBonusAdmin teams={leagueTeams} />
                      </AccordionSection>
                    </>
                  )}

                  {canManageEventTickets && (
                    <>
                      <AccordionSection
                        id="event-tickets"
                        category="fans" order={1}
                        title="Zuschauer-Tickets"
                        subtitle="Opening Night · Testspieltage · Spieltage — mehrere gleichzeitig · Einlass, Plätze & Spenden-Link"
                        icon={<Ticket className="w-5 h-5" />}
                        accent="#E9C46A"
                      >
                        <TicketAdmin />
                      </AccordionSection>
                    </>
                  )}

                  {canManagePom && (
                    <AccordionSection
                      id="hero-one-admin"
                      category="auszeichnungen" order={2}
                      title="HERO ONE · interne Rangliste"
                      subtitle="Nur hier im Backend: wer aktuell vorne liegt – mit Punkten (öffentlich nur die 10 Nominierten)"
                      icon={<Crown className="w-5 h-5" />}
                      accent="#E9C46A"
                    >
                      <HeroOneAdmin
                        rows={trackingRows}
                        cfg={scoring}
                        matches={currentSeasonMatches}
                        teams={visibleTeams}
                        seasonLabel={currentSeasonName}
                      />
                    </AccordionSection>
                  )}

                  {canManageUsers && (
                    <AccordionSection
                      id="users"
                      category="zugaenge"
                      title="Benutzerverwaltung"
                      subtitle="Admin-Zugänge anlegen und verwalten"
                      icon={<Users className="w-5 h-5" />}
                      accent="#C9D1CC"
                    >
                      <UserManager />
                    </AccordionSection>
                  )}

                  {isSuperadmin && (
                    <AccordionSection
                      id="storage"
                      category="zugaenge"
                      title="Speicher aufräumen"
                      subtitle="Dateien gelöschter Fotos & Ordner finden und endgültig entfernen"
                      icon={<HardDrive className="w-5 h-5" />}
                      accent="#E9C46A"
                    >
                      <StorageAdmin />
                    </AccordionSection>
                  )}
                </div>
              </AccordionGroup>
            </div>
          )}
        </main>

        <footer className="border-t border-white/5 bg-[#080b09] py-6 text-center text-xs text-hl-faint font-sans">
          <p>© 2026 Hero League. Geschützter Administrationsbereich.</p>
        </footer>

        {/* Aus einer Benachrichtigung direkt geöffnetes Ticket/Aufgabe */}
        {deepOpen && (
          <DeepLinkModal
            target={deepOpen}
            currentUserId={sessionUser?.id ?? ''}
            isSuperadmin={isSuperadmin}
            canManageTickets={canManageTickets}
            onClose={() => setDeepOpen(null)}
          />
        )}
      </div>
    );
  }

  // ROUTE: /ergebniszettel – druckbare Ergebnis-Vorlage (nur für angemeldete Admins)
  if (currentPath === '/ergebniszettel' && canManageMatches) {
    return <Ergebniszettel teams={visibleTeams} matches={currentSeasonMatches} onBack={() => navigateTo('/')} />;
  }

  // ÖFFENTLICHE WEBSITE
  const showSeasonSwitcher = visibleSeasons.length > 1 && activeTab !== 'home';

  const seasonSwitcher = showSeasonSwitcher && (
    <div className="max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 flex items-center justify-end gap-2 pb-4">
      <History className="w-4 h-4 text-hl-dim" />
      <label className="text-xs font-sans font-bold text-hl-dim uppercase tracking-wider">Saison:</label>
      <select
        value={selectedSeason?.id ?? ''}
        onChange={(e) => setSelectedSeasonId(e.target.value)}
        className="bg-brand-dark border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white font-sans font-semibold focus:outline-none focus:border-brand-accent-light cursor-pointer"
      >
        {visibleSeasons.map((s, i) => (
          <option key={s.id} value={s.id}>
            {seasonName(i + 1)}
            {s.isCurrent ? ' (aktiv)' : ''}
          </option>
        ))}
      </select>
    </div>
  );

  const countdownCta = shownCountdown.active && shownCountdown.ctaLabel
    ? () => navigateTo(shownCountdown.ctaTicketKey ? `/tickets/${encodeURIComponent(shownCountdown.ctaTicketKey)}` : '/tickets')
    : undefined;
  const countdownBlock = shownCountdown.active && (
    <Countdown
      blend
      target={shownCountdown.target}
      title={shownCountdown.title}
      kicker={shownCountdown.kicker}
      backdrop={shownCountdown.backdrop}
      gold={shownCountdown.gold}
      ctaLabel={shownCountdown.ctaLabel}
      tickets={countdownTickets}
      onCta={countdownCta}
    />
  );

  // Startseite: normale, Gedenkseite oder noch offen (undefined).
  const onHome = activeTab === 'home';
  const memorial = onHome && homeMemorial && (homeMemorial.active || memorialPreview) ? homeMemorial : null;
  const homePending = onHome && homeMemorial === undefined;
  const quietHome = !!memorial || homePending; // alles ausblenden, was zur normalen Startseite gehört

  return (
    <div className={`min-h-screen text-hl-text font-sans overflow-x-hidden ${quietHome ? 'bg-[#0A1415]' : ''}`}>
      {!quietHome && <PageBackground page={activeTab} />}
      {onHome && !quietHome && isWinter() && <Snowfall />}
      {renderMobileDock()}
      {!quietHome && <LiveBanner />}
      <Navbar
        activeTab={activeTab}
        setActiveTab={goToTab}
        isAdmin={isAdmin}
        canAccessBackoffice={canAccessBackoffice}
        onLogout={handleLogout}
        onOpenLogin={() => navigateTo('/admin')}
        onOpenBackoffice={() => navigateTo('/admin')} onOpenChat={canUseTeamApp ? () => navigateTo('/chat') : undefined}
        onOpenReferee={(canManageMatches || isReferee) ? () => navigateTo('/schiedsrichter') : undefined}
        demoActive={demo.active}
        seasonLabel={currentSeasonName}
        seasonNumber={currentSeasonNumber}
        hasLiveMatch={hasLiveMatch}
        eventActive={!!activeEvent}
        eventTitle={activeEvent?.title}
        onOpenEvent={() => navigateTo('/testspiel')}
        hasHighlights={hasHighlights}
        mobileMode={mobileMode}
        onToggleMobileMode={toggleMobileMode}
        teams={currentSeasonTeams}
        matches={currentSeasonMatches}
        onSelectTeam={openTeamDetail}
        onGoToMatchday={goToMatchday}
        albums={highlights.albums}
        onOpenAlbum={openHighlightsAlbum}
      />
      {!quietHome && <LiveTicker news={news} />}

      <div key={activeTab} className={`hl-fade ${mobileMode ? 'pb-36 lg:pb-0' : ''}`}>
      {homePending && <div className="min-h-[100svh]" aria-hidden="true" />}
      {memorial && <HomeMemorial config={memorial} />}
      {onHome && !quietHome && (
        <>
          <TippReminder matches={currentSeasonMatches} onOpen={() => navigateTo('/tippspiel')} />
          <LiveMatchTakeover
            matches={currentSeasonMatches}
            teams={leagueTeams}
            onOpenMatch={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)}
            onSeeAll={() => goToTab('spielplan')}
          />
          <StreamStage streams={streams} event={activeEvent} mode="home" onOpenFull={() => navigateTo('/streams')} />
          <LeagueStreamStage
            streams={leagueStreams}
            matches={currentSeasonMatches}
            teams={leagueTeams}
            mode="home"
            onOpenFull={() => navigateTo('/streams')}
            onOpenMatch={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)}
            onSelectTeam={openTeamDetail}
            onOpenTable={() => goToTab('tabelle')}
          />
          {/* 1. Startbild „Deine Kleinfeld-Liga" oder (im Backoffice eingeschaltet)
              das YouTube-Video – der Countdown sitzt in beiden im Verlauf unten */}
          {homeVideo === undefined ? (
            <div className="min-h-[100svh]" aria-hidden="true" />
          ) : showsHomeVideo(homeVideo) ? (
            <HomeVideo
              config={homeVideo}
              winter={isWinter()}
              onTickets={countdownCta && (countdownTickets?.remaining ?? 0) > 0 && shownCountdown.ctaTicketKey ? countdownCta : undefined}
            >
              {countdownBlock}
            </HomeVideo>
          ) : (
            <HomeIntro winter={isWinter()} onNavigate={navigateTo} onOpenSchedule={() => goToTab('spielplan')}>
              {countdownBlock}
            </HomeIntro>
          )}
          {/* 2. Auszeichnungen des Spieltages (First/Second Team) direkt unter dem Countdown */}
          {/* Abschnitte darunter blenden beim Reinscrollen sanft ein (Hero nur per
              Opacity – dort sitzt Glas/Unschärfe, die ein Transform auf Safari stört). */}
          {pom && (
            <FadeIn duration={0.9}>
            <Hero only={['pom']} fadeTop fit fiveTeams={isSuperadmin || statsFeatures.includes(FEATURE_STARTING_FIVE)} teams={leagueTeams} matches={currentSeasonMatches} players={players} seasonLabel={currentSeasonName} seasonNumber={currentSeasonNumber} heroImages={heroImages} imagesReady={heroReady} pom={pom} onNavigate={goToTab} onSelectTeam={openTeamDetail} onOpenMatch={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)} reportMatchIds={openableMatchIds} trackingRows={trackingRows} scoring={scoring} seasonId={currentSeason?.id} />
            </FadeIn>
          )}
          {/* Nur Admin-Vorschau /starting-five: Starting Five des Spieltages */}
          {showStartingFive && (
            <React.Suspense fallback={null}>
              <StartingFiveSection trackingRows={trackingRows} scoring={scoring} seasonId={currentSeason?.id} teams={leagueTeams} pom={pom} onSelectTeam={openTeamDetail} />
            </React.Suspense>
          )}
          {/* Wer wir sind: Teams, Spiele, Tore und alle Wappen */}
          <HomeNumbers teams={currentSeasonTeams} matches={currentSeasonMatches} onSelectTeam={openTeamDetail} />
          {/* 3. Die Spiele des laufenden / letzten Spieltags (mit Block-Filter) */}
          <Reveal y={26}>
            <HomeMatchRow
              teams={leagueTeams}
              matches={currentSeasonMatches}
              onOpenMatch={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)}
              reportMatchIds={openableMatchIds}
              onOpenSchedule={goToMatchday}
            />
          </Reveal>
          {/* 4. Nächster Spieltag + Tabelle – wechseln automatisch */}
          <FadeIn duration={0.9}>
          <Hero only={['match', 'table']} fadeTop teams={leagueTeams} matches={currentSeasonMatches} players={players} seasonLabel={currentSeasonName} seasonNumber={currentSeasonNumber} heroImages={heroImages} imagesReady={heroReady} pom={pom} onNavigate={goToTab} onSelectTeam={openTeamDetail} onOpenMatch={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)} reportMatchIds={openableMatchIds} trackingRows={trackingRows} scoring={scoring} seasonId={currentSeason?.id} />
          {/* Season-2-Anmeldung sitzt bewusst zwischen Hero und Highlights,
              damit sie beim Scrollen mitten im Blickfeld liegt. */}
          </FadeIn>
          <Reveal y={26}>
            <SeasonSignupBanner inline onOpen={(path) => navigateTo(path)} />
          </Reveal>
          <Reveal y={26}>
          <HighlightsHome
            highlights={highlights}
            editMode={editMode && canEditHighlights}
            onOpenGallery={() => goToTab('highlights')}
            onOpenAlbum={openHighlightsAlbum}
            onSave={persistHighlights}
          />
          </Reveal>
        </>
      )}

      {activeTab === 'highlights' && (
        <HighlightsPage
          highlights={highlights}
          editMode={editMode && canEditHighlights}
          onSave={persistHighlights}
          initialAlbumId={highlightsAlbumId}
          onInitialAlbumConsumed={() => setHighlightsAlbumId(null)}
        />
      )}

      {activeTab === 'spielplan' && (
        <>
          <PageHeader
            kicker={selectedSeasonName || 'HERO LEAGUE'}
            title="Spielplan"
          />
          {isCurrentSeasonSelected && currentSeasonMatches.some((m) => m.status === 'geplant') && (
            <div className="max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 pb-4">
              <button
                onClick={() => navigateTo('/tippspiel')}
                className="group relative w-full overflow-hidden flex items-center gap-4 rounded-2xl px-5 py-4 text-left cursor-pointer transition-transform active:scale-[0.98] border border-white/15"
                style={{
                  background: 'linear-gradient(120deg, #F1541F 0%, #FF7A1A 45%, #FFB020 100%)',
                  boxShadow: '0 14px 34px -12px rgba(255,122,26,.65)',
                }}
              >
                <span className="tipp-shine" aria-hidden="true" />
                <span className="relative w-12 h-12 rounded-2xl grid place-items-center bg-white/18 shrink-0 shadow-inner">
                  <Target className="w-6 h-6 text-white transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110" />
                </span>
                <span className="relative min-w-0 flex-1">
                  <span className="block font-display font-black uppercase tracking-tight text-white text-xl leading-none">Tippspiel</span>
                  <span className="block text-[12px] font-sans font-semibold text-white/85 mt-1">Tippe die Ergebnisse &amp; sammle Punkte 🏆</span>
                </span>
                <span className="relative shrink-0 hidden sm:inline-flex items-center gap-1 rounded-full bg-white/20 px-3 py-1.5 text-[11px] font-sans font-black uppercase tracking-wider text-white">
                  Jetzt tippen
                  <span className="transition-transform duration-200 group-hover:translate-x-0.5">→</span>
                </span>
              </button>
            </div>
          )}
          {seasonSwitcher}
          {canManageMatches && (
            <div className="max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 flex justify-end pb-4">
              <button
                onClick={() => navigateTo('/ergebniszettel')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-brand-accent-light/30 bg-[rgba(34,223,201,.08)] text-brand-accent-light hover:bg-[rgba(34,223,201,.16)] text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Ergebniszettel drucken
              </button>
            </div>
          )}
          <div className="max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 pb-10">
            <Spielplan
              teams={visibleTeams}
              matches={seasonMatches}
              isAdmin={canManageMatches && isCurrentSeasonSelected}
              onUpdateMatchScore={handleUpdateMatchScore}
              onUpdateMatchMeta={handleUpdateMatchMeta}
              onSelectTeam={openTeamDetail}
              onOpenReport={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)}
              reportMatchIds={reportMatchIds}
              videoMatchIds={videoMatchIds}
              initialMatchday={spielplanMatchday}
              onInitialMatchdayConsumed={() => setSpielplanMatchday(null)}
              onWatchLive={
                leagueStreams?.active && (leagueStreams.field1?.trim() || leagueStreams.field2?.trim())
                  ? (f) => navigateTo(`/streams?feld=${f}`)
                  : undefined
              }
            />
          </div>
        </>
      )}

      {activeTab === 'tabelle' && (
        <>
          <PageHeader
            kicker={selectedSeasonName || 'HERO LEAGUE'}
            title="Ligatabelle"
          />
          {seasonSwitcher}
          <div className="max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 pb-10">
            <Tabelle
              teams={leagueTeams}
              matches={seasonMatches}
              seasonLabel={selectedSeasonName}
              onSelectTeam={openTeamDetail}
              onOpenMatch={(id) => navigateTo(`/spiel/${encodeURIComponent(id)}`)}
            />
          </div>
        </>
      )}

      {activeTab === 'heroone' && (
        <>
          {seasonSwitcher}
          <HeroOne
            rows={heroRows}
            cfg={scoring}
            matches={seasonMatches}
            teams={leagueTeams}
            seasonNumber={selectedSeasonNumber}
            seasonLabel={selectedSeasonName}
            onSelectTeam={openTeamDetail}
            onOpenWertungen={() => navigateTo('/wertungen')}
          />
        </>
      )}

      {activeTab === 'statistiken' && (
        <>
          <PageHeader
            kicker={selectedSeasonName || 'HERO LEAGUE'}
            title="Statistiken"
          />
          {seasonSwitcher}
          <Statistiken players={players} matches={seasonMatches} teams={leagueTeams} trackingRows={trackingRows} scoringConfig={scoring} seasonNumber={selectedSeasonNumber} seasonLabel={selectedSeasonName} onSelectTeam={openTeamDetail} seasonId={selectedSeason?.id} pom={pom} showFive={isSuperadmin || statsFeatures.includes(FEATURE_STARTING_FIVE)} fivePublic={statsFeatures.includes(FEATURE_STARTING_FIVE)} showSeasonFive={isSuperadmin || statsFeatures.includes(FEATURE_TEAMS_OF_SEASON)} seasonFivePublic={statsFeatures.includes(FEATURE_TEAMS_OF_SEASON)} />
        </>
      )}
      </div>

      {isSuperadmin && (statsPreview.length > 0 || pom?.preview) && (
        <div
          className="fixed left-3 z-40 pointer-events-none bottom-[calc(env(safe-area-inset-bottom)+5.75rem)] lg:bottom-4"
          role="status"
        >
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#E9C46A]/50 bg-[#1a1406]/90 backdrop-blur px-3 py-1.5 text-[11px] font-bold text-[#E9C46A] shadow-lg">
            👑 Vorschau:{' '}
            {[
              ...statsPreview
                .map((k) => (k.startsWith('s:') ? `Stats ${k.split(':')[2]}. Spieltag` : 'Stats'))
                .filter((v, i, a) => a.indexOf(v) === i),
              ...(pom?.preview ? ['Spieler des Spieltages'] : []),
            ].join(', ')}{' '}
            · nur Super-Admins sehen das
          </div>
        </div>
      )}

      {activeEvent && onHome && !quietHome && (
        <EventBanner event={activeEvent} isLive={eventHasLive} staffPreview={eventStaffPreview} onOpen={() => navigateTo('/testspiel')} onOpenTickets={activeEvent?.ticketKey ? () => navigateTo(`/tickets/${encodeURIComponent(activeEvent.ticketKey!)}`) : undefined} />
      )}

      <InstallPrompt banner={!quietHome} />

      {isAdmin && !quietHome && (
        <section className="border-t border-white/10 bg-[rgba(34,223,201,.04)] py-8 px-4">
          <div className="max-w-[1320px] mx-auto flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center space-x-2.5">
              <span className="w-2.5 h-2.5 bg-hl-green rounded-full animate-ping" />
              <h2 className="font-display font-black text-xl text-white uppercase tracking-tight">Admin-Modus aktiv</h2>
            </div>
            <button
              onClick={() => navigateTo('/admin')}
              className="px-4 py-1.5 border border-[rgba(67,229,160,.3)] text-hl-green-soft bg-[rgba(67,229,160,.1)] hover:bg-[rgba(67,229,160,.2)] rounded-full text-xs font-semibold font-sans uppercase tracking-wider transition-all cursor-pointer"
            >
              Backoffice öffnen →
            </button>
          </div>
        </section>
      )}

      {canEditHighlights && ((onHome && !quietHome) || activeTab === 'highlights') && (
        <button
          onClick={() => setEditMode((v) => !v)}
          title="Highlights direkt auf der Seite bearbeiten"
          className={`fixed right-5 z-[80] inline-flex items-center gap-2 px-4 py-3 rounded-full shadow-xl font-sans font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
            mobileMode ? 'bottom-[calc(env(safe-area-inset-bottom)+104px)] lg:bottom-5' : 'bottom-5'
          } ${
            editMode
              ? 'bg-brand-accent-light text-brand-dark shadow-[0_0_24px_rgba(34,223,201,.5)]'
              : 'bg-brand-dark/90 backdrop-blur border border-brand-accent-light/40 text-brand-accent-light hover:bg-brand-dark'
          }`}
        >
          <Pencil className="w-4 h-4" />
          {editMode ? 'Bearbeiten beenden' : 'Highlights bearbeiten'}
        </button>
      )}

      <Footer onNavigate={goToTab} onNavigatePath={navigateTo} barOnly={quietHome} />
    </div>
  );
}
