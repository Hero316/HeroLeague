// ===========================================================================
// Season-2 – VERBINDLICHE Buchung (Landingpage /season2).
// Läuft über den bestehenden Endpunkt /api/signup?action=booking-… (kein neuer
// api/-Endpunkt wegen des 12-Funktionen-Limits).
//
// Ablauf: E-Mail → 6-stelliger Code → signiertes Kurzzeit-Token. Mit dem Token
// werden Daten einer früheren Vorregistrierung vorausgefüllt und die Buchung
// abgeschickt (Team, Kader, Logo, Paket, Pflicht-Zustimmungen). Bezahlt wird per
// Rechnung (invoice.ts, Zahlungsziel paymentDays); der Eingang wird im Backoffice bestätigt.
// ===========================================================================
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { put } from '@vercel/blob';
import { normalizeRoster, sql } from './db.js';
import { getSession, hasPermission } from './auth.js';
import { badRequest } from './validate.js';
import {
  checkCode, clientIp, codeBlock, isDisposableEmail, isEmail, issueCode, mailButton,
  normEmail, sendBrandedMail, tooManyAttempts, verifyTurnstile,
} from './publicforms.js';
import { escapeHtml, sendMail } from './mail.js';
import { cleanInvoice, DEFAULT_INVOICE, invoiceHtml, invoiceMissing, invoiceText, type InvoiceBooking, type InvoiceContext, type InvoiceSettings } from './invoice.js';
import {
  backfillArchive, getInvoice, invoicePdfBytes, invoicesIssued, issueInvoice, issueStorno, issueTestInvoice, listInvoices,
  markInvoiceSent, releaseTestInvoice, snapshotOf, type ArchivedInvoice,
} from './invoiceArchive.js';
import { invoicePdf } from './invoicePdf.js';

const PURPOSE = 'season-booking';
const FROM = 'Hero League – Season 2 <anmeldung@hero-league.de>';
const NOTIFY_TO = process.env.SIGNUP_NOTIFY_EMAIL || process.env.ADMIN_2FA_EMAIL || '';
const ACCENT = '#2F5BFF';
const ACCENT_DARK = '#16277A';
const TOKEN_TTL_MS = 3 * 60 * 60 * 1000; // 3 Stunden Zeit zum Ausfüllen

// --- Konfiguration ----------------------------------------------------------
export type PackageId = 'one' | 'two';
export interface BookingConfig {
  published: boolean; // Landingpage öffentlich sichtbar (sonst „noch nicht veröffentlicht")
  open: boolean; // verbindliche Buchung freigeschaltet
  preregOnly: boolean; // nur vorregistrierte Teams/Captains dürfen buchen (Vorab-Phase)
  accessKey: string; // Vorab-Zugang: /season2?zugang=<key> zeigt die unveröffentlichte Seite
  seasonLabel: string;
  startInfo: string;
  seasonDates: string; // Zeitraum dieser Season, z. B. „April – Juli 2027"
  nextSeasonDates: string; // Zeitraum der Folge-Season (Doppelpaket)
  openAt: string; // ISO – offizielle Öffnung (Start der Early-Bird-Frist), '' = noch offen
  earlyBirdDays: number; // 14 (nur wenn kein festes Enddatum gesetzt ist)
  earlyBirdEnd: string; // ISO – festes Ende des Early Bird ('' = Öffnung + earlyBirdDays)
  deadlineBasis: 'booking' | 'payment'; // zählt für die Frist der Buchungsabschluss oder der Zahlungseingang
  priceOne: number; // Cent
  priceTwo: number;
  priceTwoEarly: number;
  partner: PartnerSubsidy; // Förderung eines Partners je Team und Season (z. B. Gestalterbank)
  paymentDays: number; // Zahlungsziel der Rechnung in Tagen
  payLink: string; // PayPal-Taste (PayPal.me) – Betrag + Nachricht trägt das Team selbst ein
  revolutLink: string; // zweite Taste „Karte / Überweisung" (Revolut-Link)
  invoice: InvoiceSettings; // Rechnungsvorlage (Absender, Bank, Steuer, Nummernkreis)
  minSquad: number;
  maxSquad: number;
  maxTeams: number; // Startplätze dieser Season (z. B. Season 2) – danach „Ausgebucht"
  maxTeamsNext: number; // Startplätze der Folge-Season (nur über das Doppelpaket belegt)
  reservedSlots: number; // fest zugesagte Plätze ohne Online-Buchung (z. B. Partner) – zählen in dieser Season als belegt
  termsVersion: string;
  terms: string; // Teilnahmebedingungen (Volltext)
  rules: string; // Regelwerk (Volltext)
}

// Partner-Förderung: Der Partner übernimmt `cents` je Team und Season. Solange
// `live` aus ist, sehen nur Admins die Förderung (Vorschau) – Preise, Buchungen
// und Mails bleiben unverändert. Mit `live` gilt der geförderte Preis für alle.
export interface PartnerSubsidy {
  name: string; // so steht es auf der Seite, z. B. „die Gestalterbank"
  cents: number; // je Team und Season
  live: boolean;
}
const NO_PARTNER: PartnerSubsidy = { name: '', cents: 0, live: false };
const partnerActive = (s: PartnerSubsidy) => s.cents > 0 && s.name.trim() !== '';
// Abzug für ein Paket (Doppelpaket = zwei Seasons).
export const partnerCents = (s: PartnerSubsidy, pkg: PackageId) => (partnerActive(s) && s.live ? (pkg === 'one' ? s.cents : s.cents * 2) : 0);

// Hinweis direkt vor dem Abschluss (Button-Lösung): verbindlich + zahlungspflichtig,
// Zahlung erst per Rechnung mit Zahlungsziel.
export const bindingNotice = (days: number) =>
  `Deine Buchung ist verbindlich und zahlungspflichtig. Jetzt wird noch nichts bezahlt – ihr bekommt eine Rechnung per E-Mail, zahlbar innerhalb von ${days} Tagen ab Rechnungsdatum. Eine kostenfreie Stornierung bei freiwilligem Rückzug oder Nichtantritt deines Teams ist nicht vorgesehen – die Rechnung ist auch dann zu bezahlen. Gesetzliche Rücktritts-, Kündigungs- und Erstattungsrechte bleiben unberührt.`;
export const BINDING_NOTICE = bindingNotice(30);
export const JERSEY_CHECKBOX =
  'Wir spielen in einheitlichen Teamtrikots mit gut lesbaren, kontrastreichen Rückennummern. Jede Nummer ist im Team nur einmal vergeben, eindeutig einem Spieler zugeordnet und wird vor dem ersten Einsatz in der Kaderliste hinterlegt.';
export const TERMS_CHECKBOX =
  'Ich habe die Teilnahmebedingungen einschließlich der Regelung zu Teamrückzug und Nichtantritt gelesen und akzeptiere sie.';

const DEFAULT_TERMS = `Zahlung
Die Buchung ist verbindlich und zahlungspflichtig. Nach der Buchung erhält das Team eine Rechnung per E-Mail an die angegebene Rechnungsadresse. Der Rechnungsbetrag ist innerhalb von 30 Tagen ab Rechnungsdatum ohne Abzug zu zahlen. Der Startplatz ist mit der Buchung reserviert.

Rückzug und Nichtantritt
Bei freiwilligem Rückzug oder Nichtantritt des Teams bleibt die vereinbarte Zahlungspflicht grundsätzlich bestehen. Ersparte Aufwendungen sowie Einnahmen aus einer erneuten Vergabe desselben Startplatzes werden angerechnet. Gesetzliche Rücktritts-, Kündigungs- und Erstattungsrechte bleiben unberührt.

Ausfall einer Season
Findet eine gebuchte Season nicht statt, wird der auf diese Season entfallende bereits gezahlte Teilnahmebeitrag erstattet.

Kulanz
Darüber hinausgehende Erstattungen können im Einzelfall aus Kulanz gewährt werden. Ein Anspruch auf eine solche freiwillige Kulanzleistung besteht nicht.`;

const DEFAULT_RULES = `Trikots & Rückennummern
Ab Season Two sind einheitliche Teamtrikots mit gut lesbaren, kontrastreichen Rückennummern verpflichtend. Jede Rückennummer darf innerhalb eines Teams nur einmal vergeben sein und muss einem Spieler eindeutig zugeordnet werden.

Die Zuordnung ist vor dem ersten Einsatz in der Kaderliste zu hinterlegen. Änderungen und Nachmeldungen müssen vor dem jeweiligen Einsatz gemeldet werden. Die Rückennummern dienen der zuverlässigen Erfassung und Zuordnung der Spielerdaten und Statistiken.

Kader
Jedes Team meldet seinen Kader mit Vor- und Nachname jedes Spielers, einen Teamkapitän und mindestens einen Torwart.

Weitere Regeln
Das vollständige Regelwerk ergänzt die Liga hier vor dem Start.`;

const DEFAULT_CONFIG: BookingConfig = {
  published: false,
  open: false,
  preregOnly: true,
  accessKey: '',
  seasonLabel: 'Season 2',
  startInfo: 'Start im April 2027',
  seasonDates: 'April – Juli 2027',
  nextSeasonDates: 'Oktober 2027 – Januar 2028',
  openAt: '',
  earlyBirdDays: 14,
  earlyBirdEnd: '',
  deadlineBasis: 'booking',
  priceOne: 55000,
  priceTwo: 100000,
  priceTwoEarly: 95000,
  partner: NO_PARTNER,
  paymentDays: 30,
  payLink: '',
  revolutLink: '',
  invoice: DEFAULT_INVOICE,
  minSquad: 8,
  maxSquad: 14,
  maxTeams: 12,
  maxTeamsNext: 12,
  reservedSlots: 0,
  termsVersion: 'Fassung 1',
  terms: DEFAULT_TERMS,
  rules: DEFAULT_RULES,
};

