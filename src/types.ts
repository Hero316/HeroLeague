export interface Player {
  name: string;
  imageUrl?: string;
  cutoutUrl?: string; // freigestelltes Foto (ohne Hintergrund), automatisch erzeugt
  cutoutSrc?: string; // aus welchem Foto (imageUrl) die Freistellung entstand
  // Porträt (freigestellt, Kopf & Schultern) für Listen wie Hero One – unabhängig
  // vom Kartenbild (imageUrl): ein neues Action-Foto für die FIFA-Karte ändert es nicht.
  portraitUrl?: string;
  number?: number; // feste Trikotnummer (ab Saisonstart), optional
  captain?: boolean; // Mannschaftskapitän (max. einer pro Team, vom Superadmin gesetzt)
  goalkeeper?: boolean; // Torwart (ein Team kann mehrere haben) – nur Vorauswahl für die Abend-Aufstellung, dort weiter änderbar
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
  logoColor: string; // Hex-Farbe für das Vereins-Emblem
  logoIcon: string; // Emoji-Wappen
  logoUrl?: string;
  spielerliste?: Player[];
  seasonIds?: string[]; // Saisons, zu denen dieser Verein gehört (leer/alt = alle bisherigen)
}

export interface Scorer {
  playerName: string;
  teamId: string;
  assistName?: string;
}

// Ein Kaderspieler, der in diesem Spiel NICHT mitgespielt hat (abwesend).
// Fehlt der Eintrag, gilt der Spieler wie bisher als eingesetzt.
export interface Absence {
  playerName: string;
  teamId: string;
}

// Bester Spieler eines Teams in diesem Spiel (vom eigenen Team gewählt).
// Pro Team höchstens einer; gibt Punkte für die Ballon-d'Or-Wertung.
export interface BestPlayer {
  playerName: string;
  teamId: string;
}

// Torwart eines Teams in diesem Spiel (pro Team höchstens einer).
// Wird je Spiel gespeichert; bei „zu null" gibt es Punkte (Goldener Handschuh).
export interface Goalkeeper {
  playerName: string;
  teamId: string;
}

export interface Match {
  id: string;
  seasonId: string;
  matchday: number;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number | null; // null = noch nicht gespielt
  awayScore: number | null;
  date: string; // 'YYYY-MM-DD'
  time: string; // 'HH:MM'
  status: 'geplant' | 'live' | 'beendet';
  venue?: string | null; // Spielort/Halle des Spieltag-Abends, z.B. "Soccer Center VS"
  field?: number | null; // Feld/Platz (z.B. 1 oder 2), aus dem Spielplan-Import
  slot?: number | null; // Zeitfenster im Ligaabend, aus dem Spielplan-Import
  importRef?: string | null; // Spiel-ID aus der Import-Datei, z.B. "HL-001"
  scorers?: Scorer[];
  absentees?: Absence[]; // Kaderspieler, die in diesem Spiel gefehlt haben
  bestPlayers?: BestPlayer[]; // Bester Spieler je Team (max. einer pro Team)
  goalkeepers?: Goalkeeper[]; // Torwart je Team (max. einer pro Team)
  liveStartedAt?: string | null;
  // Spieldauer in Minuten für den Live-Countdown (vom Schiedsrichtermodus beim
  // Anpfiff gesetzt). null/undefined ⇒ klassische hochzählende Live-Minute.
  durationMinutes?: number | null;
  // Zeitstempel, seit dem der Countdown pausiert ist (Schiedsrichter). Ist er
  // gesetzt, friert der Timer ein; beim Fortsetzen wird `liveStartedAt` um die
  // Pausendauer nach hinten verschoben, damit es nahtlos weiterläuft.
  pausedAt?: string | null;
  // Schiri-Protokoll (nur Testspiele): Anpfiff, Tore, Pause, Abpfiff mit echter Uhrzeit.
  protocol?: EventProtocolEntry[];
}

// Patch aus dem Schiedsrichtermodus. `protocolAdd` hängt beim Testspiel Einträge
// ans Schiri-Protokoll an (nur anhängen, nie überschreiben).
export type RefereeMatchPatch = Partial<Match> & { protocolAdd?: EventProtocolEntry[] };

export interface Season {
  id: string;
  label: string; // z.B. "2026/27"
  isCurrent: boolean;
  draft?: boolean; // Entwurf-Saison: öffentlich unsichtbar, bis sie veröffentlicht wird
}

// Optionale eigene Hintergrundbilder der drei Hero-Slides (Startseite).
// Leerer String = eingebautes Standard-Design.
export type HeroSlideKind = 'match' | 'pom' | 'table';
export interface HeroImages {
  match: string;
  pom: string;
  table: string;
  order?: HeroSlideKind[]; // Reihenfolge der Startseiten-Slides (erster = beim Öffnen zuerst)
}

// Countdown auf der Startseite bis zum Anstoß. active=false ⇒ normal.
export interface CountdownConfig {
  active: boolean;
  target: string; // lokale datetime-local-Zeichenkette, z. B. "2026-10-04T19:00"
  title: string; // dezenter Text dahinter, z. B. "Till Season begins"
  kicker?: string; // kleine Zeile über den Zahlen (leer = wie `title`), z. B. "Sonntag, 4. Oktober · 19 Uhr"
  backdrop?: string; // großes, halb durchsichtiges Wort hinter den Zahlen (leer = keins), z. B. "Final Night"
  gold?: boolean; // goldene Opening-Night-Farbwelt statt Türkis
  ctaLabel?: string; // Beschriftung der Taste unter dem Timer (leer = keine Taste)
  ctaTicketKey?: string; // Event-Schlüssel der Ticket-Anmeldung, auf die die Taste führt
}

