import { normalizeRoster, sql } from './db.js';
import { getIgToken, igTotalValueRange } from './collab.js';

// Zahlen für die Testseite /partner-admin. Alles wird beim Abruf aus den vorhandenen
// Daten gerechnet, nichts ist von Hand gepflegt:
//  - Liga:      Spielplan der aktuellen Saison (Start, Liga-Abende, Spiele, Tore) und Kader
//  - Website:   eigene Besucherzählung (Tabelle visits), Besuche der letzten 90 Tage
//  - Halle:     gebuchte Plätze der vergangenen Liga-Abende (Spieltag-Tickets)
//  - Instagram: Aufrufe der letzten 90 Tage über die Instagram-Anbindung der Website
// Jeder Teil wird einzeln gerechnet. Scheitert einer (z. B. abgelaufener Instagram-Zugang),
// ist er null und die Seite zeigt dafür ihren letzten bekannten Stand.
// Liest nur. Einzige Ausnahme: Der Instagram-Zugang verlängert sich beim Abruf selbst, wie überall
// auf der Website (getIgToken). Entfernen: zusammen mit api/partner-admin.ts.

export interface PartnerZahlen {
  stand: string; // Zeitpunkt der Berechnung (ISO)
  liga: {
    nr: number; // laufende Nummer der aktuellen Saison (1 = erste)
    start: string | null; // erster Liga-Abend (JJJJ-MM-TT)
    abende: number; // Liga-Abende mit mindestens einem beendeten Spiel
    teams: number;
    spieler: number; // Einträge in den Kadern dieser Teams
    spiele: number; // beendete Spiele
    tore: number;
    naechster: string | null; // nächster noch nicht gespielter Liga-Abend
  } | null;
  website: { besuche90: number } | null;
  tickets: { gebucht: number; abende: number; ausgebucht: number } | null;
  instagram: { aufrufe: number; tage: number; bis: string; live: true } | null;
}

type Zeile = Record<string, unknown>;
export type Abfrage = (text: TemplateStringsArray, ...werte: unknown[]) => Promise<Zeile[]>;

const zahl = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};
const berlinTag = (d: Date): string => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });
const istTag = (v: unknown): v is string => typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v);

interface Basis {
  seasonId: string;
  nr: number;
  start: string | null;
  spieltage: Map<number, string>;
  abende: number;
  spiele: number;
  tore: number;
  naechster: string | null;
}

// Aktuelle Saison und ihr Spielplan, je Spieltag zusammengefasst.
async function ligaBasis(q: Abfrage, heute: string): Promise<Basis | null> {
  const seasons = await q`SELECT id, is_current AS "isCurrent" FROM seasons ORDER BY created_at`;
  const i = seasons.findIndex((s) => s.isCurrent === true);
  if (i < 0) return null;
  const seasonId = String(seasons[i].id);
  const tage = await q`
    SELECT matchday, min(date) AS tag,
           count(*) FILTER (WHERE status = 'beendet')::int AS beendet,
           COALESCE(sum(COALESCE(home_score, 0) + COALESCE(away_score, 0)) FILTER (WHERE status = 'beendet'), 0)::int AS tore
    FROM matches WHERE season_id = ${seasonId} GROUP BY matchday ORDER BY matchday`;
  const spieltage = new Map<number, string>();
  let start: string | null = null;
  let naechster: string | null = null;
  let abende = 0;
  let spiele = 0;
  let tore = 0;
  for (const t of tage) {
    const tag = istTag(t.tag) ? t.tag : null;
    const beendet = zahl(t.beendet);
    if (tag) {
      spieltage.set(zahl(t.matchday), tag);
      if (!start || tag < start) start = tag;
      if (beendet === 0 && tag >= heute && (!naechster || tag < naechster)) naechster = tag;
    }
    if (beendet > 0) abende += 1;
    spiele += beendet;
    tore += zahl(t.tore);
  }
  return { seasonId, nr: i + 1, start, spieltage, abende, spiele, tore, naechster };
}

// Teams, die in dieser Saison im Spielplan stehen, und ihre Kader.
async function kader(q: Abfrage, seasonId: string): Promise<{ teams: number; spieler: number }> {
  const rows = await q`
    SELECT spielerliste FROM teams WHERE id IN (
      SELECT home_team_id FROM matches WHERE season_id = ${seasonId}
      UNION SELECT away_team_id FROM matches WHERE season_id = ${seasonId})`;
  return { teams: rows.length, spieler: rows.reduce((n, r) => n + normalizeRoster(r.spielerliste).length, 0) };
}

// Besuche der letzten 90 Tage (je Besucher höchstens einer pro Tag), wie „visits90" im Backoffice.
async function besuche(q: Abfrage): Promise<number> {
  const rows = await q`SELECT count(*)::int AS n FROM visits WHERE day > (now() AT TIME ZONE 'Europe/Berlin')::date - 90`;
  return zahl(rows[0]?.n);
}

const MONATE = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
interface TicketEvent {
  eventKey?: unknown;
  capacity?: unknown;
  startsAt?: unknown;
  dateLabel?: unknown;
  link?: { matchday?: unknown; seasonId?: unknown } | null;
  blocks?: { id?: unknown; capacity?: unknown }[];
}
// Tag einer Ticket-Veranstaltung: Startzeit, sonst der verknüpfte Spieltag, sonst ein
// ausgeschriebenes Datum mit Jahr („4. Oktober 2026"). Ohne erkennbaren Tag: null.
function eventTag(e: TicketEvent, basis: Basis): string | null {
  const s = /^(20\d\d-\d\d-\d\d)(?:T|$)/.exec(typeof e.startsAt === 'string' ? e.startsAt : '');
  if (s) return s[1];
  if (e.link && e.link.seasonId === basis.seasonId) {
    const tag = basis.spieltage.get(zahl(e.link.matchday));
    if (tag) return tag;
  }
  const l = /(\d{1,2})\.\s*([A-Za-zäöüÄÖÜ]+)\s+(20\d\d)/.exec(typeof e.dateLabel === 'string' ? e.dateLabel : '');
  const monat = l ? MONATE.indexOf(l[2].toLowerCase()) : -1;
  return l && monat >= 0 ? `${l[3]}-${String(monat + 1).padStart(2, '0')}-${l[1].padStart(2, '0')}` : null;
}

