// Client-Helfer für die VERBINDLICHE Season-2-Buchung (Landingpage /season2).
// Läuft über den bestehenden Endpunkt /api/signup?action=booking-…
import { apiFetch } from './apiFetch';

export type PackageId = 'one' | 'two';
export type BookingStatus = 'pending' | 'paid' | 'cancelled';

export interface BookingPublicConfig {
  visible: boolean; // false = noch nicht veröffentlicht (nur seasonLabel/startInfo kommen mit)
  maxTeams?: number; // Startplätze gesamt
  slotsLeft?: number; // noch freie Startplätze (Buchungen + reservierte Plätze abgezogen)
  slotsTaken?: number; // vergebene Startplätze (verbindliche Buchungen + reservierte Plätze)
  soldOut?: boolean; // alle Plätze vergeben
  maxTeamsNext?: number; // Plätze der Folge-Season (Doppelpaket)
  slotsLeftNext?: number;
  twoSoldOut?: boolean; // Doppelpaket nicht mehr buchbar (Folge-Season voll)
  signupOpen?: boolean; // unverbindliche Vorregistrierung (/anmeldung) noch offen
  published: boolean;
  preview: boolean; // sichtbar, aber (noch) nicht öffentlich – Vorab-Link oder Admin
  preregOnly: boolean; // nur Vorregistrierte dürfen buchen
  open: boolean;
  canBook: boolean; // freigeschaltet – oder Testmodus für eingeloggte Admins
  testMode: boolean;
  seasonLabel: string;
  startInfo: string;
  seasonDates?: string; // Zeitraum, z. B. „April – Juli 2027"
  nextSeasonDates?: string; // Zeitraum der Folge-Season
  openAt: string;
  earlyBirdUntil: string; // ISO, '' = Stichtag noch nicht festgelegt
  earlyBirdActive: boolean;
  deadlineBasis: 'booking' | 'payment';
  prices: { one: number; two: number; twoEarly: number }; // Cent (vor Partner-Förderung)
  partner?: PartnerInfo | null; // Förderung je Team und Season; preview = nur Admins sehen sie
  minSquad: number;
  maxSquad: number;
  termsVersion: string;
  terms: string;
  rules: string;
  bindingNotice: string;
  paymentDays?: number; // Zahlungsziel der Rechnung (Tage)
  termsCheckbox: string;
  jerseyCheckbox: string;
  turnstileSiteKey: string;
}

// Ein Partner (z. B. die Gestalterbank) übernimmt einen Teil der Teamgebühr.
export interface PartnerInfo {
  name: string;
  cents: number; // je Team und Season
  preview: boolean; // noch nicht öffentlich – nur Admins sehen die Förderung
}
// Abzug für ein Paket (Doppelpaket = zwei Seasons).
export const partnerCut = (cfg: Pick<BookingPublicConfig, 'partner'>, pkg: PackageId) =>
  cfg.partner && cfg.partner.cents > 0 ? (pkg === 'one' ? cfg.partner.cents : cfg.partner.cents * 2) : 0;

export interface BookingSummary {
  ref: string;
  status: BookingStatus;
  teamName: string;
  package: PackageId;
  priceCents: number;
  earlyBird: boolean;
  createdAt: string;
  paidAt: string | null;
  payLink: string; // PayPal
  revolutLink?: string; // Karte / Überweisung
  packageLabel: string;
  reference?: string; // Nachricht für die Zahlung: Buchungsnr. · Team · Paket
}

export interface Prereg {
  entry: 'team' | 'player';
  teamName: string;
  contactName: string;
  phone: string;
  squadSize?: number | null;
  since?: string;
  captain?: boolean; // Captain aus Season 1
  // Aktuelles Liga-Team (Manager-E-Mail aus der Kader-Meldung):
  current?: boolean;
  teamId?: string;
  roster?: RosterRow[];
  logoUrl?: string;
}

export interface RosterRow {
  firstName: string;
  lastName: string;
  number: number | null;
  captain: boolean;
  keeper: boolean;
}

export interface BookingPayload {
  token: string;
  teamName: string;
  contactName: string;
  phone: string;
  package: PackageId;
  roster: RosterRow[];
  logo?: string; // Data-URL (Bild oder PDF)
  keepLogo?: boolean; // Logo des aktuellen Teams übernehmen
  note?: string;
  acceptJersey: boolean;
  acceptRules: boolean;
  acceptTerms: boolean;
  billing: Billing;
  confirmPayable: boolean; // zweite Bestätigung im Pop-up (zahlungspflichtig buchen)
}

