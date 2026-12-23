// Client-Helfer für die öffentlichen Formulare: Season-2-Team-Anmeldung &
// Zuschauer-Tickets. Dünne Wrapper um apiFetch + Typen + ein optionales
// Cloudflare-Turnstile-Widget (nur aktiv, wenn ein Site-Key konfiguriert ist).
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from './api';

// --- Season-2-Anmeldung -----------------------------------------------------
export interface SignupConfig {
  open: boolean;
  seasonLabel: string;
  startInfo: string;
  minSquad: number;
  maxSquad: number;
  note: string;
  turnstileSiteKey: string;
  donationUrl?: string; // optionaler „Hero League unterstützen"-Link (aus den Ticket-Einstellungen)
}
export type PlayerRatings = { technik: number | null; ausdauer: number | null; tempo: number | null; uebersicht: number | null; abschluss: number | null };
export interface SignupPayload {
  email: string;
  code?: string;
  entry: 'team' | 'player';
  consent?: boolean;
  confirmOverwrite?: boolean; // bewusstes Überschreiben einer vorhandenen Anmeldung
  website?: string; // Honeypot
  turnstileToken?: string;
  phone?: string;
  motivation?: string;
  heardFrom?: string;
  // Team
  kind?: 'returning' | 'new';
  teamName?: string;
  contactName?: string;
  s1TeamName?: string;
  keepName?: boolean;
  rosterChange?: 'same' | 'minor' | 'major' | '';
  squadSize?: number | null;
  avgAge?: string;
  level?: 'hobby' | 'mixed' | 'ambitioniert' | '';
  clubPlayers?: number | null;
  hobbyPlayers?: number | null;
  // Spieler
  name?: string;
  age?: number | null;
  playerType?: 'verein' | 'hobby';
  position?: 'tor' | 'abwehr' | 'mittelfeld' | 'sturm' | 'flexibel' | '';
  foot?: 'links' | 'rechts' | 'beid' | '';
  ratings?: Partial<PlayerRatings>;
  club?: string;
  league?: string;
  years?: number | null;
  frequency?: 'selten' | 'monatlich' | 'woechentlich' | 'mehrmals' | '';
}
export interface SignupListItem {
  id: string; email: string; status: string; entry: 'team' | 'player'; kind: string;
  teamName: string; contactName: string; emailVerified: boolean;
  createdAt: string; updatedAt: string;
}
export interface SignupDetail extends SignupListItem {
  ip: string;
  data: {
    heardFrom?: string;
    // Team
    teamName?: string; contactName?: string; phone?: string; kind?: string;
    s1TeamName?: string; keepName?: boolean; rosterChange?: string;
    squadSize?: number | null; avgAge?: string; level?: string;
    clubPlayers?: number | null; hobbyPlayers?: number | null; motivation?: string;
    // Spieler
    name?: string; age?: number | null; playerType?: string;
    position?: string; foot?: string; ratings?: PlayerRatings;
    club?: string; league?: string; years?: number | null; frequency?: string;
  };
}
export interface Captain { email: string; teamName: string; }

export const fetchSignupConfig = () => apiFetch<SignupConfig>('/api/signup?action=config');
export const lookupCaptain = (email: string) =>
  apiFetch<{ found: boolean; teamName: string }>('/api/signup?action=captain-lookup', { method: 'POST', body: JSON.stringify({ email }) });
export const requestSignupCode = (body: Partial<SignupPayload>) =>
  apiFetch<{ ok: boolean; devCode?: string; alreadyRegistered?: boolean; existingLabel?: string; existingSince?: string }>(
    '/api/signup?action=request-code', { method: 'POST', body: JSON.stringify(body) });
// needsConfirm=true ⇒ zu dieser E-Mail existiert schon eine Anmeldung; das
// Überschreiben muss mit confirmOverwrite:true ausdrücklich bestätigt werden.
export const submitSignup = (body: SignupPayload) =>
  apiFetch<{ ok: boolean; needsConfirm?: boolean; existing?: { entry: string; label: string; createdAt: string } }>(
    '/api/signup?action=submit', { method: 'POST', body: JSON.stringify(body) });