export const DEFAULT_BOOKING_CONFIG = DEFAULT_CONFIG;
export async function getBookingConfig(): Promise<BookingConfig> {
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'season_booking'`;
    const v = (rows[0]?.value || {}) as Partial<BookingConfig> & { payLinkOne?: string; payLinkTwo?: string; payLinkTwoEarly?: string };
    // Früher gab es je Paket einen eigenen Link – falls nur der gepflegt war, als PayPal-Link übernehmen.
    const payLink = v.payLink || v.payLinkOne || v.payLinkTwo || v.payLinkTwoEarly || '';
    return { ...DEFAULT_CONFIG, ...v, payLink, invoice: { ...DEFAULT_INVOICE, ...(v.invoice ?? {}) }, partner: { ...NO_PARTNER, ...(v.partner ?? {}) } };
  } catch {
    return DEFAULT_CONFIG;
  }
}

// Early Bird: nur das Zweierpaket, 14 Tage ab offizieller Öffnung.
function earlyBirdUntil(cfg: BookingConfig): string {
  if (cfg.earlyBirdEnd && Number.isFinite(new Date(cfg.earlyBirdEnd).getTime())) return new Date(cfg.earlyBirdEnd).toISOString();
  if (!cfg.openAt) return '';
  const t = new Date(cfg.openAt).getTime();
  if (!Number.isFinite(t)) return '';
  return new Date(t + cfg.earlyBirdDays * 86400000).toISOString();
}
// Vor der offiziellen Öffnung (Vorab-Zugang für Vorregistrierte) gilt der
// Early Bird natürlich auch – entscheidend ist nur das Ende der Frist.
function earlyBirdActive(cfg: BookingConfig, at = Date.now()): boolean {
  const until = earlyBirdUntil(cfg);
  if (!until) return false;
  return at < new Date(until).getTime();
}
// „Season 2" → „Season 2 + Season 3" (Doppelpaket).
export function twoSeasonsLabel(cfg: BookingConfig): string {
  const l = cfg.seasonLabel;
  const next = /\d+\s*$/.test(l) ? l.replace(/(\d+)\s*$/, (m) => String(Number(m) + 1)) : 'Folge-Season';
  return `${l} + ${next}`;
}
function priceFor(cfg: BookingConfig, pkg: PackageId, early: boolean) {
  // Die Zahlungslinks gelten für alle Pakete – Betrag + Nachricht trägt das Team selbst ein.
  const links = { link: cfg.payLink, revolut: cfg.revolutLink };
  const sub = partnerCents(cfg.partner, pkg); // 0, solange die Förderung nicht live ist
  if (pkg === 'one') return { cents: Math.max(0, cfg.priceOne - sub), subsidy: sub, ...links, label: cfg.seasonLabel };
  return early
    ? { cents: Math.max(0, cfg.priceTwoEarly - sub), subsidy: sub, ...links, label: `${twoSeasonsLabel(cfg)} · Early Bird` }
    : { cents: Math.max(0, cfg.priceTwo - sub), subsidy: sub, ...links, label: twoSeasonsLabel(cfg) };
}
// Nachricht, die das Team beim Bezahlen angibt (Team + Paket + Buchungsnummer).
function payReference(ref: string, teamName: string, packageLabel: string): string {
  return `${ref} · ${teamName} · ${packageLabel.replace(' · Early Bird', '')}`;
}
const eur = (cents: number) => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;

// --- Erinnerungen ans Team (Early Bird endet / ist abgelaufen) -------------
// Ohne Cronjob: wird bei jedem Aufruf der Landingpage bzw. des Backoffice
// geprüft und pro Frist (Enddatum) nur EINMAL verschickt.
async function earlyBirdReminders(cfg: BookingConfig) {
  const until = earlyBirdUntil(cfg);
  if (!until || !NOTIFY_TO) return;
  const end = new Date(until).getTime();
  const now = Date.now();
  const due: ('soon' | 'ended')[] = [];
  if (now >= end - 24 * 3600 * 1000 && now < end) due.push('soon');
  if (now >= end && now < end + 14 * 86400000) due.push('ended');
  if (due.length === 0) return;
  let sent: Record<string, string> = {};
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'season_booking_reminders'`;
    sent = (rows[0]?.value as Record<string, string>) ?? {};
  } catch {
    return;
  }
  const todo = due.filter((k) => sent[k] !== until);
  if (todo.length === 0) return;
  // Erst merken, dann senden – so geht bei parallelen Aufrufen keine Mail doppelt raus.
  for (const k of todo) sent[k] = until;
  await sql`INSERT INTO settings (key, value) VALUES ('season_booking_reminders', ${JSON.stringify(sent)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  const when = new Date(until).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const p = (t: string) => `<p style="font-family:Arial,Helvetica,sans-serif;color:#3a4441;font-size:14px;line-height:1.6;margin:0 0 12px;">${t}</p>`;
  let openEarly = 0;
  try {
    const rows = await sql`SELECT count(*)::int AS n FROM season_bookings WHERE early_bird = true AND status = 'pending'`;
    openEarly = (rows[0]?.n as number) ?? 0;
  } catch {
    /* egal */
  }
  for (const k of todo) {
    const ended = k === 'ended';
    try {
      await sendBrandedMail({
        to: NOTIFY_TO, from: FROM,
        subject: ended ? `⏰ Early Bird ${cfg.seasonLabel} ist abgelaufen` : `⏰ Early Bird ${cfg.seasonLabel} endet morgen`,
        layout: {
          preheader: ended ? 'Ab jetzt gilt der normale Preis für das Zweierpaket.' : `Endet ${when} Uhr.`,
          heading: ended ? 'Early Bird ist abgelaufen' : 'Early Bird endet bald', accent: ACCENT, accentDark: ACCENT_DARK,
          intro: ended
            ? `Seit ${when} Uhr kostet ${twoSeasonsLabel(cfg)} auf der Website automatisch ${eur(cfg.priceTwo)} statt ${eur(cfg.priceTwoEarly)}.`
            : `Der Early Bird (${eur(cfg.priceTwoEarly)} für zwei Seasons) endet ${when} Uhr. Danach stellt die Website automatisch auf ${eur(cfg.priceTwo)} um.`,
          bodyHtml: ended
            ? p(`Ihr müsst nichts ändern – die Website zeigt ab jetzt automatisch den normalen Preis. Rechnungen enthalten immer den Preis, der bei der Buchung galt.`) +
              p(`Offene Early-Bird-Buchungen ohne Zahlung: <strong>${openEarly}</strong>${cfg.deadlineBasis === 'payment' ? ' – für die Frist zählt der Zahlungseingang, diese Teams müssten jetzt eigentlich den normalen Preis zahlen.' : ' – sie haben rechtzeitig gebucht und behalten den Early-Bird-Preis.'}`)
            : p(`Wenn ihr noch einmal an die Vorregistrierten erinnern wollt, ist jetzt der richtige Moment.`) +
              p(`Offene Early-Bird-Buchungen ohne Zahlung: <strong>${openEarly}</strong>`),
          footnote: 'Automatische Erinnerung aus dem Backoffice „Season 2 – Buchungen".',
        },
        text: ended
          ? `Early Bird ist abgelaufen (${when}). Die Website zeigt jetzt automatisch ${eur(cfg.priceTwo)}. Offene Early-Bird-Buchungen: ${openEarly}.`
          : `Early Bird endet ${when}. Offene Early-Bird-Buchungen: ${openEarly}.`,
      });
    } catch {
      /* Mail optional */
    }
  }
}

// Belegte Startplätze je Season = verbindliche Buchungen (offen oder bezahlt),
// ohne stornierte und ohne Testbuchungen, plus die reservierten Plätze
// (fest zugesagt, ohne Online-Buchung). Jede Buchung belegt diese Season;
// das Doppelpaket ('two') belegt zusätzlich die Folge-Season.
const reservedOf = (cfg: BookingConfig) => Math.max(0, Math.round(Number(cfg.reservedSlots) || 0));
async function slotCounts(cfg: BookingConfig): Promise<{ cur: number; next: number }> {
  const reserved = reservedOf(cfg);
  try {
    const rows = await sql`SELECT count(*)::int AS cur, count(*) FILTER (WHERE package = 'two')::int AS next
      FROM season_bookings
      WHERE status <> 'cancelled' AND COALESCE((consents->>'testMode')::boolean, false) = false`;
    return { cur: ((rows[0]?.cur as number) ?? 0) + reserved, next: (rows[0]?.next as number) ?? 0 };
  } catch {
    return { cur: reserved, next: 0 };
  }
}
async function takenSlots(cfg: BookingConfig): Promise<number> {
  return (await slotCounts(cfg)).cur;
}

async function signupOpen(): Promise<boolean> {
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'season_signup'`;
    return (rows[0]?.value as { open?: boolean } | undefined)?.open !== false;
  } catch {
    return true;
  }
}

// --- Token (nach bestätigtem Code) -----------------------------------------
function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error('SESSION_SECRET ist nicht gesetzt');
  return s;
}
function signToken(email: string): string {
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = `${Buffer.from(email).toString('base64url')}.${exp}`;
  const sig = createHmac('sha256', secret()).update(`booking:${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}
function readToken(token: unknown): string | null {
  if (typeof token !== 'string') return null;
  const [e, exp, sig] = token.split('.');
  if (!e || !exp || !sig) return null;
  const want = createHmac('sha256', secret()).update(`booking:${e}.${exp}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number(exp) < Date.now()) return null;
  return Buffer.from(e, 'base64url').toString();
}

// Vorab-Zugang per Link (?zugang=… → key) prüfen.
function keyOk(req: VercelRequest, cfg: BookingConfig): boolean {
  const k = String(req.query.key ?? '');
  if (!cfg.accessKey || !k) return false;
  const a = Buffer.from(k);
  const b = Buffer.from(cfg.accessKey);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function isAdmin(req: VercelRequest): Promise<boolean> {
  const session = await getSession(req).catch(() => null);
  return Boolean(session && hasPermission(session, 'bookings'));
}
// Seite sichtbar? Veröffentlicht, per Vorab-Link oder als Admin (Vorschau).
async function canView(req: VercelRequest, cfg: BookingConfig) {
  if (cfg.published || keyOk(req, cfg)) return true;
  return isAdmin(req);
}
// Buchung erlaubt? Freigeschaltet (und Seite sichtbar) – oder Testmodus für Admins.
async function canBook(req: VercelRequest, cfg: BookingConfig): Promise<{ ok: boolean; test: boolean; preregOnly: boolean }> {
  if (cfg.open && (cfg.published || keyOk(req, cfg))) return { ok: true, test: false, preregOnly: cfg.preregOnly };
  if (await isAdmin(req)) return { ok: true, test: true, preregOnly: false };
  return { ok: false, test: false, preregOnly: cfg.preregOnly };
}

// Vorregistriert? (Season-2-Vorregistrierung ODER Season-1-Captain)
// Aktuelles Liga-Team, bei dem diese E-Mail als Manager (Kader-Meldung)
// hinterlegt ist – inkl. Kader und Logo zum Übernehmen.
interface ManagerTeam { id: string; name: string; logoUrl: string; roster: RosterEntry[] }
async function managerTeam(mail: string): Promise<ManagerTeam | null> {
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'managers'`;
    const map = (rows[0]?.value ?? {}) as Record<string, unknown>;
    const teamId = Object.entries(map).find(([, list]) => Array.isArray(list) && list.some((e) => typeof e === 'string' && normEmail(e) === mail))?.[0];
    if (!teamId) return null;
    const t = (await sql`SELECT id, name, logo_url AS "logoUrl", spielerliste FROM teams WHERE id = ${teamId} LIMIT 1`)[0] as
      { id: string; name: string; logoUrl: string | null; spielerliste: unknown } | undefined;
    if (!t) return null;
    const roster: RosterEntry[] = normalizeRoster(t.spielerliste).map((p) => {
      const parts = p.name.trim().split(/\s+/);
      return {
        firstName: parts[0] ?? '',
        lastName: parts.slice(1).join(' '),
        number: typeof p.number === 'number' && p.number >= 0 && p.number <= 99 ? p.number : null,
        captain: p.captain === true,
        keeper: p.goalkeeper === true,
      };
    });
    return { id: t.id, name: t.name, logoUrl: t.logoUrl || '', roster };
  } catch {
    return null;
  }
}

async function isPreregistered(mail: string): Promise<boolean> {
  if (await managerTeam(mail)) return true;
  try {
    const rows = await sql`SELECT 1 FROM season_signups WHERE email = ${mail} LIMIT 1`;
    if (rows.length) return true;
  } catch {
    /* Tabelle fehlt */
  }
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'season_captains'`;
    const caps = (rows[0]?.value as { email: string }[] | undefined) ?? [];
    return caps.some((c) => normEmail(c.email) === mail);
  } catch {
    return false;
  }
}
const PREREG_ONLY_MSG = 'Die Buchung ist im Moment nur für vorregistrierte Teams geöffnet. Bitte nutze die E-Mail-Adresse, mit der ihr euch vorregistriert habt.';