// Gebuchte Plätze der Liga-Abende dieser Saison, die schon begonnen haben. Gezählt wie in der
// Ticket-Übersicht im Backoffice: bei Abenden mit Blöcken belegt eine Buchung je gewähltem Block
// einen Platz. Kommende Abende und Veranstaltungen vor dem Saisonstart zählen nicht mit.
async function gebucht(q: Abfrage, basis: Basis, heute: string): Promise<{ gebucht: number; abende: number; ausgebucht: number }> {
  const [archiv, summen] = await Promise.all([
    q`SELECT value FROM settings WHERE key = 'event_tickets'`,
    q`SELECT event_key AS key, block, COALESCE(SUM(quantity), 0)::int AS n FROM event_tickets WHERE status = 'confirmed' GROUP BY event_key, block`,
  ]);
  const wert = archiv[0]?.value as { events?: unknown } | undefined;
  const events = (Array.isArray(wert?.events) ? wert.events : []) as TicketEvent[];
  const out = { gebucht: 0, abende: 0, ausgebucht: 0 };
  for (const e of events) {
    if (!e || typeof e.eventKey !== 'string' || !e.eventKey) continue;
    const tag = eventTag(e, basis);
    if (!tag || !basis.start || tag < basis.start || tag > heute) continue;
    const rows = summen.filter((r) => r.key === e.eventKey);
    const blocks = Array.isArray(e.blocks) && e.blocks.length >= 2 ? e.blocks : null;
    let belegt = 0;
    let plaetze = 0;
    if (blocks) {
      for (const b of blocks) {
        plaetze += zahl(b.capacity);
        for (const r of rows) {
          const wahl = String(r.block ?? '');
          const ids = wahl.split(',').map((x) => x.trim()).filter(Boolean);
          if (wahl === 'all' || ids.includes(String(b.id))) belegt += zahl(r.n);
        }
      }
    } else {
      plaetze = zahl(e.capacity);
      belegt = rows.reduce((n, r) => n + zahl(r.n), 0);
    }
    if (belegt <= 0) continue;
    out.gebucht += belegt;
    out.abende += 1;
    if (plaetze > 0 && belegt >= plaetze) out.ausgebucht += 1;
  }
  return out;
}

// Instagram: Aufrufe der letzten 90 Tage. Ergebnis (auch ein Fehlschlag) gilt 10 Minuten,
// damit nicht jeder Seitenabruf bei Instagram anfragt.
let igMerker: { at: number; wert: PartnerZahlen['instagram'] } | null = null;
async function instagram(jetzt: Date): Promise<PartnerZahlen['instagram']> {
  if (igMerker && jetzt.getTime() - igMerker.at < 10 * 60 * 1000) return igMerker.wert;
  let wert: PartnerZahlen['instagram'] = null;
  try {
    const igId = process.env.IG_BUSINESS_ID;
    const token = igId ? await getIgToken() : null;
    if (igId && token) {
      const bis = Math.floor(jetzt.getTime() / 1000);
      const r = await igTotalValueRange(igId, token, 'views', bis - 90 * 86400, bis);
      if (r.total != null && r.total > 0) wert = { aufrufe: Math.round(r.total), tage: 90, bis: berlinTag(jetzt), live: true };
    }
  } catch (err) {
    console.error('partnerZahlen instagram:', err);
  }
  igMerker = { at: jetzt.getTime(), wert };
  return wert;
}

export async function readPartnerZahlen(
  q: Abfrage = sql as unknown as Abfrage,
  jetzt: Date = new Date(),
  mitInstagram = true,
): Promise<PartnerZahlen> {
  const heute = berlinTag(jetzt);
  const teil = async <T>(name: string, f: () => Promise<T>): Promise<T | null> => {
    try {
      return await f();
    } catch (err) {
      console.error(`partnerZahlen ${name}:`, err);
      return null;
    }
  };
  const basis = await teil('liga', () => ligaBasis(q, heute));
  const [teams, website, tickets, ig] = await Promise.all([
    basis ? teil('kader', () => kader(q, basis.seasonId)) : null,
    teil('website', async () => ({ besuche90: await besuche(q) })),
    basis ? teil('tickets', () => gebucht(q, basis, heute)) : null,
    // Instagram darf die Seite nicht aufhalten: nach 4 Sekunden geht es ohne weiter.
    mitInstagram
      ? Promise.race([instagram(jetzt), new Promise<null>((ok) => setTimeout(() => ok(null), 4000))])
      : null,
  ]);
  return {
    stand: jetzt.toISOString(),
    liga: basis && teams
      ? { nr: basis.nr, start: basis.start, abende: basis.abende, teams: teams.teams, spieler: teams.spieler, spiele: basis.spiele, tore: basis.tore, naechster: basis.naechster }
      : null,
    website: website && website.besuche90 > 0 ? website : null,
    tickets: tickets && tickets.abende > 0 ? tickets : null,
    instagram: ig,
  };
}