export const signupAdminList = () => apiFetch<SignupListItem[]>('/api/signup?action=admin-list');
export const signupAdminDetail = (id: string) => apiFetch<SignupDetail>(`/api/signup?action=admin-detail&id=${encodeURIComponent(id)}`);
export const signupAdminDelete = (id: string) =>
  apiFetch<{ ok: boolean }>('/api/signup?action=admin-delete', { method: 'POST', body: JSON.stringify({ id }) });
export const signupAdminConfig = () =>
  apiFetch<{ config: Omit<SignupConfig, 'turnstileSiteKey'>; captains: Captain[]; turnstileActive: boolean }>('/api/signup?action=admin-config');
export const signupAdminSave = (body: { config?: Partial<SignupConfig>; captains?: Captain[] }) =>
  apiFetch<{ ok: boolean }>('/api/signup?action=admin-config', { method: 'POST', body: JSON.stringify(body) });

// --- Zuschauer-Tickets ------------------------------------------------------
// Block-Tickets: Zeitfenster eines Spieltags mit eigener Kapazität (+ Teams live aus dem Spielplan).
export interface TicketBlockTeam { id: string; name: string; shortName: string; logoUrl: string; color: string }
export interface TicketBlockPublic {
  id: string; label: string; from: string; to: string; capacity: number; remaining: number; teams: TicketBlockTeam[];
}
export interface TicketBlockConfig { id: string; label: string; from: string; to: string; capacity: number }
export interface TicketConfig {
  eventKey: string;
  open: boolean; title: string; dateLabel: string; locationLabel: string;
  capacity: number; remaining: number; maxPerEmail: number; note: string;
  hasDonation: boolean; turnstileSiteKey: string;
  accent: string; accentDark: string;
  consentText: string; // Einwilligungstext, im Backend gepflegt
  startsAt: string; // Beginn – ab dann keine Tickets mehr
  started: boolean; // true = Veranstaltung hat begonnen
  events?: TicketConfig[]; // alle offenen Veranstaltungen (ohne ?key=)
  blocks?: TicketBlockPublic[]; // nur bei Block-Tickets (ab 2 Blöcken)
  allowFull?: boolean; // „Ganzer Abend" wählbar
  // Auftritt (im Backend je Veranstaltung einstellbar)
  show?: boolean; highlight?: string; admission?: string; ticketCheck?: boolean;
  hideSeats?: boolean; // Platzzahlen verborgen: capacity = 0, remaining nur „frei" (> 0) oder 0
}
export interface TicketPayload {
  eventKey?: string;
  name: string; email: string; quantity: number;
  consent: boolean; // Einwilligung zur Datenspeicherung (Pflicht)
  website?: string; turnstileToken?: string;
  block?: string; // Block-Tickets: 'b1', 'b2' … oder 'all' (ganzer Abend)
}
export interface TicketAdminConfig {
  id: string;
  open: boolean; eventKey: string; title: string; dateLabel: string; locationLabel: string;
  capacity: number; maxPerEmail: number; note: string; donationUrl: string;
  donationPopup?: boolean; donationTitle?: string; donationText?: string; // Spenden-Pop-up nach der Bestätigung
  accent: string; accentDark: string; consentText: string; startsAt: string;
  selfCheckin?: boolean; // Selbst-Check-in am Eingang (QR-Plakat → /einchecken)
  link?: { seasonId: string; matchday: number } | null; // verknüpfter Liga-Spieltag
  blocks?: TicketBlockConfig[]; // ab 2 Blöcken: blockweise Tickets
  allowFull?: boolean;
  show?: boolean; // besondere Ticketseite (Scheinwerfer, goldenes Ticket, Animation)
  highlight?: string; // großes Wort unter dem Titel, z. B. „Ein Stargast kommt"
  admission?: string; // Einlass ab 'HH:MM'
  ticketCheck?: boolean; // Hinweis auf die Ticketkontrolle
  hideSeats?: boolean; // öffentlich nur „Begrenzte Plätze"
}
export interface TicketOverviewRow {
  id: string; eventKey: string; title: string; dateLabel: string;
  open: boolean; capacity: number; soldSeats: number;
}
export interface TicketRow {
  id: string; email: string; name: string; quantity: number; status: string;
  code: string | null; checkedIn: boolean; createdAt: string; verifiedAt: string | null;
  arrived: number; // wie viele Personen dieser Anmeldung tatsächlich da sind (0..quantity)
  consentAt: string | null; consentText: string | null;
  block?: string; // '' | 'b1' … | 'all'
}
export interface TicketAdminData {
  events: TicketAdminConfig[]; overview: TicketOverviewRow[];
  config: TicketAdminConfig | null; rows: TicketRow[]; capacity: number;
  soldSeats: number; confirmedCount: number; remaining: number;
  arrivedSeats?: number; // tatsächlich erschienene Personen (bestätigte Tickets)
  blocks?: { id: string; label: string; from: string; to: string; capacity: number; sold: number; arrived: number }[];
}
// Spieltage der aktuellen Saison zum Verknüpfen (mit Block-Vorschlag aus dem Spielplan).
export interface TicketMatchdayOption {
  matchday: number; date: string; firstTime: string; games: number; blocks: { from: string; to: string }[];
}
export const ticketAdminMatchdays = () =>
  apiFetch<{ season: { id: string; label: string } | null; matchdays: TicketMatchdayOption[] }>(
    '/api/event-tickets?action=admin-matchdays');