// --- Helfer -----------------------------------------------------------------
const clamp = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const newRef = () => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += abc[randomInt(0, abc.length)];
  return `HL-S2-${s}`;
};

interface RosterEntry { firstName: string; lastName: string; number: number | null; captain: boolean; keeper: boolean }

// --- Öffentliche Aktionen ---------------------------------------------------

// Konfiguration für die Landingpage (Preise, Frist, Texte, Status).
async function bookingConfig(req: VercelRequest, res: VercelResponse) {
  const cfg = await getBookingConfig();
  await earlyBirdReminders(cfg).catch(() => {});
  const preregOpen = await signupOpen();
  if (!(await canView(req, cfg))) {
    // Noch nicht veröffentlicht – nur das Nötigste verraten.
    return res.json({ visible: false, published: false, seasonLabel: cfg.seasonLabel, startInfo: cfg.startInfo, signupOpen: preregOpen });
  }
  const { ok, test } = await canBook(req, cfg);
  const slots = await slotCounts(cfg);
  return res.json({
    visible: true,
    maxTeams: cfg.maxTeams,
    slotsTaken: Math.min(cfg.maxTeams, slots.cur),
    slotsLeft: Math.max(0, cfg.maxTeams - slots.cur),
    soldOut: slots.cur >= cfg.maxTeams,
    maxTeamsNext: cfg.maxTeamsNext,
    slotsLeftNext: Math.max(0, cfg.maxTeamsNext - slots.next),
    twoSoldOut: slots.cur >= cfg.maxTeams || slots.next >= cfg.maxTeamsNext,
    signupOpen: preregOpen,
    published: cfg.published,
    preview: !cfg.published,
    preregOnly: cfg.preregOnly && !test,
    open: cfg.open,
    canBook: ok,
    testMode: test,
    seasonLabel: cfg.seasonLabel,
    startInfo: cfg.startInfo,
    seasonDates: cfg.seasonDates,
    nextSeasonDates: cfg.nextSeasonDates,
    openAt: cfg.openAt,
    earlyBirdUntil: earlyBirdUntil(cfg),
    earlyBirdActive: earlyBirdActive(cfg),
    deadlineBasis: cfg.deadlineBasis,
    prices: { one: cfg.priceOne, two: cfg.priceTwo, twoEarly: cfg.priceTwoEarly },
    // Partner-Förderung: live für alle, sonst nur als Admin-Vorschau.
    partner: partnerActive(cfg.partner) && (cfg.partner.live || (await isAdmin(req)))
      ? { name: cfg.partner.name, cents: cfg.partner.cents, preview: !cfg.partner.live }
      : null,
    minSquad: cfg.minSquad,
    maxSquad: cfg.maxSquad,
    termsVersion: cfg.termsVersion,
    terms: cfg.terms,
    rules: cfg.rules,
    bindingNotice: bindingNotice(cfg.paymentDays),
    paymentDays: cfg.paymentDays,
    termsCheckbox: TERMS_CHECKBOX,
    jerseyCheckbox: JERSEY_CHECKBOX,
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '',
  });
}

// Code an die E-Mail schicken.
async function bookingRequestCode(req: VercelRequest, res: VercelResponse) {
  const cfg = await getBookingConfig();
  if (!(await canBook(req, cfg)).ok) return res.status(403).json({ error: 'Die Buchung ist noch nicht freigeschaltet.' });
  const { email, website, turnstileToken } = req.body ?? {};
  if (typeof website === 'string' && website.trim() !== '') return res.json({ ok: true }); // Honeypot
  if (!isEmail(email)) return badRequest(res, 'Bitte eine gültige E-Mail-Adresse eingeben.');
  if (isDisposableEmail(email)) return badRequest(res, 'Bitte eine echte E-Mail-Adresse verwenden (keine Wegwerf-Adresse).');
  const ip = clientIp(req);
  if (!(await verifyTurnstile(turnstileToken, ip))) return badRequest(res, 'Bot-Prüfung fehlgeschlagen. Bitte Seite neu laden.');
  if (await tooManyAttempts('booking-code', ip, 8, 15)) return res.status(429).json({ error: 'Zu viele Versuche. Bitte später erneut.' });
  const allowed = await canBook(req, cfg);
  if (allowed.preregOnly && !(await isPreregistered(normEmail(email)))) return badRequest(res, PREREG_ONLY_MSG);
  const result = await issueCode(PURPOSE, email, async (code) => {
    await sendBrandedMail({
      to: normEmail(email), from: FROM,
      subject: `Dein Code für die ${cfg.seasonLabel}-Buchung: ${code}`,
      layout: {
        preheader: `Bestätige deine E-Mail für die ${cfg.seasonLabel}-Buchung.`,
        heading: 'E-Mail bestätigen', accent: ACCENT, accentDark: ACCENT_DARK,
        intro: `Gib diesen Code auf der ${cfg.seasonLabel}-Seite ein, um mit eurer Buchung weiterzumachen:`,
        bodyHtml: codeBlock(code, ACCENT),
        footnote: 'Der Code ist 15 Minuten gültig. Wenn du das nicht warst, ignoriere diese E-Mail.',
      },
      text: `Dein Code für die Hero-League-Buchung: ${code}\nGültig für 15 Minuten.`,
    });
  });
  if (!result.ok) return badRequest(res, result.error || 'Fehler.');
  return res.json({ ok: true, ...(result.devCode ? { devCode: result.devCode } : {}) });
}

// Code prüfen → Token + Vorausfüllung (Vorregistrierung / bestehende Buchung).
async function bookingVerify(req: VercelRequest, res: VercelResponse) {
  const cfg = await getBookingConfig();
  if (!(await canBook(req, cfg)).ok) return res.status(403).json({ error: 'Die Buchung ist noch nicht freigeschaltet.' });
  const { email, code } = req.body ?? {};
  if (!isEmail(email)) return badRequest(res, 'Bitte eine gültige E-Mail-Adresse eingeben.');
  const check = await checkCode(PURPOSE, email, code);
  if (!check.ok) return badRequest(res, check.error || 'Code ungültig.');
  const mail = normEmail(email);

  // Frühere (unverbindliche) Vorregistrierung → Daten übernehmen.
  let prereg: Record<string, unknown> | null = null;
  try {
    const rows = await sql`SELECT entry, team_name AS "teamName", contact_name AS "contactName", data, created_at AS "createdAt"
      FROM season_signups WHERE email = ${mail} LIMIT 1`;
    const r = rows[0] as { entry: string; teamName: string; contactName: string; data: Record<string, unknown>; createdAt: string } | undefined;
    if (r) {
      prereg = {
        entry: r.entry,
        teamName: r.teamName || (r.data?.teamName as string) || '',
        contactName: r.contactName || (r.data?.contactName as string) || (r.data?.name as string) || '',
        phone: (r.data?.phone as string) || '',
        squadSize: typeof r.data?.squadSize === 'number' ? r.data.squadSize : null,
        since: r.createdAt,
      };
    }
  } catch {
    /* keine Vorregistrierung */
  }
  // Season-1-Captain? (Teamname vorschlagen)
  if (!prereg) {
    try {
      const rows = await sql`SELECT value FROM settings WHERE key = 'season_captains'`;
      const caps = (rows[0]?.value as { email: string; teamName: string }[] | undefined) ?? [];
      const c = caps.find((x) => normEmail(x.email) === mail);
      if (c) prereg = { entry: 'team', teamName: c.teamName, contactName: '', phone: '', captain: true };
    } catch {
      /* egal */
    }
  }
  // Aktuelles Team (Manager-E-Mail aus der Kader-Meldung)? → Teamname, Kader
  // mit Nummern/Kapitän/Torwart und Logo übernehmen; Kontakt aus der
  // Vorregistrierung bleibt, falls vorhanden.
  const team = await managerTeam(mail);
  if (team) {
    prereg = {
      entry: 'team',
      contactName: (prereg?.contactName as string) || '',
      phone: (prereg?.phone as string) || '',
      since: prereg?.since,
      teamName: team.name,
      current: true,
      teamId: team.id,
      roster: team.roster,
      logoUrl: team.logoUrl,
    };
  }
  // Schon verbindlich gebucht? → Status anzeigen (und ggf. weiter bezahlen).
  const booking = await bookingByEmail(mail);
  const soldOut = (await takenSlots(cfg)) >= cfg.maxTeams;
  return res.json({ ok: true, token: signToken(mail), email: mail, prereg, booking, soldOut });
}

async function bookingByEmail(mail: string) {
  try {
    const rows = await sql`SELECT ref, status, team_name AS "teamName", package, price_cents AS "priceCents",
        early_bird AS "earlyBird", created_at AS "createdAt", paid_at AS "paidAt"
      FROM season_bookings WHERE email = ${mail} ORDER BY created_at DESC LIMIT 1`;
    const b = rows[0] as { ref: string; status: string; teamName: string; package: PackageId; priceCents: number; earlyBird: boolean; createdAt: string; paidAt: string | null } | undefined;
    if (!b) return null;
    const cfg = await getBookingConfig();
    const p = priceFor(cfg, b.package, b.earlyBird);
    const open = b.status === 'pending';
    return { ...b, payLink: open ? p.link : '', revolutLink: open ? p.revolut : '', packageLabel: p.label, reference: payReference(b.ref, b.teamName, p.label) };
  } catch {
    return null;
  }
}