// YouTube-Video ganz oben auf der Startseite statt „Deine Kleinfeld-Liga" (Link wie von YouTube kopiert).
export interface HomeVideoConfig {
  active: boolean;
  url: string;
  title: string;
}

// Zweite Startseite (Gedenkseite). Aktiv ⇒ zwischen Kopf- und Fußzeile steht nur
// sie, die normale Startseite bleibt unverändert gespeichert.
export interface HomeMemorialConfig {
  active: boolean;
  name: string;
  place: string; // Zeile unter dem Namen (leer = keine)
  text: string;
  url: string; // Spendenaufruf
  note: string; // Hinweis unter den Tasten (leer = keiner)
}

// News-Laufband unter der Navigation. Jede Nachricht ist ein eigener Eintrag
// (eigenes Textfeld im Admin) und wird im Ticker hinten an die automatischen
// Einträge (Ergebnisse, Anstöße, Top-Torschütze) angehängt.
export interface NewsItem {
  id: string;
  text: string;
}

export interface NewsConfig {
  items: NewsItem[];
}

// „Spieler des Spieltages" (früher „Spieler des Monats"). Der interne Schlüssel
// (playerOfMonth) und der Typname bleiben aus Kompatibilitätsgründen erhalten;
// die Auszeichnung ist jetzt auf einen einzelnen Spieltag bezogen.
export interface PlayerOfMonth {
  name: string;
  club: string;
  teamId?: string; // Verein-Zuordnung (für Wappen + Link zur Team-Seite)
  goals: number;
  assists: number;
  image: string;
  matchday?: number; // Spieltag-Nummer, ergibt „Spieler des Spieltages N" (0/leer = ohne Nummer)
  sponsorId?: string; // ID eines Partners (aus PartnersConfig), der die Auszeichnung sponsert (leer = keiner)
  // Torwart des Spieltages (zweite Auszeichnung, gleicher Spieltag/Sponsor). Leer = nur Spieler.
  keeper?: { name: string; club: string; teamId: string; image: string } | null;
  preview?: boolean; // true = „Nur Super-Admins"-Vorschau (öffentlich noch nicht sichtbar)
}

export interface TwitchConfig {
  channel: string; // Kanalname ohne URL, z.B. "heroleague"
  isLive: boolean; // manuell im Admin geschaltet
}

// Zwei parallele Twitch-Streams (Feld 1 / Feld 2) für den Testspieltag. Über
// dem eingebetteten Bild liegt ein selbstgebautes Live-Scoreboard, das sich aus
// dem laufenden Event-Spiel des jeweiligen Feldes speist (Teams, Tore, Minute).
export interface StreamsConfig {
  active: boolean; // Streams-Bereich auf der Seite anzeigen
  field1: string; // Twitch-Kanalname Feld 1 (ohne URL)
  field2: string; // Twitch-Kanalname Feld 2 (ohne URL)
}

export interface SocialLinks {
  instagram: string; // volle URL zum Kanal (leer = Symbol wird ausgeblendet)
  tiktok: string;
  youtube: string;
}

// Partner / Sponsoren-Logos für die Sektion ganz unten auf jeder Seite.
// Logos werden farbig (mit transparentem Hintergrund) hochgeladen; die
// Schwarz-Weiß-Darstellung macht die Website per CSS-Filter, Farbe erst beim
// Hovern. Hauptpartner stehen in einer eigenen, größeren Reihe oben.
// Stufe eines Partners: 'main' = Hauptpartner, 'bank' = Bankpartner (beide groß
// oben, mit Überschrift darüber), 'normal' = kleines Raster darunter.
export type PartnerTier = 'main' | 'bank' | 'gear' | 'normal'; // gear = Schuh- & Ausrüstungspartner

export interface Partner {
  id: string;
  name: string; // interne Bezeichnung / Alt-Text fürs Logo
  logoUrl: string; // farbiges Logo (Blob-URL), leer = wird nicht angezeigt
  linkUrl: string; // Ziel-Link (leer = Logo nicht klickbar)
  tier: PartnerTier; // Hauptpartner / Bankpartner / Ausrüstungspartner (groß, oben) oder normal (klein)
  label: string; // Überschrift über dem großen Logo, z. B. "Offizieller Bankpartner" (leer = keine)
}

export interface PartnersConfig {
  items: Partner[];
}

// Team-/Trikot-Sponsoren pro Verein. Werden auf der jeweiligen Teamseite als
// schlichte Logo-Liste angezeigt („Partner von <Team>"). Ein Team kann mehrere
// haben. Kein Haupt-/Normal-Konzept – einfach eine Liste.
export interface TeamSponsor {
  id: string;
  name: string; // interne Bezeichnung / Alt-Text
  logoUrl: string; // Logo (transparent), Blob-URL
  linkUrl: string; // Ziel-Link (leer = nicht klickbar)
  bg?: string; // Hintergrundfarbe der Logo-Kachel (Hex), Standard Weiß – für helle Logos änderbar
}

// Zuordnung Team-ID → Sponsoren dieses Teams.
export type TeamSponsorsMap = Record<string, TeamSponsor[]>;

// Klick-Statistik je Sponsor/Partner (Analytics). Legt sich beim ersten Klick
// automatisch an – auch für neue Sponsoren und neue Platzierungen.
export interface SponsorClickStat {
  name: string; // zuletzt bekannter Anzeigename
  total: number; // Klicks insgesamt
  placements: Record<string, number>; // Klicks je Platzierung (z.B. 'partners', 'team-sponsor')
  lastAt: string; // Zeitpunkt des letzten Klicks (ISO)
}
export type SponsorClicksMap = Record<string, SponsorClickStat>;