export interface Billing {
  name: string;
  street: string;
  zip: string;
  city: string;
}

export interface BookingAdminRow {
  id: string;
  ref: string;
  email: string;
  status: BookingStatus;
  teamName: string;
  contactName: string;
  phone: string;
  package: PackageId;
  priceCents: number;
  earlyBird: boolean;
  roster: RosterRow[];
  logoUrl: string;
  consents: {
    acceptedAt?: string;
    termsVersion?: string;
    termsText?: string;
    termsCheckbox?: string;
    jerseyCheckbox?: string;
    bindingNotice?: string;
    ip?: string;
    userAgent?: string;
    testMode?: boolean;
  };
  note: string;
  createdAt: string;
  paidAt: string | null;
  teamId: string;
  transferredAt: string | null;
  sourceTeamId: string; // aktuelles Liga-Team (per Manager-E-Mail erkannt)
  billing?: Partial<Billing>;
  invoiceNo?: string;
  invoiceAt?: string | null;
  invoiceSentAt?: string | null;
}

export interface BookingInvitee {
  email: string;
  name: string;
  teamName: string;
  source: 'team' | 'player' | 'captain' | 'manager';
  createdAt: string | null;
  invitedAt: string | null;
  booking: BookingStatus | null;
}

export interface InvoiceSettings {
  issuer: string; // Absender: Name + Anschrift (mehrzeilig)
  contact: string;
  taxId: string;
  vatRate: number; // 0 = § 19 UStG
  taxNote: string;
  bank: string;
  prefix: string;
  nextNo: number;
  copyTo: string; // Kopie jeder verschickten Rechnung an diese Adresse ('' = keine)
}

export interface BookingAdminConfig {
  invoicesIssued?: boolean; // gibt es schon echte Rechnungen? → laufende Nummer gesperrt
  payLink: string; // PayPal-Taste (PayPal.me)
  revolutLink: string; // Taste „Karte / Überweisung" (Revolut-Link)
  invoice: InvoiceSettings;
  published: boolean;
  open: boolean;
  preregOnly: boolean;
  accessKey: string;
  seasonLabel: string;
  startInfo: string;
  seasonDates: string;
  nextSeasonDates: string;
  openAt: string;
  earlyBirdDays: number;
  earlyBirdEnd: string; // festes Ende ('' = Öffnung + earlyBirdDays)
  deadlineBasis: 'booking' | 'payment';
  priceOne: number;
  priceTwo: number;
  priceTwoEarly: number;
  partner?: { name: string; cents: number; live: boolean }; // Partner-Förderung je Team und Season
  paymentDays: number;
  minSquad: number;
  maxSquad: number;
  maxTeams: number;
  maxTeamsNext: number;
  reservedSlots?: number; // fest zugesagte Plätze ohne Online-Buchung (zählen in dieser Season als belegt)
  termsVersion: string;
  terms: string;
  rules: string;
}

// Vorab-Zugang (/season2?zugang=…) – wird bei jedem Aufruf mitgeschickt.
let accessKey = '';
export function setAccessKey(k: string) {
  accessKey = k;
}
const url = (action: string) => `/api/signup?action=${action}${accessKey ? `&key=${encodeURIComponent(accessKey)}` : ''}`;
const post = <T,>(action: string, body: unknown) => apiFetch<T>(url(action), { method: 'POST', body: JSON.stringify(body) });

// season2.html startet diese Abfrage schon im <head> (parallel zum Skript). Das
// Ergebnis hier einmal übernehmen; mit Vorab-Zugang oder bei Fehlern normal laden.
export const fetchBookingConfig = async (): Promise<BookingPublicConfig> => {
  const w = window as unknown as { __s2cfg?: Promise<BookingPublicConfig | null> };
  const early = accessKey ? undefined : w.__s2cfg;
  delete w.__s2cfg;
  return (early && (await early)) || apiFetch<BookingPublicConfig>(url('booking-config'));
};
export const requestBookingCode = (body: { email: string; website?: string; turnstileToken?: string }) =>
  post<{ ok: boolean; devCode?: string }>('booking-request-code', body);