// Logo (Bild oder PDF, max. 3 MB) als Data-URL → Vercel Blob.
const LOGO_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };
async function storeLogo(dataUrl: unknown, ref: string): Promise<string> {
  if (typeof dataUrl !== 'string' || !dataUrl) return '';
  const m = dataUrl.match(/^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/i);
  if (!m) throw new Error('Logo konnte nicht gelesen werden.');
  const ext = LOGO_TYPES[m[1].toLowerCase()];
  if (!ext) throw new Error('Logo bitte als PNG, JPG, WebP oder PDF.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length === 0 || buf.length > 3 * 1024 * 1024) throw new Error('Logo ist zu groß (max. 3 MB).');
  const blob = await put(`season2/logos/${ref}-${Date.now()}.${ext}`, buf, { access: 'public', contentType: m[1].toLowerCase() });
  return blob.url;
}

// Verbindliche Buchung abschicken.
async function bookingSubmit(req: VercelRequest, res: VercelResponse) {
  const cfg = await getBookingConfig();
  const allowed = await canBook(req, cfg);
  if (!allowed.ok) return res.status(403).json({ error: 'Die Buchung ist noch nicht freigeschaltet.' });
  const b = req.body ?? {};
  const email = readToken(b.token);
  if (!email) return res.status(400).json({ error: 'Deine Bestätigung ist abgelaufen. Bitte E-Mail erneut bestätigen.', expired: true });
  if (await tooManyAttempts('booking-submit', clientIp(req), 10, 30)) return res.status(429).json({ error: 'Zu viele Versuche. Bitte später erneut.' });

  if (allowed.preregOnly && !(await isPreregistered(email))) return badRequest(res, PREREG_ONLY_MSG);
  if (!allowed.test) {
    const slots = await slotCounts(cfg);
    if (slots.cur >= cfg.maxTeams) {
      return res.status(409).json({ error: `Leider ausgebucht – alle ${cfg.maxTeams} Startplätze für ${cfg.seasonLabel} sind vergeben.`, soldOut: true });
    }
    if (b.package === 'two' && slots.next >= cfg.maxTeamsNext) {
      return res.status(409).json({ error: `Das Doppelpaket ist ausgebucht – für die Folge-Season sind alle ${cfg.maxTeamsNext} Plätze vergeben. Ihr könnt noch ${cfg.seasonLabel} einzeln buchen.` });
    }
  }
  const existing = await bookingByEmail(email);
  if (existing && existing.status !== 'cancelled') {
    return res.status(409).json({ error: 'Zu dieser E-Mail gibt es schon eine verbindliche Buchung.', booking: existing });
  }

  const teamName = clamp(b.teamName, 60);
  const contactName = clamp(b.contactName, 80);
  const phone = clamp(b.phone, 40);
  if (!teamName) return badRequest(res, 'Bitte euren Teamnamen angeben.');
  if (!contactName) return badRequest(res, 'Bitte einen Ansprechpartner angeben.');
  if (!phone) return badRequest(res, 'Bitte eine Telefonnummer angeben (für Rückfragen).');
  const pkg: PackageId | null = b.package === 'one' || b.package === 'two' ? b.package : null;
  if (!pkg) return badRequest(res, 'Bitte ein Paket wählen.');

  // Kader prüfen.
  const raw: unknown[] = Array.isArray(b.roster) ? b.roster : [];
  const roster: RosterEntry[] = raw
    .map((r) => {
      const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
      const n = o.number === null || o.number === undefined || o.number === '' ? null : Math.round(Number(o.number));
      return {
        firstName: clamp(o.firstName, 40),
        lastName: clamp(o.lastName, 40),
        number: n !== null && Number.isFinite(n) && n >= 0 && n <= 99 ? n : null,
        captain: o.captain === true,
        keeper: o.keeper === true,
      };
    })
    .filter((r) => r.firstName || r.lastName);
  if (roster.some((r) => !r.firstName || !r.lastName)) return badRequest(res, 'Bitte bei jedem Spieler Vor- und Nachnamen angeben.');
  if (roster.length < cfg.minSquad || roster.length > cfg.maxSquad) {
    return badRequest(res, `Der Kader braucht ${cfg.minSquad} bis ${cfg.maxSquad} Spieler.`);
  }
  if (roster.filter((r) => r.captain).length !== 1) return badRequest(res, 'Bitte genau einen Teamkapitän markieren.');
  if (!roster.some((r) => r.keeper)) return badRequest(res, 'Bitte mindestens einen Torwart markieren.');
  const nums = roster.map((r) => r.number).filter((n): n is number => n !== null);
  if (new Set(nums).size !== nums.length) return badRequest(res, 'Jede Rückennummer darf nur einmal vorkommen.');

  // Pflicht-Zustimmungen.
  if (b.acceptJersey !== true) return badRequest(res, 'Bitte die Trikot- und Rückennummern-Pflicht bestätigen.');
  if (b.acceptRules !== true) return badRequest(res, 'Bitte das Regelwerk bestätigen.');
  if (b.acceptTerms !== true) return badRequest(res, 'Bitte die Teilnahmebedingungen akzeptieren.');

  const early = pkg === 'two' && earlyBirdActive(cfg);
  const price = priceFor(cfg, pkg, early);
  const id = randomUUID();
  const ref = newRef();
  let logoUrl = '';
  try {
    logoUrl = await storeLogo(b.logo, ref);
  } catch (e) {
    return badRequest(res, e instanceof Error ? e.message : 'Logo-Fehler.');
  }
  // Aktuelles Team (Manager-E-Mail): Logo übernehmen, wenn kein neues kam.
  const current = await managerTeam(email);
  if (!logoUrl && b.keepLogo === true && current?.logoUrl) logoUrl = current.logoUrl;
  // Rechnungsadresse (Pflicht – an sie geht die Rechnung).
  const bill = (b.billing && typeof b.billing === 'object' ? b.billing : {}) as Record<string, unknown>;
  const billing = {
    name: clamp(bill.name, 120),
    street: clamp(bill.street, 120),
    zip: clamp(bill.zip, 12),
    city: clamp(bill.city, 80),
  };
  if (!billing.name || !billing.street || !billing.zip || !billing.city) {
    return badRequest(res, 'Bitte die vollständige Rechnungsadresse angeben (Name, Straße, PLZ, Ort).');
  }
  if (b.confirmPayable !== true) return badRequest(res, 'Bitte die zahlungspflichtige Buchung im Fenster bestätigen.');
  const now = new Date().toISOString();
  const consents = {
    acceptedAt: now,
    termsVersion: cfg.termsVersion,
    termsText: cfg.terms,
    termsCheckbox: TERMS_CHECKBOX,
    bindingNotice: bindingNotice(cfg.paymentDays),
    paymentDays: cfg.paymentDays,
    confirmedPaymentDialog: b.confirmPayable === true, // zweite Bestätigung im Pop-up
    rulesAccepted: true,
    jerseyAccepted: true,
    jerseyCheckbox: JERSEY_CHECKBOX,
    rulesText: cfg.rules,
    ip: clientIp(req),
    userAgent: clamp(req.headers['user-agent'], 300),
    testMode: allowed.test,
  };
  // Platz-Prüfung + Speichern in EINER Transaktion unter Sperre: Zwei Teams, die
  // gleichzeitig den letzten Platz buchen, können nicht beide durchkommen, und
  // ein Doppelklick legt keine zweite Buchung zur selben E-Mail an.
  const tx = await sql.transaction((txn) => [
    txn`SELECT pg_advisory_xact_lock(hashtext('season_booking_submit'))`,
    txn`INSERT INTO season_bookings
        (id, ref, email, status, team_name, contact_name, phone, package, price_cents, early_bird, roster, logo_url, consents, note, source_team_id, billing, created_at, updated_at)
      SELECT ${id}, ${ref}, ${email}, 'pending', ${teamName}, ${contactName}, ${phone}, ${pkg}, ${price.cents}, ${early},
        ${JSON.stringify(roster)}::jsonb, ${logoUrl}, ${JSON.stringify(consents)}::jsonb, ${clamp(b.note, 800)}, ${current?.id ?? ''}, ${JSON.stringify(billing)}::jsonb, now(), now()
      WHERE NOT EXISTS (SELECT 1 FROM season_bookings WHERE email = ${email} AND status <> 'cancelled')
        AND (${allowed.test}::boolean OR (
          (SELECT count(*) FROM season_bookings WHERE status <> 'cancelled' AND COALESCE((consents->>'testMode')::boolean, false) = false) < ${Math.max(0, cfg.maxTeams - reservedOf(cfg))}
          AND (${pkg} <> 'two' OR (SELECT count(*) FROM season_bookings WHERE package = 'two' AND status <> 'cancelled'
            AND COALESCE((consents->>'testMode')::boolean, false) = false) < ${cfg.maxTeamsNext})))
      RETURNING id`,
  ]);
  const inserted = Array.isArray(tx?.[1]) ? tx[1] : [];
  if (!inserted.length) {
    const again = await bookingByEmail(email);
    if (again && again.status !== 'cancelled') {
      return res.status(409).json({ error: 'Zu dieser E-Mail gibt es schon eine verbindliche Buchung.', booking: again });
    }
    return res.status(409).json({ error: `Leider ausgebucht – alle Startplätze sind gerade vergeben worden.`, soldOut: true });
  }

  // Bestätigung an das Team – inkl. Zahlung + vollständigen Teilnahmebedingungen.
  const reference = payReference(ref, teamName, price.label);
  const rosterHtml = roster
    .map((r) => `${r.number !== null ? `#${r.number} ` : ''}${escapeHtml(r.firstName)} ${escapeHtml(r.lastName)}${r.captain ? ' (C)' : ''}${r.keeper ? ' (TW)' : ''}`)
    .join('<br>');
  const termsHtml = escapeHtml(cfg.terms).replace(/\n/g, '<br>');
  const p = (s: string) => `<p style="font-family:Arial,Helvetica,sans-serif;color:#3a4441;font-size:14px;line-height:1.6;margin:0 0 12px;">${s}</p>`;
  try {
    await sendBrandedMail({
      to: email, from: FROM,
      subject: `Buchung eingegangen – ${teamName} (${ref})`,
      layout: {
        preheader: `Eure verbindliche ${cfg.seasonLabel}-Buchung ist eingegangen.`,
        heading: 'Buchung eingegangen ✅', accent: ACCENT, accentDark: ACCENT_DARK,
        intro: `Danke, ${contactName}! Die verbindliche Buchung von „${teamName}" für ${price.label} ist bei uns eingegangen.`,
        bodyHtml:
          `<div style="margin:0 0 14px;padding:16px;border:2px solid ${ACCENT};border-radius:14px;background:#f4f7ff;font-family:Arial,Helvetica,sans-serif;color:#1d2433;">
            <div style="font-size:12px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;color:${ACCENT};margin-bottom:10px;">Jetzt noch nichts bezahlen</div>
            <div style="font-size:14px;line-height:1.6;">Ihr bekommt in Kürze eine <strong>Rechnung per E-Mail</strong> über <strong>${eur(price.cents)}</strong> (${escapeHtml(price.label)}).${price.subsidy ? ` ${eur(price.subsidy)} übernimmt ${escapeHtml(cfg.partner.name)}.` : ''}</div>
            <div style="font-size:14px;line-height:1.6;margin-top:6px;">Zahlbar innerhalb von <strong>${cfg.paymentDays} Tagen</strong> ab Rechnungsdatum. Bitte gebt dann die Rechnungsnummer als Verwendungszweck an.</div>
            <div style="font-size:12.5px;line-height:1.5;color:#55607a;margin-top:10px;">Rechnung an: ${escapeHtml(billing.name)}, ${escapeHtml(billing.street)}, ${escapeHtml(billing.zip)} ${escapeHtml(billing.city)} · Buchungsnummer ${escapeHtml(ref)}</div>
          </div>` +
          p(`Euer Startplatz ist mit dieser Buchung reserviert. Die Buchung ist verbindlich – die Rechnung ist auch bei Rückzug oder Nichtantritt zu bezahlen.`) +
          p(`<strong>Euer Kader</strong><br>${rosterHtml}`) +
          p(`<strong>Hinweis:</strong> ${escapeHtml(bindingNotice(cfg.paymentDays))}`) +
          `<div style="margin-top:14px;padding:14px;border:1px solid #e2e8f5;border-radius:12px;font-family:Arial,Helvetica,sans-serif;color:#3a4441;font-size:12.5px;line-height:1.55;">
            <strong>Teilnahmebedingungen (Fassung: ${escapeHtml(cfg.termsVersion)}, akzeptiert am ${new Date(now).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })})</strong><br><br>${termsHtml}</div>`,
        footnote: 'Fragen? Antworte einfach auf diese E-Mail.',
      },
      text: `Buchung eingegangen: ${teamName} – ${price.label} – ${eur(price.cents)}${price.subsidy ? ` (${eur(price.subsidy)} übernimmt ${cfg.partner.name})` : ''}\nBuchungsnummer: ${ref}\n\nJetzt noch nichts bezahlen: Ihr bekommt eine Rechnung per E-Mail, zahlbar innerhalb von ${cfg.paymentDays} Tagen ab Rechnungsdatum.\nRechnung an: ${billing.name}, ${billing.street}, ${billing.zip} ${billing.city}\n\n${bindingNotice(cfg.paymentDays)}\n\nTeilnahmebedingungen (${cfg.termsVersion}):\n${cfg.terms}`,
    });
  } catch {
    /* Mail optional */
  }
  if (NOTIFY_TO) {
    try {
      await sendBrandedMail({
        to: NOTIFY_TO, from: FROM,
        subject: `💶 Neue verbindliche Buchung – ${teamName} (${eur(price.cents)})${allowed.test ? ' [TEST]' : ''}`,
        layout: {
          preheader: `${teamName} hat ${price.label} gebucht.`,
          heading: `Neue Buchung – ${cfg.seasonLabel}`, accent: ACCENT, accentDark: ACCENT_DARK,
          intro: `${teamName} (${contactName}, ${email}, ${phone}) hat ${price.label} für ${eur(price.cents)} gebucht.`,
          bodyHtml: p(`<strong>Buchungsnummer:</strong> ${ref}`) + p(`<strong>Kader (${roster.length})</strong><br>${rosterHtml}`) + (logoUrl ? p(`<a href="${escapeHtml(logoUrl)}">Team-Logo ansehen</a>`) : ''),
          footnote: 'Zahlungseingang bitte im Backoffice unter „Season-2-Buchungen" bestätigen.',
        },
        text: `Neue Buchung: ${teamName} – ${price.label} – ${eur(price.cents)} – ${ref}`,
      });
    } catch {
      /* optional */
    }
  }
  return res.json({ ok: true, booking: await bookingByEmail(email), reference });
}

// --- Admin ------------------------------------------------------------------
async function requireSignups(req: VercelRequest, res: VercelResponse): Promise<boolean> {
  const session = await getSession(req);
  if (!session) { res.status(401).json({ error: 'Nicht angemeldet' }); return false; }
  if (!hasPermission(session, 'bookings')) { res.status(403).json({ error: 'Keine Berechtigung.' }); return false; }
  return true;
}

async function adminBookings(_req: VercelRequest, res: VercelResponse) {
  const rows = await sql`SELECT id, ref, email, status, team_name AS "teamName", contact_name AS "contactName", phone,
      package, price_cents AS "priceCents", early_bird AS "earlyBird", roster, logo_url AS "logoUrl", consents, note,
      created_at AS "createdAt", paid_at AS "paidAt", team_id AS "teamId", transferred_at AS "transferredAt",
      source_team_id AS "sourceTeamId", billing, invoice_no AS "invoiceNo", invoice_at AS "invoiceAt", invoice_sent_at AS "invoiceSentAt"
    FROM season_bookings ORDER BY created_at DESC`;
  return res.json(rows);
}

// Testbuchung o. Ä. endgültig löschen (im Backoffice mit Rückfrage).
async function adminBookingDelete(req: VercelRequest, res: VercelResponse) {
  const { id } = req.body ?? {};
  if (typeof id !== 'string' || !id) return badRequest(res, 'Ungültig.');
  const cur = (await sql`SELECT invoice_no AS "invoiceNo" FROM season_bookings WHERE id = ${id}`)[0] as { invoiceNo: string } | undefined;
  if (cur?.invoiceNo && !cur.invoiceNo.startsWith('TEST-')) {
    return res.status(409).json({ error: `Diese Buchung hat die Rechnung ${cur.invoiceNo}. Rechnungen dürfen nicht einfach verschwinden – erst die Rechnung stornieren.` });
  }
  await sql`DELETE FROM season_bookings WHERE id = ${id}`;
  return res.json({ ok: true });
}

// Merken, dass der Kader in einen Liga-Verein übernommen wurde.
async function adminBookingTransfer(req: VercelRequest, res: VercelResponse) {
  const { id, teamId } = req.body ?? {};
  if (typeof id !== 'string' || typeof teamId !== 'string' || !teamId) return badRequest(res, 'Ungültig.');
  await sql`UPDATE season_bookings SET team_id = ${teamId.slice(0, 120)}, transferred_at = now(), updated_at = now() WHERE id = ${id}`;
  return res.json({ ok: true });
}

// --- Vorregistrierte anschreiben (Vorab-Zugang) -----------------------------
async function readInvites(): Promise<Record<string, string>> {
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'season_booking_invites'`;
    return (rows[0]?.value as Record<string, string>) ?? {};
  } catch {
    return {};
  }
}

// Alle Vorregistrierten (Teams + einzelne Spieler) und Season-1-Captains mit
// Einladungs- und Buchungsstatus.
async function adminInvites(_req: VercelRequest, res: VercelResponse) {
  const people = new Map<string, { email: string; name: string; teamName: string; source: 'team' | 'player' | 'captain' | 'manager'; createdAt: string | null }>();
  try {
    const rows = await sql`SELECT email, entry, team_name AS "teamName", contact_name AS "contactName", data, created_at AS "createdAt"
      FROM season_signups ORDER BY created_at ASC`;
    for (const r of rows as { email: string; entry: string; teamName: string; contactName: string; data: Record<string, unknown>; createdAt: string }[]) {
      const mail = normEmail(r.email);
      people.set(mail, {
        email: mail,
        name: r.contactName || (r.data?.name as string) || '',
        teamName: r.teamName || (r.data?.teamName as string) || '',
        source: r.entry === 'player' ? 'player' : 'team',
        createdAt: r.createdAt,
      });
    }
  } catch {
    /* keine Vorregistrierungen */
  }
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'season_captains'`;
    for (const c of ((rows[0]?.value as { email: string; teamName: string }[] | undefined) ?? [])) {
      const mail = normEmail(c.email);
      if (!mail || people.has(mail)) continue;
      people.set(mail, { email: mail, name: '', teamName: c.teamName, source: 'captain', createdAt: null });
    }
  } catch {
    /* egal */
  }
  // Manager der aktuellen Teams (Kader-Meldung) – auch sie bekommen den Vorab-Zugang.
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'managers'`;
    const map = (rows[0]?.value ?? {}) as Record<string, unknown>;
    const names = new Map(((await sql`SELECT id, name FROM teams`) as { id: string; name: string }[]).map((t) => [t.id, t.name]));
    for (const [teamId, list] of Object.entries(map)) {
      if (!Array.isArray(list)) continue;
      for (const e of list) {
        if (typeof e !== 'string' || !isEmail(e)) continue;
        const mail = normEmail(e);
        const prev = people.get(mail);
        people.set(mail, { email: mail, name: prev?.name ?? '', teamName: names.get(teamId) ?? prev?.teamName ?? '', source: 'manager', createdAt: prev?.createdAt ?? null });
      }
    }
  } catch {
    /* keine Manager */
  }
  const invites = await readInvites();
  const booked = new Map<string, string>();
  try {
    const rows = await sql`SELECT email, status FROM season_bookings WHERE status <> 'cancelled'`;
    for (const r of rows as { email: string; status: string }[]) booked.set(normEmail(r.email), r.status);
  } catch {
    /* egal */
  }
  return res.json(
    [...people.values()].map((p) => ({ ...p, invitedAt: invites[p.email] ?? null, booking: booked.get(p.email) ?? null })),
  );
}

// Einladungsmail an Vorregistrierte – eigenes, dunkles Season-2-Design
// (passend zur Landingpage). `base` = https://<host> für Bild-URLs.
// Zwei Varianten:
//  • 'current' – Manager der aktuellen Teams: „Euer Platz wartet", Kader &
//    Logo sind schon drin;
//  • 'prereg'  – Vorregistrierte (neue Teams): Vorsprung + „nur X Plätze".
export type InviteKind = 'current' | 'prereg';
export function inviteMail(cfg: BookingConfig, link: string, base = 'https://hero-league.de', kind: InviteKind = 'prereg', teamName = '') {
  const max = cfg.maxTeams;
  const team = teamName ? escapeHtml(teamName) : '';
  const v = kind === 'current'
    ? {
        pre: `Euer Startplatz für ${cfg.seasonLabel} wartet – Kader und Logo sind schon eingetragen.`,
        kicker: team ? `Für ${team}` : 'Für euer Team',
        head: 'Euer Platz wartet.',
        intro: `Als Team aus Season One könnt ihr euren Startplatz für ${escapeHtml(cfg.seasonLabel)} jetzt sichern – <strong style="color:#ffffff;">noch bevor neue Teams buchen können.</strong> Euren Kader mit Rückennummern und euer Logo haben wir schon für euch eingetragen.`,
        box: `🏆 <strong style="color:#D7FF3B;">${escapeHtml(cfg.seasonLabel)} wächst auf ${max} Teams in zwei Ligen</strong> – und die Plätze sind heiß begehrt. Bucht jetzt verbindlich, dann ist euer Platz sicher.`,
        steps: ['Mit dieser E-Mail anmelden', 'Kader &amp; Logo prüfen', 'Paket wählen &amp; verbindlich buchen – Rechnung folgt'],
        subject: `⚡ ${cfg.seasonLabel}: Euer Platz wartet${teamName ? `, ${teamName}` : ''}`,
        textIntro: `Als Team aus Season One könnt ihr euren Startplatz jetzt sichern – noch bevor neue Teams buchen können. Kader und Logo sind schon eingetragen – ihr müsst nur noch prüfen.\n${cfg.seasonLabel} wächst auf ${max} Teams in zwei Ligen – bucht jetzt verbindlich, dann ist euer Platz sicher.`,
      }
    : {
        pre: `Ihr seid vorregistriert und könnt jetzt vor allen anderen buchen – die Plätze sind begrenzt.`,
        kicker: 'Exklusiv für euch',
        head: 'Ihr seid zuerst dran.',
        intro: `Weil ihr euch vorregistriert habt, könnt ihr euren Startplatz für ${escapeHtml(cfg.seasonLabel)} jetzt schon sichern – <strong style="color:#ffffff;">bevor die Buchung für alle öffnet.</strong> Teamname und Kontakt aus eurer Vorregistrierung sind schon eingetragen – ihr ergänzt nur noch euren Kader und euer Logo.`,
        box: `🔥 <strong style="color:#D7FF3B;">${escapeHtml(cfg.seasonLabel)} wächst auf ${max} Teams in zwei Ligen</strong> – die Teams aus Season One sind schon eingeladen, und die Plätze gehen schnell weg. Wer zuerst verbindlich bucht, ist dabei.`,
        steps: ['Mit dieser E-Mail anmelden', 'Teamname &amp; Kontakt sind schon drin', 'Kader &amp; Logo eintragen – fertig'],
        subject: `⚡ ${cfg.seasonLabel}: Ihr seid zuerst dran – die Plätze sind begrenzt`,
        textIntro: `Weil ihr euch vorregistriert habt, könnt ihr euren Startplatz jetzt schon sichern – bevor die Buchung für alle öffnet. Teamname und Kontakt aus eurer Vorregistrierung sind schon eingetragen, ihr ergänzt nur noch Kader und Logo.\n${cfg.seasonLabel} wächst auf ${max} Teams in zwei Ligen – wer zuerst verbindlich bucht, ist dabei.`,
      };
  const until = earlyBirdUntil(cfg);
  const untilTxt = until
    ? new Date(until).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '';
  const F = "font-family:'Saira Condensed','Arial Narrow',Arial,Helvetica,sans-serif;";
  const T = 'font-family:Arial,Helvetica,sans-serif;';
  const label = escapeHtml(cfg.seasonLabel);
  const step = (n: string, t: string) =>
    `<td width="33%" valign="top" style="padding:0 4px;">
      <div style="background:#0E1430;border:1px solid #1E2A5E;border-radius:14px;padding:12px 10px;text-align:center;">
        <div style="${F}font-size:22px;font-weight:900;color:#D7FF3B;line-height:1;">${n}</div>
        <div style="${T}font-size:12px;line-height:1.35;color:#C9D0E6;margin-top:6px;">${t}</div>
      </div></td>`;
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">
<style>@font-face{font-family:'Saira Condensed';font-weight:900;src:url(${escapeHtml(base)}/fonts/EJRLQgErUN8XuHNEtX81i9TmEkrnIcxQ962f.woff2) format('woff2');}</style></head>
<body style="margin:0;padding:0;background:#04060E;">
<span style="display:none!important;opacity:0;color:transparent;height:0;width:0;overflow:hidden">${escapeHtml(v.pre)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#04060E" style="background:#04060E;padding:20px 10px 32px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
  <tr><td style="padding:0 0 22px;">
    <a href="${escapeHtml(link)}" style="text-decoration:none;"><img src="${escapeHtml(base)}/assets/mail/season2-invite.jpg" width="560" alt="${label} – Vorab-Zugang für vorregistrierte Teams" style="display:block;width:100%;max-width:560px;height:auto;border:0;border-radius:20px;"></a>
  </td></tr>
  <tr><td style="padding:0 6px;">
    <div style="${T}font-size:11px;font-weight:800;letter-spacing:3px;text-transform:uppercase;color:#D7FF3B;">${v.kicker}</div>
    <div style="${F}font-size:36px;font-weight:900;line-height:1.02;text-transform:uppercase;color:#ffffff;margin:8px 0 14px;">${v.head}</div>
    <p style="${T}font-size:15px;line-height:1.6;color:#B8C0D9;margin:0 0 18px;">${v.intro}</p>
  </td></tr>
  <tr><td style="padding:0 6px 20px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="#141A0A" style="background:#141A0A;border:1px solid #4A5A14;border-radius:16px;padding:14px 16px;">
      <div style="${T}font-size:14px;line-height:1.5;color:#E9FF9A;">${v.box}</div>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding:0 6px 22px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#D7FF3B" style="background:#D7FF3B;border-radius:16px;">
      <a href="${escapeHtml(link)}" style="display:block;${F}font-size:18px;font-weight:900;letter-spacing:.5px;text-transform:uppercase;color:#06091A;text-decoration:none;padding:17px 14px;white-space:nowrap;">Startplatz sichern&nbsp;&rarr;</a>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding:0 2px 20px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      ${step('1', v.steps[0])}${step('2', v.steps[1])}${step('3', v.steps[2])}
    </tr></table>
  </td></tr>
  ${untilTxt ? `<tr><td style="padding:0 6px 22px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="#0B1236" style="background:#0B1236;border:1px solid #2F5BFF;border-radius:16px;padding:14px 16px;">
      <div style="${T}font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#8FA8FF;">Early Bird · Doppelpaket</div>
      <div style="${F}font-size:24px;font-weight:900;color:#ffffff;margin-top:6px;line-height:1.15;">${escapeHtml(twoSeasonsLabel(cfg))}: ${eur(cfg.priceTwoEarly)} <span style="${T}font-size:15px;font-weight:700;color:#F43F5E;text-decoration:line-through;">${eur(cfg.priceOne * 2)}</span></div>
      <div style="${T}font-size:13px;line-height:1.5;color:#B8C0D9;margin-top:6px;">Das sind nur ${eur(Math.round(cfg.priceTwoEarly / 2))} pro Season – eine einzelne Season kostet ${eur(cfg.priceOne)}.<br>Early Bird gilt nur bis <strong style="color:#ffffff;">${escapeHtml(untilTxt)} Uhr</strong>.</div>
    </td></tr></table>
  </td></tr>` : ''}
  <tr><td align="center" style="padding:6px 6px 0;">
    <img src="${escapeHtml(base)}/assets/hero-league-logo.png" alt="Hero League" height="34" style="height:34px;width:auto;border:0;opacity:.8;">
    <p style="${T}font-size:11.5px;line-height:1.6;color:#5E6788;margin:10px 0 0;">Euer persönlicher Vorab-Zugang – bitte nicht weiterleiten.<br>Fragen? Antwortet einfach auf diese Mail. · <a href="https://hero-league.de" style="color:#8FA8FF;text-decoration:none;">hero-league.de</a></p>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [
    `${cfg.seasonLabel} – ${kind === 'current' ? 'euer Platz wartet' : 'ihr seid zuerst dran'}.`,
    '',
    v.textIntro,
    '',
    `Jetzt Startplatz sichern: ${link}`,
    untilTxt ? `\nEarly Bird (Doppelpaket): ${twoSeasonsLabel(cfg)} zusammen für ${eur(cfg.priceTwoEarly)} statt ${eur(cfg.priceOne * 2)} – nur ${eur(Math.round(cfg.priceTwoEarly / 2))} pro Season (einzelne Season: ${eur(cfg.priceOne)}). Gilt bis ${untilTxt} Uhr.` : '',
    '',
    'Euer persönlicher Vorab-Zugang – bitte nicht weiterleiten.',
  ].join('\n');
  return { subject: v.subject, html, text };
}

// Einladung mit Vorab-Link an ausgewählte Vorregistrierte (max. 10 je Aufruf –
// das Backoffice schickt größere Listen in Paketen, damit nichts abbricht).
async function adminInvite(req: VercelRequest, res: VercelResponse) {
  const list: unknown[] = Array.isArray(req.body?.emails) ? req.body.emails : [];
  const emails = [...new Set(list.filter(isEmail).map((e) => normEmail(e as string)))].slice(0, 10);
  if (emails.length === 0) return badRequest(res, 'Keine gültigen E-Mail-Adressen.');
  const cfg = await ensureAccessKey(await getBookingConfig());
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'hero-league.de');
  const base = `https://${host}`;
  const link = `${base}/season2?zugang=${encodeURIComponent(cfg.accessKey)}`;
  const invites = await readInvites();
  const sent: string[] = [];
  const failed: string[] = [];
  for (const to of emails) {
    try {
      // Manager eines aktuellen Teams → eigene Mail („Euer Platz wartet").
      const team = await managerTeam(to);
      const mail = team ? inviteMail(cfg, link, base, 'current', team.name) : inviteMail(cfg, link, base, 'prereg');
      await sendMail({ to, from: FROM, ...mail });
      invites[to] = new Date().toISOString();
      sent.push(to);
    } catch {
      failed.push(to);
    }
  }
  await sql`INSERT INTO settings (key, value) VALUES ('season_booking_invites', ${JSON.stringify(invites)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  return res.json({ ok: true, sent, failed });
}

// Vorab-Schlüssel anlegen, falls noch keiner existiert.
// Einstellungen speichern – der Rechnungszähler (invoice.nextNo) kann dabei NIE sinken,
// auch wenn parallel gerade eine Rechnung erstellt wurde (sonst doppelte Nummern).
async function saveConfig(next: BookingConfig): Promise<void> {
  await sql`INSERT INTO settings (key, value) VALUES ('season_booking', ${JSON.stringify(next)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value || jsonb_build_object('invoice',
      COALESCE(EXCLUDED.value->'invoice', '{}'::jsonb) || jsonb_build_object('nextNo', GREATEST(
        COALESCE((settings.value->'invoice'->>'nextNo')::int, 1), COALESCE((EXCLUDED.value->'invoice'->>'nextNo')::int, 1))))`;
}

async function ensureAccessKey(cfg: BookingConfig, force = false): Promise<BookingConfig> {
  if (cfg.accessKey && !force) return cfg;
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let key = '';
  for (let i = 0; i < 10; i++) key += abc[randomInt(0, abc.length)];
  const next = { ...cfg, accessKey: key };
  await saveConfig(next);
  return next;
}

async function adminBookingStatus(req: VercelRequest, res: VercelResponse) {
  const { id, status } = req.body ?? {};
  if (typeof id !== 'string' || !['pending', 'paid', 'cancelled'].includes(status)) return badRequest(res, 'Ungültig.');
  if (status === 'cancelled') {
    const cur = (await sql`SELECT invoice_no AS "invoiceNo" FROM season_bookings WHERE id = ${id}`)[0] as { invoiceNo: string } | undefined;
    if (cur?.invoiceNo && !cur.invoiceNo.startsWith('TEST-')) {
      return res.status(409).json({ error: `Zu dieser Buchung gibt es die Rechnung ${cur.invoiceNo} – bitte über „Rechnung stornieren" stornieren (dabei entsteht die Stornorechnung).` });
    }
  }
  const rows = await sql`UPDATE season_bookings SET status = ${status},
      paid_at = ${status === 'paid' ? new Date().toISOString() : null}, updated_at = now()
    WHERE id = ${id} RETURNING ref, email, team_name AS "teamName", contact_name AS "contactName", package, price_cents AS "priceCents"`;
  const b = rows[0] as { ref: string; email: string; teamName: string; contactName: string; priceCents: number } | undefined;
  if (!b) return res.status(404).json({ error: 'Nicht gefunden' });
  if (status === 'paid' && req.body?.notify !== false) {
    const cfg = await getBookingConfig();
    try {
      await sendBrandedMail({
        to: b.email, from: FROM,
        subject: `Zahlung eingegangen – ${b.teamName} ist dabei! 🏆`,
        layout: {
          preheader: `Euer Startplatz für ${cfg.seasonLabel} ist fix.`,
          heading: 'Ihr seid dabei! 🏆', accent: ACCENT, accentDark: ACCENT_DARK,
          intro: `Hi ${b.contactName}, eure Zahlung über ${eur(b.priceCents)} (${b.ref}) ist eingegangen. Der Startplatz von „${b.teamName}" für ${cfg.seasonLabel} ist damit fix.`,
          bodyHtml: `<p style="font-family:Arial,Helvetica,sans-serif;color:#3a4441;font-size:14px;line-height:1.6;margin:0;">Alle weiteren Infos zum Start bekommt ihr rechtzeitig per E-Mail. Denkt an eure Trikots mit festen Rückennummern!</p>`,
          footnote: 'Fragen? Antworte einfach auf diese E-Mail.',
        },
        text: `Zahlung eingegangen – ${b.teamName} ist für ${cfg.seasonLabel} dabei! (${b.ref})`,
      });
    } catch {
      /* optional */
    }
  }
  return res.json({ ok: true });
}

async function adminBookingConfig(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'GET') {
    const cfg = await ensureAccessKey(await getBookingConfig());
    await earlyBirdReminders(cfg).catch(() => {});
    return res.json({ ...cfg, invoicesIssued: await invoicesIssued() });
  }
  const c = (req.body ?? {}) as Partial<BookingConfig> & { newKey?: boolean };
  const cur = await ensureAccessKey(await getBookingConfig(), c.newKey === true);
  const link = (v: unknown, fallback: string) => {
    const s = clamp(v, 500);
    return s === '' ? '' : /^https:\/\//i.test(s) ? s : fallback;
  };
  const cents = (v: unknown, fallback: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? n : fallback;
  };
  const openAt = clamp(c.openAt, 40);
  const issued = await invoicesIssued();
  const next: BookingConfig = {
    published: c.published === true,
    open: c.open === true,
    preregOnly: c.preregOnly !== false,
    accessKey: cur.accessKey,
    seasonLabel: clamp(c.seasonLabel, 40) || cur.seasonLabel,
    startInfo: clamp(c.startInfo, 120),
    seasonDates: clamp(c.seasonDates, 80),
    nextSeasonDates: clamp(c.nextSeasonDates, 80),
    openAt: openAt && Number.isFinite(new Date(openAt).getTime()) ? new Date(openAt).toISOString() : '',
    earlyBirdDays: Math.min(60, Math.max(0, Math.round(Number(c.earlyBirdDays ?? cur.earlyBirdDays)) || 0)),
    earlyBirdEnd: (() => {
      const e = clamp(c.earlyBirdEnd, 40);
      return e && Number.isFinite(new Date(e).getTime()) ? new Date(e).toISOString() : '';
    })(),
    deadlineBasis: c.deadlineBasis === 'payment' ? 'payment' : 'booking',
    priceOne: cents(c.priceOne, cur.priceOne),
    priceTwo: cents(c.priceTwo, cur.priceTwo),
    priceTwoEarly: cents(c.priceTwoEarly, cur.priceTwoEarly),
    partner: (() => {
      // Fehlt das Feld (älteres Backoffice), bleibt der gespeicherte Stand.
      if (!c.partner || typeof c.partner !== 'object') return cur.partner;
      const pp = c.partner as Partial<PartnerSubsidy>;
      return { name: clamp(pp.name, 60), cents: Math.min(cents(pp.cents, cur.partner.cents), 100_000), live: pp.live === true };
    })(),
    paymentDays: Math.min(90, Math.max(7, Math.round(Number(c.paymentDays ?? cur.paymentDays)) || 30)),
    payLink: link(c.payLink, cur.payLink),
    revolutLink: link(c.revolutLink, cur.revolutLink),
    invoice: (() => {
      const inv = cleanInvoice(c.invoice, cur.invoice);
      // Sobald es Rechnungen gibt, ist die laufende Nummer fest (keine Lücken durch Hochsetzen).
      return issued ? { ...inv, nextNo: cur.invoice.nextNo } : inv;
    })(),
    minSquad: Math.min(30, Math.max(1, Math.round(Number(c.minSquad ?? cur.minSquad)) || cur.minSquad)),
    maxSquad: Math.min(40, Math.max(1, Math.round(Number(c.maxSquad ?? cur.maxSquad)) || cur.maxSquad)),
    maxTeams: Math.min(200, Math.max(1, Math.round(Number(c.maxTeams ?? cur.maxTeams)) || cur.maxTeams)),
    maxTeamsNext: Math.min(200, Math.max(1, Math.round(Number(c.maxTeamsNext ?? cur.maxTeamsNext)) || cur.maxTeamsNext)),
    reservedSlots: Math.min(200, Math.max(0, Math.round(Number(c.reservedSlots ?? cur.reservedSlots)) || 0)),
    termsVersion: clamp(c.termsVersion, 60) || cur.termsVersion,
    terms: clamp(c.terms, 20000) || cur.terms,
    rules: clamp(c.rules, 30000) || cur.rules,
  };
  await saveConfig(next);
  return res.json({ ...(await getBookingConfig()), invoicesIssued: issued });
}

