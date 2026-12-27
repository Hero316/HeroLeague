import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { EventArchive, EventMatch, EventProtocolEntry, EventProtocolType } from '../src/types';
import { createEventDemo, removeEventDemo } from './_lib/eventDemo.js';
import { sql, getTeams } from './_lib/db.js';
import { deleteIfUnreferenced } from './_lib/blobStorage.js';
import { requirePermission, requireMatchWrite, requireSuperadmin, getSession, hasPermission } from './_lib/auth.js';
import { applyRosterToMatches, type RosterTeamIn } from './_lib/roster.js';
import { managerRequestCode, managerVerify, managerGetRoster, managerSaveRoster, adminGetManagers, adminSaveManagers, adminGetManagerConfig, adminSaveManagerConfig } from './_lib/managers.js';
import { getStudio, saveStudio } from './_lib/studio.js';
import { getTips, submitTip, registerRequestCode, registerVerify, adminListTippUsers, getBonus, submitBonus, adminSetBonusSolution, acceptTerms, getTippLocksPublic, adminSetTippLock, adminRemoveTips } from './_lib/tippgame.js';

const DEFAULT_TWITCH = { channel: '', isLive: false };
const DEFAULT_STREAMS = { active: false, field1: '', field2: '' };
// Getrennte Konfiguration für die echte Liga (eigene Twitch-Kanäle, eigener Schalter),
// damit Liga-Streams und Testspieltag-Streams unabhängig voneinander laufen.
const DEFAULT_LEAGUE_STREAMS = { active: false, field1: '', field2: '' };
const DEFAULT_SOCIAL = { instagram: '', tiktok: '', youtube: '' };

// Partner / Sponsoren-Logos (Sektion unten auf jeder Seite). Leere Liste =
// die Sektion erscheint gar nicht.
type PartnerTier = 'main' | 'bank' | 'gear' | 'normal';
type Partner = { id: string; name: string; logoUrl: string; linkUrl: string; tier: PartnerTier; label: string };
const DEFAULT_PARTNERS = { items: [] as Partner[] };

// Team-/Trikot-Sponsoren je Verein: Zuordnung Team-ID → Liste. Leerer Standard.
type TeamSponsor = { id: string; name: string; logoUrl: string; linkUrl: string; bg: string };
const DEFAULT_TEAM_SPONSORS: Record<string, TeamSponsor[]> = {};

// Hex-Farbe (#rgb oder #rrggbb) zulassen, sonst Vorgabe (Weiß).
function safeHexColor(input: unknown, fallback = '#ffffff'): string {
  if (typeof input !== 'string') return fallback;
  const t = input.trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(t) ? t : fallback;
}
// Eigene Hintergrundbilder der drei Hero-Slides auf der Startseite. Leer =
// das eingebaute Standard-Design bleibt.
const DEFAULT_HERO = { match: '', pom: '', table: '' };
// Countdown auf der Startseite bis zum Anstoß. `target` ist eine lokale
// datetime-local-Zeichenkette (z. B. "2026-10-04T19:00"). active=false ⇒
// Startseite ist normal.
const DEFAULT_COUNTDOWN = { active: false, target: '2026-10-04T19:00', title: 'Till Season begins' };

// News-Laufband unter der Navigation: freie Kurz-Nachrichten, die im Ticker
// hinten an die automatischen Einträge angehängt werden. Leere Liste = normal.
type NewsItem = { id: string; text: string };
// active=false ⇒ eigene Nachrichten pausiert (bleiben gespeichert, laufen aber nicht).
const DEFAULT_NEWS = { active: true, items: [] as NewsItem[] };

// Highlights: gemischte Medien-Liste (Bilder + Video-Links) + Ordner (Alben).
type HighlightMedia = { id: string; type: 'image' | 'video'; url: string; caption?: string; ratio?: number; featured?: boolean };
type HighlightAlbum = { id: string; title: string; items: HighlightMedia[]; cover?: string };
const DEFAULT_HIGHLIGHTS = { items: [] as HighlightMedia[], albums: [] as HighlightAlbum[] };

// Vorbefülltes Sonder-Event (Testspieltag 02.08.2026), standardmäßig
// AUSgeschaltet. Der Spielplan ist bereits hinterlegt – im Admin muss nur der
// Schalter „aktiv" umgelegt und später die Ergebnisse eingetragen werden.
const em = (
  id: string,
  block: number,
  field: number,
  start: string,
  end: string,
  home: string,
  away: string
) => ({ id, block, field, start, end, home, away, homeScore: null, awayScore: null });

const DEFAULT_EVENT = {
  id: 'testspiel-1',
  label: 'Testspiel 1',
  title: 'Testspieltag',
  tagline: '6 Teams · jeder gegen jeden · ab 20:30 Uhr',
  dateLabel: 'Sonntag, 2. August 2026',
  date: '2026-08-02',
  location: 'Soccer Center VS',
  teams: ['New Way F.C.', 'Süss FC', 'Phalanx United', 'Trossingen F.C.', 'FC Apex', 'FC Patchwork'],
  matches: [
    em('b1f1', 1, 1, '20:30', '20:38', 'New Way F.C.', 'Süss FC'),
    em('b1f2', 1, 2, '20:30', '20:38', 'FC Apex', 'Trossingen F.C.'),
    em('b2f1', 2, 1, '20:41', '20:49', 'FC Apex', 'FC Patchwork'),
    em('b2f2', 2, 2, '20:41', '20:49', 'Phalanx United', 'Süss FC'),
    em('b3f1', 3, 1, '20:52', '21:00', 'New Way F.C.', 'Phalanx United'),
    em('b3f2', 3, 2, '20:52', '21:00', 'FC Patchwork', 'Trossingen F.C.'),
    em('b4f1', 4, 1, '21:03', '21:11', 'New Way F.C.', 'Trossingen F.C.'),
    em('b4f2', 4, 2, '21:03', '21:11', 'FC Apex', 'Süss FC'),
    em('b5f2', 5, 2, '21:14', '21:22', 'FC Patchwork', 'Phalanx United'),
    em('b6f1', 6, 1, '21:25', '21:33', 'Süss FC', 'Trossingen F.C.'),
    em('b6f2', 6, 2, '21:25', '21:33', 'FC Apex', 'New Way F.C.'),
    em('b7f1', 7, 1, '21:36', '21:44', 'FC Patchwork', 'Süss FC'),
    em('b7f2', 7, 2, '21:36', '21:44', 'Phalanx United', 'Trossingen F.C.'),
    em('b8f1', 8, 1, '21:47', '21:55', 'FC Apex', 'Phalanx United'),
    em('b8f2', 8, 2, '21:47', '21:55', 'FC Patchwork', 'New Way F.C.'),
  ],
};

// Archiv aller Testspiele – standardmäßig eins (Testspiel 1), keins aktiv.
const DEFAULT_EVENT_ARCHIVE = { activeId: null as string | null, previewId: null as string | null, events: [DEFAULT_EVENT] };