// Highlights: eine gemischte, geordnete Medien-Liste aus Kamera-Fotos
// (öffentliche Blob-URLs) und Video-Links (YouTube/Twitch, auch Shorts).
export interface HighlightMedia {
  id: string;
  type: 'image' | 'video';
  url: string; // Bild: Blob-URL · Video: YouTube-/Twitch-Link
  caption?: string;
  ratio?: number; // Breite/Höhe – nur Bilder (beim Upload erfasst), fürs Mosaik ohne Sprung
  featured?: boolean; // vom Admin mit Stern markiert ⇒ erscheint im Startseiten-Karussell
}

// Ordner/Album (z. B. je Spieltag): eigener Titel + eigene Medienliste.
export interface HighlightAlbum {
  id: string;
  title: string;
  items: HighlightMedia[];
  cover?: string; // eigenes Cover (z. B. rundes Design, transparent) – wie ein Wappen
}

export interface HighlightsConfig {
  items: HighlightMedia[]; // lose Highlights ganz oben
  albums: HighlightAlbum[]; // Ordner darunter (je Spieltag o. Ä.)
}

// Spontanes Sonder-Event (z.B. Testspieltag), unabhängig vom Liga-Betrieb.
// Wird über einen Schalter im Admin ein-/ausgeblendet; ist `active` false,
// bleibt die Website komplett normal.
export interface EventScorer {
  player: string;
  team: string; // Teamname (home oder away des Spiels)
  assist?: string;
}

export interface EventAward {
  player: string;
  team: string;
}

export interface EventMatch {
  id: string;
  block: number; // Zeitblock (1..n)
  field: number; // Feld/Platz (1 oder 2)
  start: string; // 'HH:MM'
  end: string; // 'HH:MM'
  home: string; // Teamname
  away: string; // Teamname
  homeScore: number | null; // null = noch nicht gespielt
  awayScore: number | null;
  status?: 'geplant' | 'live' | 'beendet'; // Spielstatus (wie bei den echten Spielen)
  liveStartedAt?: string | null; // Zeitstempel, seit dem das Spiel läuft (für Live-Minute)
  durationMinutes?: number; // Spieldauer (für den Countdown im Schiedsrichtermodus)
  pausedAt?: string | null; // seit wann pausiert (null = läuft)
  scorers?: EventScorer[]; // Torschützen (mit optionaler Vorlage)
  bestPlayers?: EventAward[]; // bester Spieler je Team (max. einer pro Team)
  goalkeepers?: EventAward[]; // Torwart je Team (für „zu null")
  absentees?: EventAward[]; // abwesende Kaderspieler je Team
  protocol?: EventProtocolEntry[]; // Schiri-Protokoll mit echten Uhrzeiten (nur anhängen)
}

// Ein Eintrag im Schiri-Protokoll eines Testspiels. `at` = Uhrzeit des Geräts beim
// Tippen (ISO, ms), `serverAt` = Eingang beim Server (zum Erkennen falsch gehender
// Geräteuhren). Tore und Tor-Rücknahmen haben immer ein Team.
export type EventProtocolType = 'kickoff' | 'goal' | 'goal_undo' | 'pause' | 'resume' | 'end' | 'field';
export interface EventProtocolEntry {
  type: EventProtocolType;
  at: string;
  serverAt?: string;
  team?: 'home' | 'away';
  field?: number;
}

// Kader eines Event-Teams – namensbasiert, komplett vom Liga-Kader getrennt.
// Ermöglicht Fotos, Einzelnoten, Torwart-/Abwesenheits-Auswahl und die beste
// Aufstellung auch für Teams, die keine echten Liga-Vereine sind.
export interface EventRoster {
  team: string; // Teamname (muss zu EventConfig.teams passen)
  players: Player[]; // Name + optional Foto/Nummer/Torwart
}

export interface EventConfig {
  id: string; // eindeutige ID (z.B. "testspiel-1")
  label: string; // Anzeigename in der Verwaltung, z.B. "Testspiel 1"
  title: string; // z.B. "Testspieltag"
  tagline: string; // kurzer Untertitel fürs Banner
  dateLabel: string; // z.B. "Sonntag, 2. August 2026" (Anzeige-Text)
  date?: string; // 'YYYY-MM-DD' – echtes Datum für den Kalender (optional)
  location: string; // z.B. "Soccer Center VS"
  heroImage?: string; // optionales Kopf-Hintergrundbild (Blob-URL) – dezent mit Verlauf, wie die Startseite
  // Welche Zuschauer-Ticket-Anmeldung gehört zu DIESEM Testspieltag?
  // (Event-Schlüssel aus „Zuschauer-Tickets"). Leer = dieser Testspieltag hat
  // keine eigene Ticket-Anmeldung; dann wird auch kein Ticket-Knopf angezeigt.
  ticketKey?: string;
  teams: string[]; // Teamnamen (für die Tabelle, auch ohne Ergebnisse)
  rosters?: EventRoster[]; // eigener Kader je Event-Team (für Fotos/Noten/Aufstellung)
  matches: EventMatch[];
}

// Archiv aller Testspiele – vergangene bleiben gespeichert (wie Saisons).
// `activeId` bestimmt, welches Event aktuell auf der Website sichtbar ist
// (null = keins sichtbar, Seite ist komplett normal).
export interface EventArchive {
  activeId: string | null;
  // Test-Sichtbarkeit: dieses Event ist „live", aber NUR für Super-Admins sichtbar
  // (Besucher sehen die normale Seite ohne Event). Zum Prüfen vor dem echten
  // Live-Gang. Wird ignoriert, wenn activeId gesetzt ist.
  previewId?: string | null;
  events: EventConfig[];
}