// --- Rechnungen ---------------------------------------------------------------
// Ablauf: „Rechnung erstellen" vergibt die Nummer (atomar, einmalig) und legt die
// Rechnung mit eingefrorenen Daten + fertiger PDF im Archiv ab (invoiceArchive.ts).
// Danach ändert sich an dieser Rechnung nichts mehr – Korrektur nur per Storno.
function invoiceCtx(cfg: BookingConfig): InvoiceContext {
  return {
    seasonLabel: cfg.seasonLabel, twoLabel: twoSeasonsLabel(cfg), seasonDates: cfg.seasonDates,
    nextSeasonDates: cfg.nextSeasonDates, paymentDays: cfg.paymentDays, inv: cfg.invoice,
  };
}
type InvoiceRow = Omit<InvoiceBooking, 'invoiceNo' | 'invoiceAt'> & {
  invoiceNo: string; invoiceAt: string | null; invoiceSentAt: string | null; status: string; consents: Record<string, unknown> | null;
};
const loadInvoiceRow = async (id: string) =>
  (await sql`SELECT ref, email, team_name AS "teamName", contact_name AS "contactName", package,
      price_cents AS "priceCents", early_bird AS "earlyBird", billing, invoice_no AS "invoiceNo", invoice_at AS "invoiceAt",
      invoice_sent_at AS "invoiceSentAt", status, consents FROM season_bookings WHERE id = ${id}`)[0] as InvoiceRow | undefined;