export const fetchTicketConfig = (eventKey?: string) =>
  apiFetch<TicketConfig>(`/api/event-tickets?action=config${eventKey ? `&key=${encodeURIComponent(eventKey)}` : ''}`);
export const requestTicketCode = (body: TicketPayload) =>
  apiFetch<{ ok: boolean; devCode?: string }>('/api/event-tickets?action=request-code', { method: 'POST', body: JSON.stringify(body) });
export const confirmTicket = (email: string, code: string, eventKey?: string) =>
  apiFetch<{
    ok: boolean; code: string; quantity: number; donationUrl?: string; alreadyConfirmed?: boolean;
    donationPopup?: boolean; donationTitle?: string; donationText?: string; blockLabel?: string;
  }>(
    '/api/event-tickets?action=confirm', { method: 'POST', body: JSON.stringify({ email, code, eventKey }) });

export const ticketAdminList = (eventKey?: string) =>
  apiFetch<TicketAdminData>(`/api/event-tickets?action=admin-list${eventKey ? `&key=${encodeURIComponent(eventKey)}` : ''}`);
export const ticketAdminCheckin = (id: string, checkedIn: boolean) =>
  apiFetch<{ ok: boolean }>('/api/event-tickets?action=admin-checkin', { method: 'POST', body: JSON.stringify({ id, checkedIn }) });
// Einlass mit Personenzahl (0..Anzahl Tickets der Anmeldung), jederzeit änderbar.
export const ticketAdminArrived = (id: string, arrived: number) =>
  apiFetch<{ ok: boolean; arrived: number }>('/api/event-tickets?action=admin-checkin', { method: 'POST', body: JSON.stringify({ id, arrived }) });
export const ticketAdminDelete = (id: string) =>
  apiFetch<{ ok: boolean }>('/api/event-tickets?action=admin-delete', { method: 'POST', body: JSON.stringify({ id }) });
// Speichert die GESAMTE Event-Liste (mehrere Veranstaltungen können parallel offen sein).
// Ganze Veranstaltung löschen (inkl. ihrer Anmeldungen).
export const ticketAdminDeleteEvent = (eventKey: string) =>
  apiFetch<{ ok: boolean; deletedTickets: number }>('/api/event-tickets?action=admin-delete-event', {
    method: 'POST', body: JSON.stringify({ eventKey }),
  });
export const ticketAdminSave = (events: TicketAdminConfig[]) =>
  apiFetch<{ ok: boolean; events: TicketAdminConfig[] }>('/api/event-tickets?action=admin-config', { method: 'POST', body: JSON.stringify({ events }) });

// --- Selbst-Check-in am Eingang (/einchecken) --------------------------------
export interface SelfCheckinEvent {
  eventKey: string; title: string; dateLabel: string; locationLabel: string; accent: string; accentDark: string;
}
export interface SelfTicket { firstName: string; code: string | null; quantity: number; arrived: number }
export const fetchSelfCheckinEvents = () =>
  apiFetch<{ events: SelfCheckinEvent[] }>('/api/event-tickets?action=self-config');