// Rollen: superadmin darf alles; match_admin darf Spiele/Live/Ticker pflegen;
// referee (Schiedsrichter) darf ausschließlich im Schiedsrichtermodus Spiele
// pfeifen und die Abend-Aufstellung setzen; team_member sieht NUR den
// Team-Bereich (Tickets/Aufgaben/Chat mitarbeiten) – keinen Liga-Admin.
// Tickets VERWALTEN dürfen ausschließlich Super-Admins (keine eigene Rolle mehr).
export type UserRole = 'superadmin' | 'match_admin' | 'referee' | 'team_member';

// Backoffice-Bereiche, die ein Super-Admin pro Benutzer einzeln freigeben kann
// („Rechte individuell einstellen"). Ist nichts angehakt, gelten die Standard-
// Rechte der Rolle. Benutzerverwaltung + Saisons bleiben IMMER Super-Admin.
// MUSS mit AREA_IDS in api/_lib/auth.ts übereinstimmen (Server prüft dasselbe).
export type AdminPermission =
  | 'tracking'
  | 'results'
  | 'clubs'
  | 'awards'
  | 'highlights'
  | 'homepage'
  | 'channels'
  | 'partners'
  | 'bookings'
  | 'signups'
  | 'tickets';
// Reihenfolge + Gruppen wie die Rubriken in der Backend-Seitenleiste.
export const ALL_ADMIN_PERMISSIONS: { id: AdminPermission; label: string; hint: string; group: string }[] = [
  { id: 'tracking', group: 'Spieltag', label: 'Statistics Center (Tracking)', hint: 'Spiele tracken, Status setzen, Spieler zum Kader hinzufügen' },
  { id: 'results', group: 'Spieltag', label: 'Ergebnisse & Spielplan', hint: 'Ergebnisse eintragen, Spiele LIVE stellen, Spielplan, Ergebniszettel, Schiedsrichtermodus' },
  { id: 'clubs', group: 'Liga & Teams', label: 'Klubs & Kader', hint: 'Vereine, Kader, Kapitän, Torwart, Logos, Team-Sponsoren · Kader-Meldung der Manager' },
  { id: 'awards', group: 'Auszeichnungen', label: 'Auszeichnungen', hint: 'Spieler/Torwart des Spieltages · interne HERO-ONE-Rangliste' },
  { id: 'channels', group: 'Livestream', label: 'Livestream & Testspiel', hint: 'Live-Regie (Studio-Overlay), OBS-Einblendungen, Live-Streams, Twitch & Social Media, Testspiel/Event' },
  { id: 'homepage', group: 'Website', label: 'Startseite', hint: 'Startseiten-Bilder, Countdown, News-Laufband' },
  { id: 'highlights', group: 'Website', label: 'Highlights', hint: 'Fotos & Clips auf der Website bearbeiten' },
  { id: 'partners', group: 'Partner', label: 'Partner', hint: 'Partner-Logos, Sponsoren-Klicks, Partneranfragen & /partner-Seite' },
  { id: 'bookings', group: 'Buchungen', label: 'Buchungen & Rechnungen', hint: 'Season-Buchungen, Rechnungen & Zahlungseingang, Vorregistrierungen, /season2 freigeben' },
  { id: 'signups', group: 'Fans & Tippspiel', label: 'Tippspiel', hint: 'Tippspiel-Teilnehmer, CSV & Lösungen der Zusatzfragen' },
  { id: 'tickets', group: 'Fans & Tippspiel', label: 'Zuschauer-Tickets', hint: 'Veranstaltungen, Plätze, Einlass & Spenden-Popup' },
];

// Präsenz-Status (Slack-artig) mit Emoji + Farbe. Erweiterbar.
export type UserStatus = 'online' | 'away' | 'busy' | 'vacation' | 'out';
export const USER_STATUS: Record<UserStatus, { emoji: string; label: string; dot: string }> = {
  online: { emoji: '🟢', label: 'Online', dot: 'bg-emerald-400' },
  away: { emoji: '🌙', label: 'Abwesend', dot: 'bg-amber-400' },
  busy: { emoji: '⛔', label: 'Beschäftigt', dot: 'bg-rose-500' },
  vacation: { emoji: '🌴', label: 'Urlaub', dot: 'bg-sky-400' },
  out: { emoji: '🏠', label: 'Außer Haus', dot: 'bg-slate-400' },
};
export const USER_STATUS_LIST = Object.keys(USER_STATUS) as UserStatus[];

export interface AppUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  permissions: AdminPermission[];
  avatarUrl: string;
  status: UserStatus;
  isActive: boolean;
}

// Die im Frontend bekannte Identität der aktiven Sitzung
export interface SessionUser {
  id: string; // 'bootstrap' beim Master-Passwort-Login
  email: string;
  name: string;
  role: UserRole;
  permissions: AdminPermission[];
  avatarUrl: string;
  status: UserStatus;
}

// Abend-Aufstellung (Schiedsrichtermodus): pro Team wird EINMAL für den ganzen
// Spieltag-Abend festgelegt, wer anwesend ist und wer im Tor steht. Daraus
// werden je Einzelspiel die Abwesenden (Kader minus anwesend) und der Torwart
// abgeleitet, damit die Statistik/Punkte weiterhin stimmen.
export interface RosterTeam {
  present: string[]; // anwesende Spielernamen (aus dem Kader)
  goalkeeper?: string; // Torwart des Abends (Spielername), optional
}

export interface EveningRoster {
  minutes: number; // Spieldauer in Minuten (Countdown), Standard 7
  teams: Record<string, RosterTeam>; // teamId -> Aufstellung
}