const pdfName = (inv: ArchivedInvoice) => `${inv.kind === 'storno' ? 'Stornorechnung' : 'Rechnung'}-${inv.no}.pdf`;

// Rechnung erstellen (falls noch keine) und optional per E-Mail (mit PDF im Anhang) senden.
async function adminBookingInvoice(req: VercelRequest, res: VercelResponse) {
  const { id, send } = req.body ?? {};
  if (typeof id !== 'string' || !id) return badRequest(res, 'Ungültig.');
  const cfg = await getBookingConfig();
  const ctx = invoiceCtx(cfg);
  await backfillArchive(ctx);
  let b = await loadInvoiceRow(id);
  if (!b) return res.status(404).json({ error: 'Nicht gefunden' });
  if (!b.invoiceNo) {
    const missing = invoiceMissing(cfg.invoice);
    if (missing.length) return badRequest(res, `Erst die Rechnungsdaten in den Einstellungen ausfüllen: ${missing.join(', ')}.`);
    if (b.status === 'cancelled') return badRequest(res, 'Für stornierte Buchungen wird keine Rechnung erstellt.');
    const snap = snapshotOf(b, ctx);
    if (b.consents?.testMode) await issueTestInvoice(id, snap);
    else await issueInvoice(id, snap);
    b = (await loadInvoiceRow(id))!;
    if (!b.invoiceNo) return res.status(409).json({ error: 'Die Rechnung konnte nicht erstellt werden – bitte noch einmal versuchen.' });
  }
  const inv = await getInvoice(b.invoiceNo);
  if (!inv) return res.status(500).json({ error: 'Rechnung nicht im Archiv gefunden.' });
  // PDF sofort erzeugen und ablegen (ab jetzt jederzeit herunterladbar).
  const pdf = await invoicePdfBytes(inv.no);
  if (!pdf) return res.status(500).json({ error: 'Die PDF konnte nicht erzeugt werden.' });
  if (send === true) {
    if (!process.env.RESEND_API_KEY) return res.status(500).json({ error: 'E-Mail-Versand ist nicht eingerichtet.' });
    const doc = { ...inv.data.booking, invoiceNo: inv.no, invoiceAt: inv.issuedAt };
    try {
      await sendMail({
        to: b.email, from: FROM,
        subject: `Rechnung ${inv.no} – ${inv.data.booking.teamName} · Hero League ${inv.data.ctx.seasonLabel}`,
        html: invoiceHtml(doc, inv.data.ctx),
        text: invoiceText(doc, inv.data.ctx),
        attachments: [{ filename: pdfName(inv), content: pdf.toString('base64') }],
        bcc: cfg.invoice.copyTo ? [cfg.invoice.copyTo] : undefined, // Beleg-Kopie an die Liga
      });
    } catch {
      return res.status(502).json({ error: 'Die E-Mail konnte nicht verschickt werden.' });
    }
    await sql`UPDATE season_bookings SET invoice_sent_at = now(), updated_at = now() WHERE id = ${id} AND invoice_no = ${inv.no}`;
    await markInvoiceSent(inv.no);
    b = (await loadInvoiceRow(id))!;
  }
  return res.json({ invoiceNo: inv.no, invoiceAt: inv.issuedAt, invoiceSentAt: b.invoiceSentAt });
}