export const selfLookup = (eventKey: string, query: string) =>
  apiFetch<SelfTicket>('/api/event-tickets?action=self-lookup', { method: 'POST', body: JSON.stringify({ eventKey, query }) });
export const selfCheckin = (eventKey: string, query: string, arrived: number) =>
  apiFetch<{ ok: boolean; arrived: number; quantity: number; code: string | null }>(
    '/api/event-tickets?action=self-checkin', { method: 'POST', body: JSON.stringify({ eventKey, query, arrived }) });

// --- Einlass-Scanner (/scanner) ----------------------------------------------
export interface ScanAccess { eventKey: string; key: string }
export interface ScanStats { sold: number; inside: number }
export interface ScanInfo extends ScanStats { title: string }
export interface ScanTicket { code: string; name: string; quantity: number; arrived: number; blockLabel: string; lastAt: string | null }
const scanPost = <T,>(action: string, body: object) =>
  apiFetch<T>(`/api/event-tickets?action=${action}`, { method: 'POST', body: JSON.stringify(body) });
export const scanInfo = (a: ScanAccess) => scanPost<ScanInfo>('scan-info', a);
export const scanLookup = (a: ScanAccess, code: string) =>
  scanPost<{ ticket: ScanTicket | null; otherEvent?: string; stats: ScanStats }>('scan-lookup', { ...a, code });
// `expected` = angezeigter Stand; ok:false heißt, ein anderer Scanner war schneller.
export const scanCheckin = (a: ScanAccess, code: string, arrived: number, expected: number) =>
  scanPost<{ ok: boolean; ticket: ScanTicket; stats: ScanStats }>('scan-checkin', { ...a, code, arrived, expected });
export const ticketAdminScanner = (eventKey: string, renew = false) => scanPost<{ key: string }>('admin-scanner', { eventKey, renew });

// --- Cloudflare Turnstile (optional) ----------------------------------------
// Lädt das Widget nur, wenn ein Site-Key da ist. Ohne Key: kein Widget, Token
// bleibt leer (der Server akzeptiert das, solange Turnstile nicht aktiviert ist).
interface TurnstileWindow extends Window {
  turnstile?: {
    render: (el: HTMLElement, opts: Record<string, unknown>) => string;
    reset: (id?: string) => void;
    remove: (id?: string) => void;
  };
}
let turnstileScriptLoading: Promise<void> | null = null;
function loadTurnstileScript(): Promise<void> {
  if ((window as TurnstileWindow).turnstile) return Promise.resolve();
  if (turnstileScriptLoading) return turnstileScriptLoading;
  turnstileScriptLoading = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true; s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Turnstile konnte nicht geladen werden.'));
    document.head.appendChild(s);
  });
  return turnstileScriptLoading;
}

// Rendert das Turnstile-Widget in `ref` und liefert den aktuellen Token.
export function useTurnstile(siteKey: string | undefined) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [token, setToken] = useState('');
  const widgetId = useRef<string | null>(null);
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    let cancelled = false;
    const el = ref.current;
    loadTurnstileScript()
      .then(() => {
        const tw = window as TurnstileWindow;
        if (cancelled || !tw.turnstile || !el) return;
        widgetId.current = tw.turnstile.render(el, {
          sitekey: siteKey,
          callback: (t: string) => setToken(t),
          'expired-callback': () => setToken(''),
          'error-callback': () => setToken(''),
          theme: 'dark',
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      const tw = window as TurnstileWindow;
      if (tw.turnstile && widgetId.current) { try { tw.turnstile.remove(widgetId.current); } catch { /* egal */ } }
    };
  }, [siteKey]);
  // Turnstile-Token ist einmalig. Nach dem Verbrauch (Code angefordert) neu holen,
  // damit „Code erneut senden" nicht am schon verbrauchten Token scheitert.
  const reset = () => {
    const tw = window as TurnstileWindow;
    if (tw.turnstile && widgetId.current) { try { tw.turnstile.reset(widgetId.current); setToken(''); } catch { /* egal */ } }
  };
  // Ohne Site-Key ist das Captcha aus → als „bereit" behandeln (leerer Token ok).
  return { ref, token, ready: !siteKey || !!token, reset };
}