// Gesamter Aufstellungs-Speicher, Schlüssel `${seasonId}:${matchday}`.
export type RosterMap = Record<string, EveningRoster>;

export interface Standing {
  teamId: string;
  teamName: string;
  shortName: string;
  logoColor: string;
  logoIcon: string;
  logoUrl?: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form: ('W' | 'D' | 'L')[]; // Letzte 5 Spiele
  formMatches?: FormEntry[]; // dieselben 5 Spiele mit Gegner und Ergebnis (Tabelle: Blase + Klick zum Spiel)
}

// Ein Spiel aus der Form-Leiste der Tabelle.
export interface FormEntry {
  matchId: string;
  result: 'W' | 'D' | 'L';
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  matchday: number;
}

export interface PlayerStat {
  id: string;
  name: string;
  imageUrl?: string;
  cutoutUrl?: string; // freigestelltes Foto (nur wenn zum aktuellen Foto passend)
  teamId: string; // Verein-Zuordnung – eindeutig, auch bei gleichen Spielernamen in mehreren Teams
  teamName: string;
  teamLogoColor: string;
  goals: number;
  assists: number;
  matchesPlayed: number;
  wins: number; // Siege in Spielen, in denen der Spieler eingesetzt war
  draws: number; // Unentschieden mit dem Spieler auf dem Feld
  losses: number; // Niederlagen mit dem Spieler auf dem Feld
  motmCount: number; // Anzahl „bester Spieler des Spiels"-Auszeichnungen
  cleanSheets: number; // Spiele als Torwart ohne Gegentor („zu null")
  gamesInGoal: number; // Spiele, in denen der Spieler im Tor stand
  goalsConceded: number; // kassierte Gegentore in seinen Torwart-Spielen
  points: number; // Ballon-d'Or-Wertung (aus Toren, Vorlagen, MOTM, Team-Ergebnis, Torwart-zu-null)
}

export type ActiveTab = 'home' | 'spielplan' | 'tabelle' | 'heroone' | 'statistiken' | 'highlights';

// Ein öffentlicher Ergebnis-Tipp eines Besuchers (Tippspiel). Genau ein Tipp
// pro Gerät (voterId) und Spiel – danach gesperrt.
export interface Tip {
  id: string;
  matchId: string;
  voterId: string;
  voterName: string;
  home: number;
  away: number;
  at: string;
}

// --- Team-Zusammenarbeit: Tickets, Aufgaben, Benachrichtigungen -------------

// Mitglied des internen Teams (für Zuweisungen/Erwähnungen). Reduzierte, für
// jeden eingeloggten Nutzer lesbare Nutzerliste (nicht die volle AppUser-Liste).
export interface TeamMember {
  id: string;
  name: string; // Anzeigename (fällt auf E-Mail zurück, falls kein Name)
  role: UserRole;
  avatarUrl: string;
  status: UserStatus;
}

export type TicketPriority = 'niedrig' | 'mittel' | 'hoch' | 'dringend';
export type TicketStatus = 'offen' | 'in_bearbeitung' | 'erledigt' | 'abgelehnt';

// Benannter Link („Link-Taste"): url = Ziel, label = Anzeigetext (leer = Host).
export interface LinkItem {
  url: string;
  label: string;
}

export interface TicketComment {
  id: string;
  ticketId: string;
  authorId: string;
  authorName: string;
  body: string;
  images: string[]; // Alt-Bestand: früher hochgeladene Screenshots (weiter angezeigt)
  // Chat-artige Medien-Anhänge im Ticket-Verlauf (Bild/Video/Datei = 'file', 'audio').
  attachType?: 'file' | 'audio' | null;
  attachUrl?: string | null;
  attachMime?: string | null;
  attachTitle?: string | null;
  createdAt: string;
  editedAt?: string | null; // gesetzt = nachträglich bearbeitet
  deletedAt?: string | null; // gesetzt = für alle zurückgenommen
  reactions?: MessageReaction[]; // Emoji-Reaktionen (wie im Chat)
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  priority: TicketPriority;
  status: TicketStatus;
  category: string;
  images: string[]; // Screenshot-URLs (Vercel Blob)
  links: LinkItem[]; // benannte Link-Tasten
  createdBy: string;
  createdByName: string;
  assignedTo: string | null;
  assignedToName: string | null;
  createdAt: string;
  updatedAt: string;
  commentCount?: number; // nur in der Listenansicht
  comments?: TicketComment[]; // nur in der Detailansicht
}

// Aufgaben-Board (Monday-Style)
export type TaskStatus = 'leer' | 'offen' | 'in_bearbeitung' | 'erledigt' | 'abgebrochen';

export interface TaskComment {
  id: string;
  taskId: string;
  authorId: string;
  authorName: string;
  body: string;
  // Chat-artige Medien-Anhänge im Aufgaben-Verlauf (Bild/Video/Datei = 'file', 'audio').
  attachType?: 'file' | 'audio' | null;
  attachUrl?: string | null;
  attachMime?: string | null;
  attachTitle?: string | null;
  createdAt: string;
  editedAt?: string | null; // gesetzt = nachträglich bearbeitet
  deletedAt?: string | null; // gesetzt = für alle zurückgenommen
  reactions?: MessageReaction[]; // Emoji-Reaktionen (wie im Chat)
}

// Termin (Kalender-Eintrag) · Aufgabe (To-do mit Frist) · beides.
export type TaskKind = 'termin' | 'aufgabe' | 'beides';