// Rechnung stornieren: Stornorechnung (eigene Nummer, PDF im Archiv). Wurde die Rechnung
// verschickt, bekommt das Team die Stornorechnung automatisch per E-Mail. Optional wird
// die Buchung gleich mit storniert.
async function adminBookingInvoiceCancel(req: VercelRequest, res: VercelResponse) {
  const { id, cancelBooking } = req.body ?? {};
  if (typeof id !== 'string' || !id) return badRequest(res, 'Ungültig.');
  const cfg = await getBookingConfig();
  await backfillArchive(invoiceCtx(cfg));
  const b = await loadInvoiceRow(id);
  if (!b) return res.status(404).json({ error: 'Nicht gefunden' });
  if (!b.invoiceNo) return badRequest(res, 'Zu dieser Buchung gibt es keine offene Rechnung.');
  const orig = await getInvoice(b.invoiceNo);
  if (!orig) return res.status(500).json({ error: 'Rechnung nicht im Archiv gefunden.' });
  let stornoNo = '';
  let mailed = false;
  if (orig.kind === 'test') {
    await releaseTestInvoice(orig.no);
  } else {
    const no = await issueStorno(orig);
    if (!no) return res.status(409).json({ error: 'Die Rechnung ist bereits storniert.' });
    stornoNo = no;
    const storno = (await getInvoice(no))!;
    const pdf = await invoicePdfBytes(no);
    if (orig.sentAt && pdf && process.env.RESEND_API_KEY) {
      try {
        await sendBrandedMail({
          to: b.email, from: FROM,
          bcc: cfg.invoice.copyTo ? [cfg.invoice.copyTo] : undefined, // Beleg-Kopie an die Liga
          subject: `Stornorechnung ${no} zu Rechnung ${orig.no} – ${orig.teamName}`,
          layout: {
            preheader: `Die Rechnung ${orig.no} ist storniert.`,
            heading: 'Stornorechnung', accent: ACCENT, accentDark: ACCENT_DARK,
            intro: `Hi ${b.contactName}, die Rechnung ${orig.no} vom ${new Date(orig.issuedAt).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })} ist storniert. Im Anhang findet ihr die Stornorechnung ${no}.`,
            bodyHtml: '',
            footnote: 'Fragen? Antworte einfach auf diese E-Mail.',
          },
          text: `Die Rechnung ${orig.no} ist storniert. Im Anhang findet ihr die Stornorechnung ${no}.`,
          attachments: [{ filename: pdfName(storno), content: pdf.toString('base64') }],
        });
        await markInvoiceSent(no);
        mailed = true;
      } catch {
        /* Storno steht trotzdem im Archiv; Mail kann man von dort aus manuell nachschicken */
      }
    }
  }
  if (cancelBooking === true) await sql`UPDATE season_bookings SET status = 'cancelled', paid_at = NULL, updated_at = now() WHERE id = ${id}`;
  return res.json({ ok: true, stornoNo, mailed });
}