export const verifyBookingCode = (email: string, code: string) =>
  post<{ ok: boolean; token: string; email: string; prereg: Prereg | null; booking: BookingSummary | null; soldOut?: boolean }>('booking-verify', { email, code });
export const submitBooking = (body: BookingPayload) =>
  post<{ ok: boolean; booking: BookingSummary | null; reference: string }>('booking-submit', body);

export const bookingAdminList = () => apiFetch<BookingAdminRow[]>('/api/signup?action=admin-bookings');
export const bookingAdminStatus = (id: string, status: BookingStatus, notify = true) =>
  post<{ ok: boolean }>('admin-booking-status', { id, status, notify });
export const bookingAdminConfig = () => apiFetch<BookingAdminConfig>('/api/signup?action=admin-booking-config');
export const bookingAdminSaveConfig = (cfg: BookingAdminConfig & { newKey?: boolean }) => post<BookingAdminConfig>('admin-booking-config', cfg);
export const bookingAdminDelete = (id: string) => post<{ ok: boolean }>('admin-booking-delete', { id });
export const bookingAdminInvoice = (id: string, send = false) =>
  post<{ invoiceNo: string; invoiceAt: string; invoiceSentAt: string | null }>('admin-booking-invoice', { id, send });
export const bookingAdminInvoiceCancel = (id: string, cancelBooking = false) =>
  post<{ ok: boolean; stornoNo: string; mailed: boolean }>('admin-booking-invoice-cancel', { id, cancelBooking });
export const bookingAdminInvoiceTest = (email: string, pkg: 'one' | 'two') => post<{ ok: boolean }>('admin-booking-invoice-test', { email, package: pkg });
export const bookingAdminBilling = (id: string, billing: Billing) => post<{ ok: boolean; billing: Billing }>('admin-booking-billing', { id, billing });

// Rechnungsarchiv (fertige PDFs, nie verändert).
export interface ArchivedInvoice {
  no: string;
  kind: 'invoice' | 'storno';
  bookingId: string;
  ref: string;
  teamName: string;
  grossCents: number;
  issuedAt: string;
  cancelsNo: string; // Storno: aufgehobene Rechnung
  cancelledBy: string; // Rechnung: Nummer der Stornorechnung
  sentAt: string | null;
}
export const bookingAdminInvoices = () => apiFetch<ArchivedInvoice[]>(url('admin-booking-invoices'));
export const invoicePdfUrl = (no: string, download = false) => `${url('admin-booking-invoice-pdf')}&no=${encodeURIComponent(no)}${download ? '&dl=1' : ''}`;
export const bookingAdminTransfer = (id: string, teamId: string) => post<{ ok: boolean }>('admin-booking-transfer', { id, teamId });
export const bookingAdminInvitees = () => apiFetch<BookingInvitee[]>('/api/signup?action=admin-booking-invites');
export const bookingAdminInvite = (emails: string[]) => post<{ ok: boolean; sent: string[]; failed: string[] }>('admin-booking-invite', { emails });

// --- Anzeige-Helfer ---------------------------------------------------------
export const euro = (cents: number) =>
  `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}\u00a0€`;

// „Mo., 26. Oktober 2026, 23:59 Uhr" (deutsche Zeit).
export function formatDeadline(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const date = d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' });
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
  return `${date}, ${time} Uhr`;
}

// Bild verkleinern (max. 1200 px, Transparenz bleibt) bzw. PDF unverändert → Data-URL.
export async function logoToDataUrl(file: File): Promise<string> {
  const readAsDataUrl = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
      r.readAsDataURL(blob);
    });
  if (file.type === 'application/pdf') {
    if (file.size > 3 * 1024 * 1024) throw new Error('Das PDF ist zu groß (max. 3 MB).');
    return readAsDataUrl(file);
  }
  if (!/^image\/(png|jpe?g|webp|gif|svg\+xml|heic|heif)$/i.test(file.type)) throw new Error('Bitte ein Bild (PNG, JPG, WebP) oder ein PDF wählen.');
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    let out = c.toDataURL('image/webp', 0.92);
    if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/png');
    return out;
  } catch {
    if (file.size > 3 * 1024 * 1024 || !/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      throw new Error('Das Bild konnte nicht verarbeitet werden. Bitte als PNG oder JPG (max. 3 MB).');
    }
    return readAsDataUrl(file);
  }
}