// Stichpunkt-Aufgabe in einem Termin (Notizen-Checkliste): Text, erledigt und
// zuständige Personen (mehrere möglich). Jede Zuteilung = eigene Push.
export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  assignees: string[]; // userIds
}

// Antwort eines Beteiligten auf einen Termin: zugesagt, abgesagt, kommt später.
export type RsvpStatus = 'yes' | 'no' | 'late';
export interface RsvpEntry {
  status: RsvpStatus;
  time?: string | null; // "HH:MM" bei „komme später"
  at: string;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  type: TaskKind; // termin = im Kalender, aufgabe = To-do mit Frist, beides = beides
  dueDate: string | null; // YYYY-MM-DD – START-Tag der Aufgabe (oder null)
  endDate: string | null; // YYYY-MM-DD – END-Tag (null = eintägig, Balken über mehrere Tage möglich)
  startTime: string | null; // "HH:MM" – Startzeit (null = ganztägig)
  endTime: string | null; // "HH:MM" – Endzeit (nur mit startTime sinnvoll)
  isoWeek: string | null; // z.B. "2026-W33" (Wochenansicht) oder null
  status: TaskStatus;
  priority: TicketPriority; // gleiche Stufen wie Tickets (niedrig…dringend)
  links: LinkItem[]; // benannte Link-Tasten (z.B. Google-Drive-Ordner)
  checklist?: ChecklistItem[]; // Stichpunkt-Aufgaben in den Notizen
  rsvp?: Record<string, RsvpEntry>; // userId -> Zu-/Absage
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  assignees: { userId: string; userName: string }[];
  commentCount?: number;
  unread?: number; // neue Verlauf-Beiträge seit dem letzten Öffnen (nur Listenansicht)
  comments?: TaskComment[];
}

// --- Ideen (Brainstorm) -----------------------------------------------------
// Eine Idee ist ein eigener kleiner Brainstorm-Bereich: Titel + Verlauf
// (jeder Teilnehmer schreibt Vorschläge) + ein manuelles Fazit. Ist sie fertig,
// kann daraus eine Aufgabe/ein Termin erstellt werden (verknüpft).
export type IdeaStatus = 'offen' | 'in_bearbeitung' | 'erledigt' | 'verworfen';

export interface IdeaComment {
  id: string;
  ideaId: string;
  authorId: string;
  authorName: string;
  body: string;
  // Chat-artige Medien-Anhänge im Brainstorm (Bild/Video/Datei = 'file', 'audio').
  attachType?: 'file' | 'audio' | null;
  attachUrl?: string | null;
  attachMime?: string | null;
  attachTitle?: string | null;
  createdAt: string;
  editedAt?: string | null; // gesetzt = nachträglich bearbeitet
  deletedAt?: string | null; // gesetzt = für alle zurückgenommen
  reactions?: MessageReaction[]; // Emoji-Reaktionen (wie im Chat)
}

export interface Idea {
  id: string;
  title: string;
  summary: string; // manuelles Fazit / Zusammenfassung
  status: IdeaStatus;
  links: LinkItem[]; // benannte Link-Tasten
  createdBy: string;
  createdByName: string;
  linkedTaskId: string | null; // gesetzt, wenn daraus eine Aufgabe/Termin wurde
  createdAt: string;
  updatedAt: string;
  members: { userId: string; userName: string }[];
  commentCount?: number;
  unread?: number; // neue Beiträge seit dem letzten Öffnen (nur in der Listenansicht)
  comments?: IdeaComment[];
}