// Rechnungsadresse korrigieren – nur ohne aktive Rechnung (sonst erst stornieren).
async function adminBookingBilling(req: VercelRequest, res: VercelResponse) {
  const { id, billing } = req.body ?? {};
  if (typeof id !== 'string' || !id || !billing || typeof billing !== 'object') return badRequest(res, 'Ungültig.');
  const bill = billing as Record<string, unknown>;
  const next = { name: clamp(bill.name, 120), street: clamp(bill.street, 120), zip: clamp(bill.zip, 12), city: clamp(bill.city, 80) };
  if (!next.name || !next.street || !next.zip || !next.city) return badRequest(res, 'Bitte Name, Straße, PLZ und Ort angeben.');
  const rows = await sql`UPDATE season_bookings SET billing = ${JSON.stringify(next)}::jsonb, updated_at = now()
    WHERE id = ${id} AND invoice_no = '' RETURNING id`;
  if (!rows.length) return res.status(409).json({ error: 'Zu dieser Buchung gibt es schon eine Rechnung – erst stornieren, dann die Adresse ändern.' });
  return res.json({ ok: true, billing: next });
}

// Testrechnung (Muster-Team) an eine beliebige Adresse – mit der gespeicherten Vorlage.
// Nur Vorschau: keine echte Nummer, nichts im Archiv, deutlich als ungültig markiert.
async function adminInvoiceTestMail(req: VercelRequest, res: VercelResponse) {
  const raw = req.body?.email;
  if (!isEmail(raw)) return badRequest(res, 'Bitte eine gültige E-Mail-Adresse angeben.');
  const email = normEmail(raw);
  const cfg = await getBookingConfig();
  const missing = invoiceMissing(cfg.invoice);
  if (missing.length) return badRequest(res, `Erst die Rechnungsdaten ausfüllen und speichern: ${missing.join(', ')}.`);
  if (!process.env.RESEND_API_KEY) return res.status(500).json({ error: 'E-Mail-Versand ist nicht eingerichtet.' });
  const ctx = invoiceCtx(cfg);
  const two = req.body?.package !== 'one';
  const booking = {
    ref: 'S2-MUSTER', teamName: 'Musterteam FC', contactName: 'Max Muster', email,
    package: (two ? 'two' : 'one') as 'one' | 'two', priceCents: two ? cfg.priceTwoEarly : cfg.priceOne, earlyBird: two,
    billing: { name: 'Max Muster', street: 'Musterstraße 1', zip: '12345', city: 'Musterstadt' }, status: 'pending',
  };
  const no = 'TEST-MUSTER';
  const issuedAt = new Date().toISOString();
  const pdf = await invoicePdf({ kind: 'test', no, issuedAt, booking, ctx });
  const doc = { ...booking, invoiceNo: no, invoiceAt: issuedAt };
  try {
    await sendMail({
      to: email, from: FROM,
      subject: `TESTRECHNUNG (nicht gültig) – Vorschau · Hero League ${cfg.seasonLabel}`,
      html: invoiceHtml(doc, ctx),
      text: `TESTRECHNUNG – nicht gültig, nur Vorschau.\n\n${invoiceText(doc, ctx)}`,
      attachments: [{ filename: 'Testrechnung-Vorschau.pdf', content: Buffer.from(pdf).toString('base64') }],
    });
  } catch {
    return res.status(502).json({ error: 'Die E-Mail konnte nicht verschickt werden.' });
  }
  return res.json({ ok: true });
}

// Archiv: alle Rechnungen + Stornorechnungen (ohne PDF-Daten).
async function adminInvoiceList(_req: VercelRequest, res: VercelResponse) {
  await backfillArchive(invoiceCtx(await getBookingConfig()));
  return res.json(await listInvoices());
}

// Fertige PDF aus dem Archiv (ansehen oder herunterladen).
async function adminInvoicePdf(req: VercelRequest, res: VercelResponse) {
  const no = String(req.query.no ?? '').slice(0, 80);
  const inv = no ? await getInvoice(no) : null;
  const pdf = inv ? await invoicePdfBytes(no) : null;
  if (!inv || !pdf) return res.status(404).json({ error: 'Rechnung nicht gefunden.' });
  const name = pdfName(inv).replace(/[^\w.-]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.dl ? 'attachment' : 'inline'}; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).send(pdf);
}

// --- Dispatcher (aus seasonSignup aufgerufen) -------------------------------
export async function seasonBooking(req: VercelRequest, res: VercelResponse, action: string): Promise<boolean> {
  if (req.method === 'GET' && action === 'booking-config') return void (await bookingConfig(req, res)), true;
  if (req.method === 'POST' && action === 'booking-request-code') return void (await bookingRequestCode(req, res)), true;
  if (req.method === 'POST' && action === 'booking-verify') return void (await bookingVerify(req, res)), true;
  if (req.method === 'POST' && action === 'booking-submit') return void (await bookingSubmit(req, res)), true;
  if (action.startsWith('admin-booking')) {
    if (!(await requireSignups(req, res))) return true;
    if (req.method === 'GET' && action === 'admin-bookings') return void (await adminBookings(req, res)), true;
    if (req.method === 'POST' && action === 'admin-booking-status') return void (await adminBookingStatus(req, res)), true;
    if (action === 'admin-booking-config') return void (await adminBookingConfig(req, res)), true;
    if (req.method === 'POST' && action === 'admin-booking-delete') return void (await adminBookingDelete(req, res)), true;
    if (req.method === 'POST' && action === 'admin-booking-invoice') return void (await adminBookingInvoice(req, res)), true;
    if (req.method === 'POST' && action === 'admin-booking-invoice-cancel') return void (await adminBookingInvoiceCancel(req, res)), true;
    if (req.method === 'POST' && action === 'admin-booking-invoice-test') return void (await adminInvoiceTestMail(req, res)), true;
    if (req.method === 'POST' && action === 'admin-booking-billing') return void (await adminBookingBilling(req, res)), true;
    if (req.method === 'GET' && action === 'admin-booking-invoices') return void (await adminInvoiceList(req, res)), true;
    if (req.method === 'GET' && action === 'admin-booking-invoice-pdf') return void (await adminInvoicePdf(req, res)), true;
    if (req.method === 'POST' && action === 'admin-booking-transfer') return void (await adminBookingTransfer(req, res)), true;
    if (req.method === 'GET' && action === 'admin-booking-invites') return void (await adminInvites(req, res)), true;
    if (req.method === 'POST' && action === 'admin-booking-invite') return void (await adminInvite(req, res)), true;
  }
  return false;
}