// Kanalnamen aus einer evtl. eingefügten URL extrahieren
function normalizeChannel(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .trim()
    .replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '')
    .replace(/[/?#].*$/, '')
    .trim();
}

// Social-Eingabe zu einer aufrufbaren URL normalisieren: leere Felder bleiben
// leer, bei fehlendem Schema wird https:// vorangestellt.
function normalizeUrl(input: unknown): string {
  if (typeof input !== 'string') return '';
  const t = input.trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  return `https://${t}`;
}

const saveTwitch = requirePermission('channels')(async (req: VercelRequest, res: VercelResponse) => {
  const { channel, isLive } = req.body ?? {};
  const cfg = {
    channel: normalizeChannel(channel),
    isLive: Boolean(isLive),
  };

  await sql`
    INSERT INTO settings (key, value) VALUES ('twitch', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json(cfg);
});

// Zwei-Feld-Streams (Testspieltag). Kanalnamen normalisiert, aktiv-Schalter.
const saveStreams = requirePermission('channels')(async (req: VercelRequest, res: VercelResponse) => {
  const b = req.body ?? {};
  const cfg = {
    active: Boolean(b.active),
    field1: normalizeChannel(b.field1),
    field2: normalizeChannel(b.field2),
  };
  await sql`
    INSERT INTO settings (key, value) VALUES ('streams', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  return res.json(cfg);
});

// Auto-Replay (OBS-Einblendung): Notschalter – ein Klick im Admin schaltet die
// automatische Tor-Wiederholung auf beiden Feldern aus. Lesen öffentlich (Overlay).
const saveReplay = requirePermission('channels')(async (req: VercelRequest, res: VercelResponse) => {
  const b = req.body ?? {};
  const sec = Number(b.seconds);
  const cfg = {
    enabled: Boolean(b.enabled),
    // Wie viele Sekunden vor dem Tor das Replay zeigt (Dauer der Replay-Quelle in OBS).
    seconds: Number.isFinite(sec) ? Math.min(15, Math.max(3, Math.round(sec * 2) / 2)) : 8,
  };
  await sql`
    INSERT INTO settings (key, value) VALUES ('replay', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  return res.json(cfg);
});

const saveLeagueStreams = requirePermission('channels')(async (req: VercelRequest, res: VercelResponse) => {
  const b = req.body ?? {};
  const cfg = {
    active: Boolean(b.active),
    field1: normalizeChannel(b.field1),
    field2: normalizeChannel(b.field2),
  };
  await sql`
    INSERT INTO settings (key, value) VALUES ('leagueStreams', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  return res.json(cfg);
});

const saveSocial = requirePermission('channels')(async (req: VercelRequest, res: VercelResponse) => {
  const { instagram, tiktok, youtube } = req.body ?? {};
  const cfg = {
    instagram: normalizeUrl(instagram),
    tiktok: normalizeUrl(tiktok),
    youtube: normalizeUrl(youtube),
  };

  await sql`
    INSERT INTO settings (key, value) VALUES ('social', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json(cfg);
});

// Nur echte http(s)-Bild-URLs zulassen (kein javascript:/data: o. Ä.).
function safeImageUrl(input: unknown): string {
  if (typeof input !== 'string') return '';
  const t = input.trim();
  return /^https?:\/\//i.test(t) ? t : '';
}

// Partner-Logos speichern. NUR Super-Admin (nicht der Spiel-Admin).
const savePartners = requirePermission('partners')(async (req: VercelRequest, res: VercelResponse) => {
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  const items: Partner[] = rawItems
    .map((p: unknown, i: number) => {
      const o = (p ?? {}) as Record<string, unknown>;
      const id = typeof o.id === 'string' && o.id ? o.id : `partner-${Date.now()}-${i}`;
      // Stufe übernehmen; alte Datensätze mit `main:true` zu 'main' migrieren.
      const tier: PartnerTier =
        o.tier === 'main' || o.tier === 'bank' || o.tier === 'gear' ? o.tier : o.main ? 'main' : 'normal';
      let label = typeof o.label === 'string' ? o.label.trim().slice(0, 60) : '';
      // Bankpartner ohne eigene Überschrift bekommen eine sinnvolle Vorgabe.
      if (tier === 'bank' && !label) label = 'Offizieller Bankpartner';
      if (tier === 'gear' && !label) label = 'Schuh- & Ausrüstungspartner';
      return {
        id,
        name: typeof o.name === 'string' ? o.name.trim().slice(0, 80) : '',
        logoUrl: safeImageUrl(o.logoUrl),
        linkUrl: normalizeUrl(o.linkUrl),
        tier,
        label,
      };
    })
    // Ohne Logo ergibt ein Partner keinen Sinn – solche Einträge verwerfen.
    .filter((p: Partner) => p.logoUrl);
  const cfg = { items };

  await sql`
    INSERT INTO settings (key, value) VALUES ('partners', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json(cfg);
});

// Team-/Trikot-Sponsoren speichern. NUR Super-Admin (wie die Klub-/Kaderpflege).
// Body: { [teamId]: TeamSponsor[] }. Sponsoren ohne Logo werden verworfen,
// leere Team-Listen fallen weg.
const saveTeamSponsors = requirePermission('clubs')(async (req: VercelRequest, res: VercelResponse) => {
  const raw = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
  const out: Record<string, TeamSponsor[]> = {};
  for (const [teamId, list] of Object.entries(raw)) {
    if (typeof teamId !== 'string' || !Array.isArray(list)) continue;
    const cleaned: TeamSponsor[] = list
      .map((s: unknown, i: number) => {
        const o = (s ?? {}) as Record<string, unknown>;
        return {
          id: typeof o.id === 'string' && o.id ? o.id : `s-${Date.now()}-${i}`,
          name: typeof o.name === 'string' ? o.name.trim().slice(0, 80) : '',
          logoUrl: safeImageUrl(o.logoUrl),
          linkUrl: normalizeUrl(o.linkUrl),
          bg: safeHexColor(o.bg),
        };
      })
      .filter((s: TeamSponsor) => s.logoUrl);
    if (cleaned.length) out[teamId] = cleaned;
  }

  await sql`
    INSERT INTO settings (key, value) VALUES ('team-sponsors', ${JSON.stringify(out)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json(out);
});

// Hero-Hintergrundbilder speichern (nur http(s)-URLs; leere Felder = Standard).
const saveHero = requirePermission('homepage')(async (req: VercelRequest, res: VercelResponse) => {
  const { match, pom, table } = req.body ?? {};
  const pick = (v: unknown) => {
    const url = normalizeUrl(v);
    return /^https?:\/\//i.test(url) ? url : '';
  };
  // Reihenfolge der Slides: nur bekannte Arten, jede einmal, Rest in Standard-Reihenfolge.
  const KINDS = ['match', 'pom', 'table'];
  const rawOrder: unknown[] = Array.isArray(req.body?.order) ? req.body.order : [];
  const order = rawOrder.filter((k, i): k is string => typeof k === 'string' && KINDS.includes(k) && rawOrder.indexOf(k) === i);
  for (const k of KINDS) if (!order.includes(k)) order.push(k);
  const cfg = { match: pick(match), pom: pick(pom), table: pick(table), order };

  await sql`
    INSERT INTO settings (key, value) VALUES ('hero', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json(cfg);
});

// Countdown-Konfiguration speichern.
const saveCountdown = requirePermission('homepage')(async (req: VercelRequest, res: VercelResponse) => {
  const b = req.body ?? {};
  const target = typeof b.target === 'string' && b.target.trim() ? b.target.trim().slice(0, 40) : DEFAULT_COUNTDOWN.target;
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const cfg = {
    active: Boolean(b.active),
    target,
    title: typeof b.title === 'string' ? b.title.trim().slice(0, 60) : DEFAULT_COUNTDOWN.title,
    // Kleine Zeile über den Zahlen (leer = gleicher Text wie das große Wort dahinter).
    kicker: str(b.kicker, 60),
    // Großes, halb durchsichtiges Wort hinter den Zahlen (leer = keins).
    backdrop: str(b.backdrop, 24),
    // Opening Night: goldene Farbwelt + Anmelde-Taste direkt unter dem Timer.
    gold: Boolean(b.gold),
    ctaLabel: str(b.ctaLabel, 40),
    ctaTicketKey: str(b.ctaTicketKey, 60),
  };

  await sql`
    INSERT INTO settings (key, value) VALUES ('countdown', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json(cfg);
});

// YouTube-Video auf der Startseite speichern. Nur echte YouTube-Video-Links.
const DEFAULT_HOME_VIDEO = { active: false, url: '', title: 'Unser Jahr 2026' };
const YT_VIDEO_LINK = /^https?:\/\/((www\.|m\.)?youtube\.com\/(watch\?([^#]*&)?v=|shorts\/|embed\/)|youtu\.be\/)[\w-]{11}(?![\w-])/i;
const saveHomeVideo = requirePermission('homepage')(async (req: VercelRequest, res: VercelResponse) => {
  const b = req.body ?? {};
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const cfg = {
    active: Boolean(b.active),
    url: normalizeUrl(b.url).slice(0, 300),
    title: str(b.title, 40),
  };
  if (cfg.url && !YT_VIDEO_LINK.test(cfg.url)) return res.status(400).json({ error: 'Das ist kein YouTube-Video-Link.' });
  if (cfg.active && !cfg.url) return res.status(400).json({ error: 'Bitte erst einen YouTube-Link einfügen.' });

  await sql`
    INSERT INTO settings (key, value) VALUES ('home-video', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json(cfg);
});

// Gedenkseite statt der normalen Startseite (Backoffice → Startseite). Die Einstellungen
// der normalen Startseite (Video, Countdown …) werden hier nie angefasst.
const DEFAULT_HOME_MEMORIAL = {
  active: false,
  name: 'Robert Vorih',
  place: 'Soccer Center VS',
  text: 'In seiner Halle ist die HERO League zu Hause. Unsere Gedanken sind bei seiner Familie.',
  url: 'https://www.gofundme.com/f/in-tiefer-trauer-vereint-unterstutzung-fur-roberts-familie',
  note: 'Der Spendenaufruf läuft über GoFundMe. Gestartet hat ihn eine Freundin der Familie.',
};
const saveHomeMemorial = requirePermission('homepage')(async (req: VercelRequest, res: VercelResponse) => {
  const b = req.body ?? {};
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const cfg = {
    active: Boolean(b.active),
    name: str(b.name, 60),
    place: str(b.place, 60),
    text: str(b.text, 300),
    url: normalizeUrl(b.url).slice(0, 300),
    note: str(b.note, 160),
  };
  if (!cfg.name) return res.status(400).json({ error: 'Bitte einen Namen eintragen.' });
  if (!/^https:\/\/(www\.)?gofundme\.com\/\S+$/i.test(cfg.url)) return res.status(400).json({ error: 'Bitte den vollständigen GoFundMe-Link eintragen.' });

  await sql`
    INSERT INTO settings (key, value) VALUES ('home-memorial', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json(cfg);
});

// News-Liste säubern: nur Einträge mit Text übernehmen, jeweils gekürzt.
function normalizeNews(body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const raw = Array.isArray(b.items) ? b.items : [];
  const items: NewsItem[] = raw
    .map((r, i) => {
      const o = (r ?? {}) as Record<string, unknown>;
      const text = (typeof o.text === 'string' ? o.text : '').trim().slice(0, 280);
      const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : `news-${Date.now()}-${i}`;
      return { id, text };
    })
    .filter((n) => n.text)
    .slice(0, 30);
  // Fehlt der Schalter (Altbestand), gelten die News als aktiv.
  return { active: b.active !== false, items };
}

const saveNews = requirePermission('homepage')(async (req: VercelRequest, res: VercelResponse) => {
  const cfg = normalizeNews(req.body);
  await sql`
    INSERT INTO settings (key, value) VALUES ('news', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  return res.json(cfg);
});

// Ganzzahl-Score oder null
function toScore(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

// --- Schiri-Protokoll (Testspiel) -------------------------------------------
// Anpfiff, Tore (immer mit Team), Pause, Abpfiff, Feldwechsel – jeweils mit der
// echten Uhrzeit des Geräts (`at`) und dem Eingang beim Server (`serverAt`).
// Daraus entsteht später die Schnittliste für die Spiel-Videos.
const PROTOCOL_TYPES: EventProtocolType[] = ['kickoff', 'goal', 'goal_undo', 'pause', 'resume', 'end', 'field'];
const PROTOCOL_MAX = 500;

function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// Einen Eintrag prüfen. Ungültige Einträge (unbekannter Typ, keine gültige Zeit,
// Tor ohne Team) ergeben null und werden nicht gespeichert.
function normalizeProtocolEntry(raw: unknown): EventProtocolEntry | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const type = str(o.type) as EventProtocolType;
  if (!PROTOCOL_TYPES.includes(type)) return null;
  const at = isoOrNull(o.at);
  if (!at) return null;
  const entry: EventProtocolEntry = { type, at };
  const serverAt = isoOrNull(o.serverAt);
  if (serverAt) entry.serverAt = serverAt;
  const team = str(o.team);
  if (type === 'goal' || type === 'goal_undo') {
    if (team !== 'home' && team !== 'away') return null;
    entry.team = team;
  }
  const f = Number(o.field);
  if (o.field !== undefined && o.field !== null && Number.isInteger(f) && f >= 1 && f <= 9) entry.field = f;
  return entry;
}

function normalizeProtocol(v: unknown): EventProtocolEntry[] {
  return (Array.isArray(v) ? v : [])
    .map(normalizeProtocolEntry)
    .filter((e): e is EventProtocolEntry => !!e)
    .slice(0, PROTOCOL_MAX);
}

// Ein einzelnes Event säubern (nur erwartete Felder übernehmen).
function normalizeEvent(body: unknown, index = 0) {
  const b = (body ?? {}) as Record<string, unknown>;
  const matches = Array.isArray(b.matches) ? b.matches : [];
  return {
    id: str(b.id).trim() || `testspiel-${index + 1}`,
    label: str(b.label).trim() || `Testspiel ${index + 1}`,
    title: str(b.title, 'Testspieltag').trim() || 'Testspieltag',
    tagline: str(b.tagline).trim(),
    dateLabel: str(b.dateLabel).trim(),
    // Echtes Kalenderdatum (YYYY-MM-DD) für die Aufgaben-Kalender-Markierung.
    date: /^\d{4}-\d{2}-\d{2}$/.test(str(b.date).trim()) ? str(b.date).trim() : '',
    location: str(b.location).trim(),
    // Welche Zuschauer-Ticket-Anmeldung zu DIESEM Testspieltag gehört. Leer =
    // keine; dann erscheint auf der Seite auch kein Ticket-Knopf (statt auf eine
    // fremde Veranstaltung zu zeigen).
    ticketKey: str(b.ticketKey).trim().slice(0, 60),
    // Optionales Kopf-Hintergrundbild (Blob-URL). Leer = kein Bild.
    heroImage: str(b.heroImage).trim(),
    teams: Array.isArray(b.teams) ? b.teams.map((t) => str(t).trim()).filter(Boolean) : [],
    // Eigener Kader je Event-Team (namensbasiert, getrennt von der Liga).
    rosters: (Array.isArray(b.rosters) ? b.rosters : [])
      .map((raw) => {
        const r = (raw ?? {}) as Record<string, unknown>;
        const players = (Array.isArray(r.players) ? r.players : [])
          .map((praw) => {
            const p = (praw ?? {}) as Record<string, unknown>;
            const num = Number(p.number);
            const player: Record<string, unknown> = { name: str(p.name).trim() };
            const img = str(p.imageUrl).trim();
            if (img) player.imageUrl = img;
            if (str(p.number) !== '' && Number.isFinite(num)) player.number = Math.trunc(num);
            if (p.goalkeeper) player.goalkeeper = true;
            if (p.captain) player.captain = true;
            return player;
          })
          .filter((p) => p.name);
        return { team: str(r.team).trim(), players };
      })
      .filter((r) => r.team),
    matches: matches.map((raw, i) => {
      const m = (raw ?? {}) as Record<string, unknown>;
      const arr = (v: unknown) => (Array.isArray(v) ? v : []);
      return {
        id: str(m.id) || `m${i}`,
        block: Number.isFinite(Number(m.block)) ? Number(m.block) : 0,
        field: Number.isFinite(Number(m.field)) ? Number(m.field) : 0,
        start: str(m.start),
        end: str(m.end),
        home: str(m.home).trim(),
        away: str(m.away).trim(),
        homeScore: toScore(m.homeScore),
        awayScore: toScore(m.awayScore),
        status: ['geplant', 'live', 'beendet'].includes(str(m.status)) ? (str(m.status) as string) : 'geplant',
        liveStartedAt: typeof m.liveStartedAt === 'string' ? m.liveStartedAt : null,
        durationMinutes: Number.isFinite(Number(m.durationMinutes)) && str(m.durationMinutes) !== '' ? Math.max(1, Math.min(120, Math.trunc(Number(m.durationMinutes)))) : undefined,
        pausedAt: typeof m.pausedAt === 'string' ? m.pausedAt : null,
        absentees: arr(m.absentees)
          .map((s) => {
            const o = (s ?? {}) as Record<string, unknown>;
            return { player: str(o.player).trim(), team: str(o.team).trim() };
          })
          .filter((s) => s.player),
        scorers: arr(m.scorers)
          .map((s) => {
            const o = (s ?? {}) as Record<string, unknown>;
            return { player: str(o.player).trim(), team: str(o.team).trim(), assist: str(o.assist).trim() };
          })
          .filter((s) => s.player),
        bestPlayers: arr(m.bestPlayers)
          .map((s) => {
            const o = (s ?? {}) as Record<string, unknown>;
            return { player: str(o.player).trim(), team: str(o.team).trim() };
          })
          .filter((s) => s.player),
        goalkeepers: arr(m.goalkeepers)
          .map((s) => {
            const o = (s ?? {}) as Record<string, unknown>;
            return { player: str(o.player).trim(), team: str(o.team).trim() };
          })
          .filter((s) => s.player),
        // Schiri-Protokoll: MUSS hier stehen, sonst löscht das Speichern es stillschweigend.
        protocol: normalizeProtocol(m.protocol),
      };
    }),
  };
}

// Ganzes Archiv säubern (Liste von Events + activeId).
function normalizeArchive(body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const events = (Array.isArray(b.events) ? b.events : []).map((e, i) => normalizeEvent(e, i));
  const ids = new Set(events.map((e) => e.id));
  const activeId = typeof b.activeId === 'string' && ids.has(b.activeId) ? b.activeId : null;
  const previewId = typeof b.previewId === 'string' && ids.has(b.previewId) ? b.previewId : null;
  return { activeId, previewId, events };
}

// Gespeicherten Wert in ein Archiv umwandeln – inkl. Migration vom alten
// Einzel-Event-Format (ohne `events`-Liste) auf das neue Archiv-Format.
function toArchive(stored: unknown) {
  if (!stored || typeof stored !== 'object') return DEFAULT_EVENT_ARCHIVE;
  const s = stored as Record<string, unknown>;
  if (Array.isArray(s.events)) return normalizeArchive(s);
  // Alt-Format: ein einzelnes Event -> in ein Archiv verpacken.
  const single = normalizeEvent(s, 0);
  return { activeId: s.active ? single.id : null, previewId: null, events: [single] };
}

// Event-Archiv sicher ändern: lesen, ändern und nur schreiben, wenn der Wert in der
// Zwischenzeit unverändert ist – sonst neu lesen und nochmal (z. B. zwei Schiris
// tragen im selben Moment ein Tor ein: beide Tore bleiben erhalten).
async function updateEventArchive(
  mutate: (archive: EventArchive) => { status: number; error: string } | void,
): Promise<{ ok: true; archive: ReturnType<typeof normalizeArchive> } | { ok: false; status: number; error: string }> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const rows = await sql`SELECT value FROM settings WHERE key = 'event'`;
    const raw = rows[0]?.value;
    const archive = toArchive(raw) as EventArchive;
    const err = mutate(archive);
    if (err) return { ok: false, ...err };
    const next = normalizeArchive(archive);
    const written = raw === undefined
      ? await sql`INSERT INTO settings (key, value) VALUES ('event', ${JSON.stringify(next)}::jsonb) ON CONFLICT (key) DO NOTHING RETURNING 1`
      : await sql`UPDATE settings SET value = ${JSON.stringify(next)}::jsonb WHERE key = 'event' AND value = ${JSON.stringify(raw)}::jsonb RETURNING 1`;
    if (written.length) return { ok: true, archive: next };
  }
  return { ok: false, status: 409, error: 'Gerade wird viel gleichzeitig gespeichert – bitte nochmal versuchen.' };
}

const saveEvent = requirePermission('channels', 'tracking')(async (req: VercelRequest, res: VercelResponse) => {
  const archive = normalizeArchive(req.body);
  // Das Schiri-Protokoll wird NUR über den Schiedsrichtermodus angehängt. Beim
  // Speichern des ganzen Archivs (Backoffice) immer den gespeicherten Stand
  // behalten – so kann ein älterer Bearbeitungsstand es weder löschen noch fälschen.
  const storedRows = await sql`SELECT value FROM settings WHERE key = 'event'`;
  const stored = toArchive(storedRows[0]?.value) as EventArchive;
  const storedProtocol = new Map<string, EventProtocolEntry[]>();
  for (const ev of stored.events) {
    for (const m of ev.matches) if (m.protocol?.length) storedProtocol.set(`${ev.id}|${m.id}`, m.protocol);
  }
  for (const ev of archive.events) {
    for (const m of ev.matches) m.protocol = storedProtocol.get(`${ev.id}|${m.id}`) ?? [];
  }
  await sql`
    INSERT INTO settings (key, value) VALUES ('event', ${JSON.stringify(archive)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  return res.json(archive);
});

// Ein EINZELNES Event-Spiel aktualisieren (Schiedsrichtermodus: live schalten,
// Tore, bester Spieler, Pause/Abpfiff). Bewusst match-granular und mit
// requireMatchWrite, damit auch Schiedsrichter (nicht nur Staff) Testspiele
// live pfeifen dürfen – ohne das komplette Event-Archiv überschreiben zu können.
const saveEventMatch = requireMatchWrite(async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as { eventId?: unknown; matchId?: unknown; patch?: unknown };
  const eventId = str(b.eventId).trim();
  const matchId = str(b.matchId).trim();
  if (!eventId || !matchId) return res.status(400).json({ error: 'eventId und matchId sind Pflicht.' });
  const patch = (b.patch && typeof b.patch === 'object' ? b.patch : {}) as Record<string, unknown>;
  // Schiri-Protokoll: nur gültige Einträge (Tor ohne Team fliegt raus). Die
  // Eingangszeit einmal festhalten – auch wenn updateEventArchive wegen
  // Gleichzeitigkeit mehrfach läuft, bleibt sie gleich.
  const addProtocol = (Array.isArray(patch.protocolAdd) ? patch.protocolAdd : [])
    .slice(0, 20)
    .map(normalizeProtocolEntry)
    .filter((e): e is EventProtocolEntry => !!e);
  const receivedAt = new Date().toISOString();

  // Match-Form (playerName/teamId) -> Event-Form (player/team).
  const mapScorers = (v: unknown) =>
    (Array.isArray(v) ? v : [])
      .map((raw) => {
        const o = (raw ?? {}) as Record<string, unknown>;
        const out: { player: string; team: string; assist?: string } = {
          player: str(o.playerName ?? o.player).trim(),
          team: str(o.teamId ?? o.team).trim(),
        };
        const assist = str(o.assistName ?? o.assist).trim();
        if (assist) out.assist = assist;
        return out;
      })
      .filter((s) => s.team);
  const mapAwards = (v: unknown) =>
    (Array.isArray(v) ? v : [])
      .map((raw) => {
        const o = (raw ?? {}) as Record<string, unknown>;
        return { player: str(o.playerName ?? o.player).trim(), team: str(o.teamId ?? o.team).trim() };
      })
      .filter((a) => a.team);

  const result = await updateEventArchive((archive) => {
  const ev = archive.events.find((e) => e.id === eventId);
  if (!ev) return { status: 404, error: 'Testspiel nicht gefunden.' };
  const m = ev.matches.find((mm) => mm.id === matchId) as EventMatch | undefined;
  if (!m) return { status: 404, error: 'Spiel nicht gefunden.' };

  if ('homeScore' in patch) m.homeScore = toScore(patch.homeScore);
  if ('awayScore' in patch) m.awayScore = toScore(patch.awayScore);
  if ('scorers' in patch) m.scorers = mapScorers(patch.scorers);
  if ('bestPlayers' in patch) m.bestPlayers = mapAwards(patch.bestPlayers);
  if ('goalkeepers' in patch) m.goalkeepers = mapAwards(patch.goalkeepers);
  if ('absentees' in patch) m.absentees = mapAwards(patch.absentees);
  // Schiri: Spiel auf ein anderes Feld verlegen (Overlay/Stream folgen sofort).
  if ('field' in patch) {
    const f = Number(patch.field);
    if (Number.isInteger(f) && f >= 1 && f <= 9) m.field = f;
  }
  if ('durationMinutes' in patch) {
    const d = Number(patch.durationMinutes);
    if (Number.isFinite(d)) m.durationMinutes = Math.max(1, Math.min(120, Math.trunc(d)));
  }

  // Live-Logik wie bei den echten Spielen (liveStartedAt / pausedAt).
  if ('status' in patch) {
    const status = (['geplant', 'live', 'beendet'].includes(str(patch.status)) ? str(patch.status) : m.status) as EventMatch['status'];
    m.status = status;
    if (status === 'live') {
      if (!m.liveStartedAt) m.liveStartedAt = new Date().toISOString();
    } else {
      m.liveStartedAt = null;
      m.pausedAt = null;
    }
  }
  if ('pausedAt' in patch) {
    const wasPaused = m.pausedAt;
    const now = typeof patch.pausedAt === 'string' ? patch.pausedAt : null;
    if (now === null && wasPaused && m.liveStartedAt) {
      const pausedMs = Date.now() - new Date(wasPaused).getTime();
      if (pausedMs > 0) m.liveStartedAt = new Date(new Date(m.liveStartedAt).getTime() + pausedMs).toISOString();
    }
    m.pausedAt = now;
  }
  // Schiri-Protokoll: nur anhängen, nie überschreiben. serverAt setzt der Server.
  if (addProtocol.length) {
    const current = normalizeProtocol(m.protocol);
    const room = Math.max(0, PROTOCOL_MAX - current.length);
    m.protocol = current.concat(addProtocol.slice(0, room).map((e) => ({ ...e, serverAt: receivedAt })));
  }
  });
  if ('error' in result) return res.status(result.status).json({ error: result.error });
  return res.json(result.archive);
});

// EIN neues Testspiel ans Archiv ANHÄNGEN (statt das ganze Archiv zu ersetzen).
// Bestehende Events, activeId und ein schon gesetztes previewId bleiben unberührt.
// preview:true setzt das neue Event als Vorschau (nur Super-Admins), falls noch
// keine Vorschau gesetzt ist.
const addEvent = requirePermission('channels', 'tracking')(async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as { event?: unknown; preview?: unknown };
  const ev = normalizeEvent(b.event, 0);
  const id = str((b.event as Record<string, unknown> | undefined)?.id).trim();
  if (!id) return res.status(400).json({ error: 'event.id ist Pflicht.' });
  ev.id = id;
  for (const m of ev.matches) m.protocol = [];
  const result = await updateEventArchive((archive) => {
    if (archive.events.some((e) => e.id === id)) return { status: 409, error: 'Ein Testspiel mit dieser ID gibt es schon.' };
    archive.events.push(ev as unknown as EventArchive['events'][number]);
    if (b.preview === true && !archive.previewId) archive.previewId = id;
  });
  if ('error' in result) return res.status(result.status).json({ error: result.error });
  return res.json(result.archive);
});

// Anwesenheit (wer ist da) + Torwart für ein Testspiel setzen – schreibt die
// Abwesenden (Kader minus Anwesende) und den Torwart je Team auf ALLE Spiele
// des Events. requireMatchWrite (auch Schiedsrichter), wie bei den echten Spielen.
const saveEventAttendance = requireMatchWrite(async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as { eventId?: unknown; teams?: unknown; minutes?: unknown };
  const eventId = str(b.eventId).trim();
  if (!eventId) return res.status(400).json({ error: 'eventId ist Pflicht.' });
  const teamsIn = (b.teams && typeof b.teams === 'object' ? b.teams : {}) as Record<string, { present?: unknown; goalkeeper?: unknown }>;
  const minutes = Number.isFinite(Number(b.minutes)) && str(b.minutes) !== '' ? Math.max(1, Math.min(120, Math.trunc(Number(b.minutes)))) : null;

  const nrm = (s: string) => s.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  const leagueTeams = await getTeams();

  const result = await updateEventArchive((archive) => {
  const ev = archive.events.find((e) => e.id === eventId);
  if (!ev) return { status: 404, error: 'Testspiel nicht gefunden.' };
  const rosterNamesOf = (teamName: string): string[] => {
    const own = ev.rosters?.find((r) => nrm(r.team) === nrm(teamName))?.players;
    if (own && own.length) return own.map((p) => p.name).filter(Boolean);
    const lg = leagueTeams.find((t) => nrm(t.name) === nrm(teamName))?.spielerliste;
    return (lg ?? []).map((p) => p.name).filter(Boolean);
  };
  const cfgFor = (teamName: string) => {
    const hit = Object.entries(teamsIn).find(([k]) => nrm(k) === nrm(teamName));
    if (!hit) return null;
    const v = hit[1] || {};
    return {
      present: new Set((Array.isArray(v.present) ? v.present : []).map((x) => str(x).trim()).filter(Boolean)),
      goalkeeper: str(v.goalkeeper).trim(),
    };
  };

  for (const m of ev.matches as EventMatch[]) {
    if (minutes !== null) m.durationMinutes = minutes;
    for (const teamName of [m.home, m.away]) {
      const cfg = cfgFor(teamName);
      if (!cfg) continue;
      const roster = rosterNamesOf(teamName);
      const absent = roster.filter((n) => !cfg.present.has(n)).map((player) => ({ player, team: teamName }));
      m.absentees = [...(m.absentees ?? []).filter((a) => nrm(a.team) !== nrm(teamName)), ...absent];
      m.goalkeepers = [
        ...(m.goalkeepers ?? []).filter((g) => nrm(g.team) !== nrm(teamName)),
        ...(cfg.goalkeeper ? [{ player: cfg.goalkeeper, team: teamName }] : []),
      ];
    }
  }
  });
  if ('error' in result) return res.status(result.status).json({ error: result.error });
  return res.json(result.archive);
});

// Testspiel-Demo befüllen/entfernen (nur Super-Admin). Legt ein separates
// Demo-Event an (nur für Super-Admins sichtbar), lässt das echte Testspiel in Ruhe.
const eventDemo = requireSuperadmin(async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as { action?: unknown; sourceEventId?: unknown };
  try {
    if (str(b.action) === 'remove') return res.json(await removeEventDemo());
    return res.json(await createEventDemo(str(b.sourceEventId).trim()));
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Demo-Fehler' });
  }
});

// Ein einzelnes Medien-Item säubern.
function normalizeMediaItem(raw: unknown, i: number): HighlightMedia | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const url = normalizeUrl(o.url);
  if (!url) return null;
  const type = o.type === 'video' ? 'video' : 'image';
  const caption = str(o.caption).trim();
  const ratio = Number(o.ratio);
  return {
    id: str(o.id).trim() || `hl-${Date.now()}-${i}`,
    type,
    url,
    ...(caption ? { caption } : {}),
    ...(Number.isFinite(ratio) && ratio > 0 ? { ratio } : {}),
    ...(o.featured === true ? { featured: true } : {}),
  };
}

function normalizeMediaList(raw: unknown): HighlightMedia[] {
  return (Array.isArray(raw) ? raw : [])
    .map((r, i) => normalizeMediaItem(r, i))
    .filter((m): m is HighlightMedia => !!m);
}

// Highlights säubern – inkl. Migration vom alten Format `{ clip, images }`
// bzw. `{ items }` (ohne Alben) auf `{ items, albums }`.
function normalizeHighlights(body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;

  if (Array.isArray(b.items) || Array.isArray(b.albums)) {
    const items = normalizeMediaList(b.items);
    const albums: HighlightAlbum[] = (Array.isArray(b.albums) ? b.albums : []).map((raw, i): HighlightAlbum => {
      const a = (raw ?? {}) as Record<string, unknown>;
      const cover = normalizeUrl(a.cover);
      return {
        id: str(a.id).trim() || `alb-${Date.now()}-${i}`,
        title: str(a.title).trim() || `Ordner ${i + 1}`,
        items: normalizeMediaList(a.items),
        ...(cover ? { cover } : {}),
      };
    });
    return { items, albums };
  }

  // Ur-Alt-Format: erst der Clip (als Video), dann die Bilder.
  const items: HighlightMedia[] = [];
  const clipRaw = b.clip;
  const clipUrl = normalizeUrl(
    typeof clipRaw === 'string' ? clipRaw : (clipRaw as Record<string, unknown> | null | undefined)?.url
  );
  if (clipUrl) items.push({ id: `hl-${Date.now()}-clip`, type: 'video', url: clipUrl });
  const rawImages = Array.isArray(b.images) ? b.images : [];
  rawImages.forEach((raw, i) => {
    const o = (raw ?? {}) as Record<string, unknown>;
    const url = normalizeUrl(o.url);
    if (!url) return;
    const caption = str(o.caption).trim();
    items.push({ id: str(o.id).trim() || `hl-${Date.now()}-${i}`, type: 'image', url, ...(caption ? { caption } : {}) });
  });
  return { items, albums: [] as HighlightAlbum[] };
}

// Alle Blob-Links in einem Galerie-Stand (Fotos, Videos, Vorschaubilder, Titelbilder).
const blobLinks = (v: unknown) =>
  new Set(JSON.stringify(v ?? null).match(/https?:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/[^"\s]+/gi) ?? []);

const saveHighlights = requirePermission('highlights')(async (req: VercelRequest, res: VercelResponse) => {
  const cfg = normalizeHighlights(req.body);
  const before = await sql`SELECT value FROM settings WHERE key = 'highlights'`;
  await sql`
    INSERT INTO settings (key, value) VALUES ('highlights', ${JSON.stringify(cfg)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  // Gelöschte Fotos/Ordner: Dateien aus dem Speicher entfernen – aber nur, wenn
  // sie sonst nirgends mehr benutzt werden (Prüfung über die ganze Datenbank).
  const now = blobLinks(cfg);
  const removed = [...blobLinks(before[0]?.value)].filter((u) => !now.has(u));
  if (removed.length) await deleteIfUnreferenced(removed);
  return res.json(cfg);
});

// --- Abend-Aufstellung (Schiedsrichtermodus) -------------------------------
// Pro Spieltag-Abend wird je Team festgelegt, wer anwesend ist und wer im Tor
// steht, plus die Spieldauer (Countdown). Alles liegt in EINEM settings-Eintrag
// (key 'roster'), Schlüssel `${seasonId}:${matchday}`. Beim Speichern wird die
// Aufstellung zusätzlich auf die Einzelspiele übertragen (Abwesende = Kader
// minus anwesend, Torwart je Team), damit Tabelle/Statistik/Punkte stimmen.

function normalizeRosterPayload(body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  const teamsRaw = (b.teams ?? {}) as Record<string, unknown>;
  const teams: Record<string, RosterTeamIn> = {};
  for (const [teamId, val] of Object.entries(teamsRaw)) {
    const o = (val ?? {}) as Record<string, unknown>;
    const present = Array.isArray(o.present) ? o.present.map((p) => str(p).trim()).filter(Boolean) : [];
    const goalkeeper = str(o.goalkeeper).trim();
    teams[teamId] = goalkeeper ? { present, goalkeeper } : { present };
  }
  // Optionale Trikotnummern-Änderungen: teamId → Spielername → Nummer|null.
  const numbersRaw = (b.numbers ?? {}) as Record<string, unknown>;
  const numbers: Record<string, Record<string, number | null>> = {};
  for (const [teamId, val] of Object.entries(numbersRaw)) {
    const o = (val ?? {}) as Record<string, unknown>;
    const map: Record<string, number | null> = {};
    for (const [name, num] of Object.entries(o)) {
      const nm = str(name).trim();
      if (!nm) continue;
      if (num === null) map[nm] = null;
      else {
        const n = Number(num);
        if (Number.isFinite(n)) map[nm] = Math.min(999, Math.max(0, Math.floor(n)));
      }
    }
    if (Object.keys(map).length) numbers[teamId] = map;
  }
  const matchdayNum = Number(b.matchday);
  const minutesNum = Number(b.minutes);
  return {
    seasonId: str(b.seasonId).trim(),
    matchday: Number.isInteger(matchdayNum) ? matchdayNum : NaN,
    minutes: Number.isFinite(minutesNum) ? Math.min(120, Math.max(1, Math.floor(minutesNum))) : 8,
    teams,
    numbers,
  };
}

const saveRoster = requireMatchWrite(async (req: VercelRequest, res: VercelResponse) => {
  const { seasonId, matchday, minutes, teams, numbers } = normalizeRosterPayload(req.body);
  if (!seasonId || !Number.isInteger(matchday) || matchday < 1 || matchday > 99) {
    return res.status(400).json({ error: 'Ungültige Saison/Spieltag-Angabe.' });
  }

  // 1) Aufstellung im settings-Speicher ablegen (Schlüssel season:matchday).
  const rows = await sql`SELECT value FROM settings WHERE key = 'roster'`;
  const stored = rows[0]?.value;
  const map = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  // Teams, die NICHT mitgeschickt werden (z. B. vom Manager auf /kader gemeldet),
  // bleiben erhalten.
  const prevEntry = map[`${seasonId}:${matchday}`] as { teams?: Record<string, unknown> } | undefined;
  map[`${seasonId}:${matchday}`] = { minutes, teams: { ...(prevEntry?.teams ?? {}), ...teams } };
  await sql`
    INSERT INTO settings (key, value) VALUES ('roster', ${JSON.stringify(map)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  // 2) Auf die Einzelspiele übertragen (nur die Teams aus der Aufstellung; der
  //    Gegner und bereits erfasste Torschützen/beste Spieler bleiben unberührt).
  await applyRosterToMatches(seasonId, matchday, teams, minutes);
  const allTeams = await getTeams();

  // 3) Optional: Trikotnummern anpassen (nur übergebene Teams/Spieler). Nummer|null
  //    ⇒ setzen bzw. entfernen. Übrige Kaderdaten (Name, Foto) bleiben unberührt.
  for (const [teamId, map] of Object.entries(numbers)) {
    const team = allTeams.find((t) => t.id === teamId);
    if (!team) continue;
    let changed = false;
    const roster = (team.spielerliste ?? []).map((p) => {
      if (!Object.prototype.hasOwnProperty.call(map, p.name)) return p;
      const next = map[p.name] === null ? undefined : (map[p.name] as number);
      if (next === p.number) return p;
      changed = true;
      // Alle übrigen Angaben (Foto, Freisteller, Kapitän, Torwart) behalten –
      // nur die Nummer ändert sich.
      const base = { ...p };
      if (next === undefined) delete base.number;
      else base.number = next;
      return base;
    });
    if (changed) {
      await sql`UPDATE teams SET spielerliste = ${JSON.stringify(roster)}::jsonb WHERE id = ${teamId}`;
    }
  }

  return res.json({ ok: true, minutes, teams });
});

// --- Mini-Game „Hero Kicker" – Bestenliste ---------------------------------
// Pro Nutzer eine Bilanz gegen die KI (Spiele/Siege/Tore), abgelegt in EINEM
// settings-Eintrag (key 'game'), Schlüssel = userId. Identität kommt aus der
// Login-Session (nicht aus dem Body) – niemand kann sich als jemand anderes
// eintragen. Gelesen wird als sortierte Rangliste, jeder sieht die Scores der
// anderen.
type GameStat = {
  name: string;
  plays: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number; // erzielte Tore gesamt
  ga: number; // kassierte Tore gesamt
  bestWin: number; // größte Tordifferenz in einem Sieg
  updatedAt: string;
};

function emptyGameStat(name: string): GameStat {
  return { name, plays: 0, wins: 0, draws: 0, losses: 0, gf: 0, ga: 0, bestWin: 0, updatedAt: '' };
}

// Punkte für die Rangliste: 3 pro Sieg, 1 pro Remis; Tordifferenz als Feinsortierung.
function gamePoints(s: GameStat): number {
  return s.wins * 3 + s.draws;
}

// Gespeicherte Map (userId → GameStat) in eine sortierte Rangliste umwandeln.
function toGameBoard(stored: unknown) {
  const map = (stored && typeof stored === 'object' ? stored : {}) as Record<string, Partial<GameStat>>;
  const rows = Object.entries(map).map(([userId, v]) => {
    const s = { ...emptyGameStat(str(v?.name)), ...v } as GameStat;
    return {
      userId,
      name: str(s.name) || 'Spieler',
      plays: Math.max(0, Math.floor(Number(s.plays) || 0)),
      wins: Math.max(0, Math.floor(Number(s.wins) || 0)),
      draws: Math.max(0, Math.floor(Number(s.draws) || 0)),
      losses: Math.max(0, Math.floor(Number(s.losses) || 0)),
      gf: Math.max(0, Math.floor(Number(s.gf) || 0)),
      ga: Math.max(0, Math.floor(Number(s.ga) || 0)),
      bestWin: Math.max(0, Math.floor(Number(s.bestWin) || 0)),
      points: 0,
    };
  });
  rows.forEach((r) => (r.points = r.wins * 3 + r.draws));
  rows.sort(
    (a, b) => b.points - a.points || b.wins - a.wins || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf
  );
  return rows;
}

const saveGame = async (req: VercelRequest, res: VercelResponse) => {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });

  const b = (req.body ?? {}) as Record<string, unknown>;
  const result = b.result === 'win' || b.result === 'draw' || b.result === 'loss' ? b.result : null;
  const gf = toScore(b.gf) ?? 0;
  const ga = toScore(b.ga) ?? 0;
  if (!result) return res.status(400).json({ error: 'Ungültiges Ergebnis.' });

  const rows = await sql`SELECT value FROM settings WHERE key = 'game'`;
  const map = (rows[0]?.value && typeof rows[0].value === 'object' ? rows[0].value : {}) as Record<string, GameStat>;
  const prev = map[session.userId] ?? emptyGameStat(session.name);
  const next: GameStat = {
    name: session.name || prev.name || 'Spieler',
    plays: (Number(prev.plays) || 0) + 1,
    wins: (Number(prev.wins) || 0) + (result === 'win' ? 1 : 0),
    draws: (Number(prev.draws) || 0) + (result === 'draw' ? 1 : 0),
    losses: (Number(prev.losses) || 0) + (result === 'loss' ? 1 : 0),
    gf: (Number(prev.gf) || 0) + gf,
    ga: (Number(prev.ga) || 0) + ga,
    bestWin: Math.max(Number(prev.bestWin) || 0, result === 'win' ? gf - ga : 0),
    updatedAt: new Date().toISOString(),
  };
  map[session.userId] = next;

  await sql`
    INSERT INTO settings (key, value) VALUES ('game', ${JSON.stringify(map)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;

  return res.json({ me: { userId: session.userId, ...next, points: gamePoints(next) }, board: toGameBoard(map) });
};

// --- Sponsor-/Partner-Klicks (Analytics) -----------------------------------
// Zählt, wie oft die einzelnen Sponsoren angeklickt werden – EGAL wo (Partner-
// Leiste unten, „Spieler des Spieltages", Team-Seiten, künftige Platzierungen).
// Alles in EINEM settings-Eintrag (key 'sponsor-clicks'), Schlüssel = Sponsor-ID.
// Neue Sponsoren/Platzierungen legen sich beim ersten Klick automatisch selbst an.
// WICHTIG: Der Zähl-POST ist bewusst ÖFFENTLICH (Website-Besucher sind nicht
// eingeloggt). Er kann ausschließlich Zähler hochzählen; Größen- und Anzahl-
// Limits schützen vor Missbrauch. Die Auswertung (GET) ist login-geschützt.
const SPONSOR_MAX = 800; // max. verschiedene Sponsoren
const PLACEMENT_MAX = 40; // max. Platzierungen je Sponsor

const trackSponsorClick = async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const id = str(b.sponsorId).trim().slice(0, 80);
  if (!id) return res.status(400).json({ error: 'sponsorId fehlt' });
  const name = str(b.name).trim().slice(0, 80);
  const placement = (str(b.placement).trim().slice(0, 40)) || 'unbekannt';

  const rows = await sql`SELECT value FROM settings WHERE key = 'sponsor-clicks'`;
  const map = (rows[0]?.value && typeof rows[0].value === 'object' ? rows[0].value : {}) as Record<
    string,
    { name: string; total: number; placements: Record<string, number>; lastAt: string }
  >;
  // Schutz vor Missbrauch: keine unbegrenzt neuen Schlüssel zulassen.
  if (!map[id] && Object.keys(map).length >= SPONSOR_MAX) return res.json({ ok: true });

  const e = map[id] && typeof map[id] === 'object' ? map[id] : { name: '', total: 0, placements: {}, lastAt: '' };
  e.name = name || e.name || 'Sponsor';
  e.total = (Number(e.total) || 0) + 1;
  if (!e.placements || typeof e.placements !== 'object') e.placements = {};
  if (e.placements[placement] !== undefined || Object.keys(e.placements).length < PLACEMENT_MAX) {
    e.placements[placement] = (Number(e.placements[placement]) || 0) + 1;
  }
  e.lastAt = new Date().toISOString();
  map[id] = e;

  await sql`
    INSERT INTO settings (key, value) VALUES ('sponsor-clicks', ${JSON.stringify(map)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
  return res.json({ ok: true });
};

// Ein Endpunkt für alle Website-Einstellungen (Twitch + Social Media + Event +
// Highlights + News), um unter dem Serverless-Funktionslimit (12) zu bleiben.
// Tippspiel: Logik liegt in _lib/tippgame.ts (Anmeldung mit E-Mail-Bestätigung,
// verifizierte Teilnehmer, gesperrte Einmal-Tipps). Hier nur die Verdrahtung.

// Angesprochen über ?resource=social | event | highlights | hero | countdown |
// news | roster | game | tips | tipp-users (GET) | sponsor-click | tip |
// tipp-register | tipp-verify (POST); Twitch ist die Vorgabe.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const resource = req.query.resource;

    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      if (resource === 'social') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'social'`;
        return res.json(rows[0]?.value ?? DEFAULT_SOCIAL);
      }
      if (resource === 'streams') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'streams'`;
        return res.json(rows[0]?.value ?? DEFAULT_STREAMS);
      }
      if (resource === 'replay') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'replay'`;
        return res.json({ enabled: true, seconds: 8, ...(rows[0]?.value ?? {}) });
      }
      if (resource === 'leagueStreams') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'leagueStreams'`;
        return res.json(rows[0]?.value ?? DEFAULT_LEAGUE_STREAMS);
      }
      if (resource === 'partners') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'partners'`;
        return res.json(rows[0]?.value ?? DEFAULT_PARTNERS);
      }
      if (resource === 'team-sponsors') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'team-sponsors'`;
        return res.json(rows[0]?.value ?? DEFAULT_TEAM_SPONSORS);
      }
      if (resource === 'event') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'event'`;
        let archive = toArchive(rows[0]?.value) as EventArchive;
        const session = await getSession(req);
        // Schiri-Protokoll nur für Schiris und Staff, die Spiele/Testspiele pflegen
        // (u. a. damit deren Backoffice-Stand vollständig bleibt). Für alle
        // anderen aus der Antwort entfernen.
        if (!(session?.role === 'referee' || hasPermission(session, 'channels', 'tracking', 'results'))) {
          archive = {
            ...archive,
            events: archive.events.map((e) => ({
              ...e,
              matches: e.matches.map((m) => {
                const { protocol: _protocol, ...rest } = m;
                void _protocol;
                return rest;
              }),
            })),
          };
        }
        // Test-Event (previewId) NUR an Super-Admins ausliefern; für alle anderen
        // komplett aus der Antwort entfernen, damit nichts durchsickert.
        if (archive.previewId && archive.activeId !== archive.previewId) {
          if (session?.role !== 'superadmin') {
            return res.json({
              activeId: archive.activeId,
              previewId: null,
              events: archive.events.filter((e) => e.id !== archive.previewId),
            });
          }
        }
        return res.json(archive);
      }
      if (resource === 'highlights') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'highlights'`;
        // Migration vom alten {clip,images}-Format erfolgt in normalizeHighlights.
        return res.json(rows[0]?.value ? normalizeHighlights(rows[0].value) : DEFAULT_HIGHLIGHTS);
      }
      if (resource === 'hero') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'hero'`;
        return res.json({ ...DEFAULT_HERO, ...(rows[0]?.value ?? {}) });
      }
      if (resource === 'countdown') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'countdown'`;
        return res.json({ ...DEFAULT_COUNTDOWN, ...(rows[0]?.value ?? {}) });
      }
      if (resource === 'home-video') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'home-video'`;
        const cfg = { ...DEFAULT_HOME_VIDEO, ...(rows[0]?.value ?? {}) };
        // Ausgeschaltet: der Link (evtl. noch nicht veröffentlicht) bleibt intern.
        if (!cfg.active && !hasPermission(await getSession(req), 'homepage')) return res.json(DEFAULT_HOME_VIDEO);
        return res.json(cfg);
      }
      if (resource === 'home-memorial') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'home-memorial'`;
        return res.json({ ...DEFAULT_HOME_MEMORIAL, ...(rows[0]?.value ?? {}) });
      }
      if (resource === 'news') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'news'`;
        return res.json(rows[0]?.value ? normalizeNews(rows[0].value) : DEFAULT_NEWS);
      }
      if (resource === 'roster') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'roster'`;
        return res.json(rows[0]?.value ?? {});
      }
      if (resource === 'managers') return adminGetManagers(req, res);
      if (resource === 'manager-config') return adminGetManagerConfig(req, res);
      if (resource === 'game') {
        const rows = await sql`SELECT value FROM settings WHERE key = 'game'`;
        return res.json({ board: toGameBoard(rows[0]?.value) });
      }
      if (resource === 'studio') return getStudio(req, res);
      if (resource === 'tips') return getTips(req, res);
      if (resource === 'tipp-users') return adminListTippUsers(req, res);
      if (resource === 'tipp-bonus') return getBonus(req, res);
      if (resource === 'tipp-locks') return getTippLocksPublic(req, res);
      if (resource === 'sponsor-clicks') {
        // Auswertung nur mit Recht „Partner“ (interne Analytics).
        const session = await getSession(req);
        if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
        if (!hasPermission(session, 'partners')) {
          return res.status(403).json({ error: 'Keine Berechtigung für diese Auswertung.' });
        }
        const rows = await sql`SELECT value FROM settings WHERE key = 'sponsor-clicks'`;
        return res.json(rows[0]?.value ?? {});
      }
      const rows = await sql`SELECT value FROM settings WHERE key = 'twitch'`;
      return res.json(rows[0]?.value ?? DEFAULT_TWITCH);
    }
    if (req.method === 'POST') {
      if (resource === 'social') return saveSocial(req, res);
      if (resource === 'streams') return saveStreams(req, res);
      if (resource === 'leagueStreams') return saveLeagueStreams(req, res);
      if (resource === 'replay') return saveReplay(req, res);
      if (resource === 'partners') return savePartners(req, res);
      if (resource === 'team-sponsors') return saveTeamSponsors(req, res);
      if (resource === 'event') return saveEvent(req, res);
      if (resource === 'event-match') return saveEventMatch(req, res);
      if (resource === 'event-add') return addEvent(req, res);
      if (resource === 'event-attendance') return saveEventAttendance(req, res);
      if (resource === 'event-demo') return eventDemo(req, res);
      if (resource === 'highlights') return saveHighlights(req, res);
      if (resource === 'hero') return saveHero(req, res);
      if (resource === 'countdown') return saveCountdown(req, res);
      if (resource === 'home-video') return saveHomeVideo(req, res);
      if (resource === 'home-memorial') return saveHomeMemorial(req, res);
      if (resource === 'news') return saveNews(req, res);
      if (resource === 'roster') return saveRoster(req, res);
      if (resource === 'manager-code') return managerRequestCode(req, res);
      if (resource === 'manager-verify') return managerVerify(req, res);
      if (resource === 'manager-roster-get') return managerGetRoster(req, res);
      if (resource === 'manager-roster') return managerSaveRoster(req, res);
      if (resource === 'managers') return adminSaveManagers(req, res);
      if (resource === 'manager-config') return adminSaveManagerConfig(req, res);
      if (resource === 'game') return saveGame(req, res);
      if (resource === 'studio') return saveStudio(req, res);
      if (resource === 'sponsor-click') return trackSponsorClick(req, res);
      if (resource === 'tip') return submitTip(req, res);
      if (resource === 'tipp-register') return registerRequestCode(req, res);
      if (resource === 'tipp-verify') return registerVerify(req, res);
      if (resource === 'tipp-bonus') return submitBonus(req, res);
      if (resource === 'tipp-bonus-solution') return adminSetBonusSolution(req, res);
      if (resource === 'tipp-accept-terms') return acceptTerms(req, res);
      if (resource === 'tipp-lock') return adminSetTippLock(req, res);
      if (resource === 'tipp-remove') return adminRemoveTips(req, res);
      return saveTwitch(req, res);
    }
    return res.status(405).json({ error: 'Nicht unterstützt' });
  } catch (err) {
    console.error('Fehler in /api/twitch:', err);
    return res.status(500).json({ error: 'Interner Fehler' });
  }
}