// In-App-Benachrichtigung (Erwähnung, Zuweisung, neuer Kommentar, Chat, Idee)
export interface AppNotification {
  id: string;
  kind: string; // 'ticket_assigned' | 'ticket_comment' | 'task_assigned' | 'task_comment' | 'mention' | 'chat' | 'idea'
  refType: 'ticket' | 'task' | 'conversation' | 'idea';
  refId: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

// Ein verdienter Hero-Punkt (Belohnung fürs Abschließen). Ungesehene Ereignisse
// lösen beim nächsten Öffnen die Feier-Animation mit Grund aus.
export interface HeroEvent {
  id: string;
  reason: string; // z. B. „Aufgabe erledigt", „Ticket gelöst", „Idee umgesetzt"
  refType: string;
  refId: string;
  createdAt: string;
}

// --- Phase 3: Chat ----------------------------------------------------------
export interface ConversationMember {
  userId: string;
  userName: string;
}

export interface ChatLastMessage {
  body: string;
  authorName: string;
  createdAt: string;
  attachType: 'ticket' | 'task' | 'file' | 'audio' | 'poll' | 'huddle' | null;
  deleted?: boolean; // Nachricht wurde zurückgenommen
}

export interface MessageReaction {
  userId: string;
  emoji: string;
}

export interface Conversation {
  id: string;
  kind: 'group' | 'dm';
  title: string;
  avatarUrl: string; // Gruppenbild (leer = Standard-Icon)
  createdBy: string;
  updatedAt: string;
  members: ConversationMember[];
  unread: number;
  lastMessage: ChatLastMessage | null;
}

// Präsenz-Schnappschuss für den Chat: wer ist gerade online + wer tippt in der
// geöffneten Unterhaltung. Bewusst ohne Lesebestätigung.
export interface ChatPresence {
  online: string[]; // User-IDs mit frischem Heartbeat
  typing: { userId: string; userName: string }[]; // tippt in der aktiven Unterhaltung
}

export type ChatAttachType = 'ticket' | 'task' | 'file' | 'audio' | 'poll' | 'huddle';

// Huddle (WLAN-Anruf im Slack-Style) – Audio-Raum zu einer Unterhaltung.
export interface HuddleParticipant {
  userId: string;
  userName: string;
}
export interface HuddleState {
  id: string;
  conversationId: string;
  createdBy: string;
  notes: string;
  messageId: string | null;
  startedAt: string;
  endedAt: string | null;
  recordingAt?: string | null; // Mitschreiben läuft (null = aus)
  summary?: MeetingSummary | null; // KI-Protokoll
  summaryAt?: string | null;
  transcriptCount?: number;
}

// KI-Protokoll eines Huddles (wie Notion-Meeting-Notizen).
export interface MeetingSummary {
  title: string;
  overview: string;
  actionItems: { task: string; owner: string }[];
  decisions: string[];
  sections: { heading: string; points: string[] }[];
}
export interface TranscriptLine {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

// Abstimmung (Umfrage) im Chat – wie bei WhatsApp.
export interface PollOption {
  id: string;
  text: string;
  count: number; // Anzahl Stimmen für diese Option
  mine: boolean; // habe ich selbst diese Option gewählt?
  voters: { userId: string; userName: string }[]; // leer bei anonymer Abstimmung
}
export interface Poll {
  id: string;
  question: string;
  multiple: boolean; // mehrere Antworten erlaubt
  anonymous: boolean; // Namen der Abstimmenden verbergen
  refType: 'ticket' | 'task' | null; // optional verknüpftes Ticket/Aufgabe/Termin
  refId: string | null;
  refTitle: string | null;
  totalVoters: number; // Anzahl verschiedener Abstimmender
  options: PollOption[];
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  parentId: string | null;
  authorId: string;
  authorName: string;
  body: string;
  attachType: ChatAttachType | null;
  attachId: string | null; // ticket/task: Entity-ID
  attachTitle: string | null; // Titel bzw. Dateiname
  attachUrl: string | null; // file/audio: Blob-URL
  attachMime: string | null; // file: MIME-Typ (für Vorschau/Icon)
  createdAt: string;
  editedAt?: string | null; // gesetzt = nachträglich bearbeitet
  deletedAt?: string | null; // gesetzt = für alle zurückgenommen
  reactions?: MessageReaction[]; // Emoji-Reaktionen
  replyCount?: number; // nur bei Top-Level-Nachrichten
  unreadReplies?: number; // ungelesene Thread-Antworten (Top-Level, für das Leuchten)
  poll?: Poll | null; // gesetzt, wenn attachType === 'poll'
  quoteId?: string | null; // zitierte Nachricht (WhatsApp: zur Seite wischen)
  quote?: QuotedMessage | null; // Vorschau der zitierten Nachricht (kommt fertig vom Server)
  mentionIds?: string[]; // aufgelöste @Erwähnungen dieser Nachricht
}

// Vorschau der zitierten Nachricht – bewusst nur das Nötigste, damit die Blase
// nicht die komplette Originalnachricht mitschleppt.
export interface QuotedMessage {
  id: string;
  authorId: string;
  authorName: string;
  body: string; // leer, wenn das Original gelöscht wurde
  attachType: ChatAttachType | null;
  deleted: boolean;
}

// ===========================================================================
// Statistics Center — per-Aktion getrackte Spielerwertung (Fundament)
// Nur die Roh-Zähler jeder Aktion werden gespeichert. Note, Quoten und
// Kartenwerte rechnen sich IMMER daraus (nie fest gespeichert) – genau wie die
// Liga-Tabelle sich aus den Ergebnissen ergibt. Alle Gewichte sind Testwerte
// und im Admin frei justierbar (ScoringConfig).
// ===========================================================================

// Alle zählbaren Aktionen eines Spielers in EINEM Spiel.
export interface ActionCounts {
  pass_ok: number; // angekommener Pass
  pass_fail: number; // Fehlpass
  key_pass: number; // Schlüsselpass (Teilmenge der erfolgreichen Pässe)
  assist: number; // Vorlage (letzter Pass vor dem Tor)
  shot_on: number; // Torschuss aufs Tor, gehalten
  shot_miss: number; // Fehlschuss (vorbei / Pfosten)
  shot_blocked_off: number; // eigener Schuss geblockt (offensiv)
  goal: number; // Tor – zählt automatisch als Torschuss, NICHT zusätzlich als shot_on
  goal_header: number; // Kopfballtor – reine Teilmenge von `goal` (gleiche Punkte, nur Statistik)
  dribble_won: number;
  dribble_lost: number;
  duel_won: number; // Zweikampf/Defensivduell gewonnen
  duel_lost: number; // Zweikampf verloren
  interception: number; // abgefangener Pass
  shot_blocked_def: number; // gegnerischen Schuss geblockt (defensiv)
  turnover: number; // Ballverlust
  own_goal: number; // Eigentor
  penalty_goal: number; // Strafstoßtor (Teilmenge der Tore, kein Zusatzbonus)
  save: number; // Parade (Torwart)
  save_top: number; // Glanzparade – Teilmenge von `save`, gibt einen kleinen Zusatzbonus
  gk_goal_against: number; // Gegentor als Torwart
  penalty_save: number; // gehaltener Strafstoß
  gk_position_save: number; // Standparade
  foul: number; // Foul begangen (zählt automatisch auch als verlorener Zweikampf)
  fouled: number; // gefoult worden (zählt automatisch auch als gewonnenes Dribbling)
}

export type ActionKey = keyof ActionCounts;

export type StatRole = 'field' | 'keeper';

// Eine gespeicherte Zeile: die Zähler eines Spielers in einem Spiel.
export interface MatchPlayerStat {
  dayKey: string; // Spieltag-/Event-Schlüssel, z.B. "s1:3" oder "event:testspiel-1"
  matchId: string; // Liga-Spiel-ID oder Event-Match-ID
  teamId: string; // Team-ID (Liga) oder Team-Name (Event)
  playerName: string;
  role: StatRole; // Feldspieler oder (für dieses Spiel) Torwart
  counts: ActionCounts;
}

// Rating-Regler: Note = clamp(base + factor · Rohscore, min, max).
export interface RatingRegler {
  base: number; // neutraler Startwert (6,00)
  factor: number; // Note-Änderung je Rohscore-Punkt (0,20)
  min: number; // Untergrenze (1,00)
  max: number; // Obergrenze (10,00)
  // Bremse oben: Ab „knee" (Standard 8,5) zählt jede weitere Aktion nur noch
  // anteilig – das Maximum (10,0) gibt es erst ab einer linearen Note von
  // „tenAt" (Standard 12,5). knee ≥ max = aus (wie früher linear).
  knee?: number;
  tenAt?: number;
}

// Elite-Index eines Kartenattributs: Ziel-Quote und Ziel-Menge (Index 1,00),
// dazu die Gewichte, wie stark Quote vs. Menge in den Index eingehen.
export interface CardAttrTarget {
  zielQuote: number; // Elite-Quote (z.B. 0,72 Zweikampfquote)
  zielMenge: number; // Elite-Menge pro Spiel (Index 1,00)
  gewQuote: number; // Gewicht Quote im Index
  gewMenge: number; // Gewicht Menge im Index
}

// Score-Einstellungen (Testversion – jede Zelle frei justierbar).
export interface ScoringConfig {
  points: Record<ActionKey, number>; // Rohscore-Gewicht je Aktion
  cleanSheetBonus: number; // Zu-null-Bonus für den Torwart (abgeleitet, nicht gezählt)
  hattrickBonus?: number; // einmaliger Bonus ab 3 Toren in einem Spiel (Standard 0,8)
  rating: RatingRegler;
  shotBlockFactor: number; // geblockter Offensiv-Schuss zählt als halber gehaltener Schuss
  minimums: { apps: number; passes: number; shots: number; duels: number; gk: number };
  card: {
    basis: number; // Kartenwert-Untergrenze (40)
    elite: number; // Höchstwert der Karte (94)
    totsStart: number; // ab hier TOTS (95) – nur Sonderkarten, nicht automatisch
    fullGames: number; // ab dieser Spielzahl volle Wertung (8)
    caps: { g1_2: number; g3_4: number; g5_7: number; g8plus: number }; // Kappen je Spielzahl
    // Spanne: Wie viele Punkte über der Basis ein Index von 1,00 („Ziel erreicht")
    // bringt. Größer = großzügiger (Höchstwerte leichter), kleiner = strenger.
    spanne: number;
    // Mengen-Deckel: Wie weit die Menge ÜBER dem Ziel noch belohnt wird
    // (1,0 = gar nicht, 1,5 = bis zum 1,5-fachen des Ziels).
    mengeMax: number;
    // Neutralwert (60): Wert eines Bereichs, in dem es noch KEINE Aktionen gibt.
    // Bei wenig Aktionen liegt der Wert zwischen Neutralwert und Leistung.
    neutral: number;
    // Vorlagen zählen im Passspiel auch als Schlüsselpass (Standard: ja). Nur
    // intern auf false, um alte Kartenstände nachzurechnen (siehe playerCards.ts).
    keyPassesInclAssists?: boolean;
    // Verlässlichkeit: ab so vielen Aktionen zählt ein Attribut voll. Darunter
    // wird der Wert Richtung Neutralwert gezogen (√-Kurve), damit 2 Aktionen
    // mit 100 % nicht sofort Höchstwert ergeben – und 0 Aktionen keine Strafe sind.
    vollAktionen: { pas: number; sch: number; dri: number; def: number; par: number; sic: number; stl: number };
    pas: {
      zielPassquote: number;
      zielPaesseSpiel: number;
      zielKeySpiel: number;
      zielAssistsSpiel: number;
      gewPassindex: number;
      gewKey: number;
      gewAssist: number;
      indexGewQuote: number;
      indexGewMenge: number;
    };
    sch: CardAttrTarget;
    dri: CardAttrTarget;
    def: CardAttrTarget;
    par: CardAttrTarget; // Torwart: Paraden
    sic: CardAttrTarget; // Torwart: Sicherheit (Gegentore/zu null)
    stl: CardAttrTarget; // Torwart: Stellungsspiel (Standparade/Elfmeter)
  };
  // Untergrenzen der Kartenstufen: Bronze (Standard) · Silber 65 · Gold 75 ·
  // Hero 90 (neongrüne Umrandung) · TOTS (Sonderkarte, wird manuell gesteuert –
  // automatisch max. 94, also nicht erreichbar).
  tiers: { silber: number; gold: number; hero: number; tots: number };
}

export type CardTier = 'bronze' | 'silber' | 'gold' | 'hero' | 'tots';

// Ergebnis der Quotenberechnung (null = unter dem Mindestwert, zählt nicht fürs Leaderboard).
export interface Quotas {
  passquote: number | null;
  passversuche: number;
  schussquote: number | null; // Schussqualität
  chancenverwertung: number | null;
  gesamtschuesse: number;
  zweikampfquote: number | null;
  dribblingquote: number | null;
  torwartquote: number | null;
}

// Kartenwerte eines Spielers (Saison, über alle Spiele).
export interface PlayerCard {
  role: StatRole;
  ges: number; // Gesamtwert (abgerundeter Schnitt der Teilwerte)
  tier: CardTier;
  attrs: { key: string; label: string; value: number }[]; // PAS/SCH/DRI/DEF bzw. STL/PAR/PAS/SIC
}
