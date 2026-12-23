import type { VercelRequest, VercelResponse } from '@vercel/node';
import { SignJWT, jwtVerify } from 'jose';
import { timingSafeEqual } from 'node:crypto';
import type { UserRole, AdminPermission, UserStatus } from '../../src/types';
import { sql } from './db.js';
import { AREA_IDS, effectivePermissions, normalizePermissions, cleanPermissions, storePermissions } from './perms.js';

const COOKIE_NAME = 'hl_session';
const SESSION_DAYS = 30;

// Die in der Session gespeicherte Identität
export interface SessionPayload {
  userId: string; // 'bootstrap' beim Master-Passwort-Login
  email: string;
  name: string;
  role: UserRole;
  permissions: AdminPermission[]; // zusätzliche, frei kombinierbare Rechte
  avatarUrl: string;
  status: UserStatus;
  agent?: boolean; // true = Claude-Zugang (Agent-Token), kein Mensch
}

const KNOWN_STATUS: UserStatus[] = ['online', 'away', 'busy', 'vacation', 'out'];
export function normalizeStatus(value: unknown): UserStatus {
  return KNOWN_STATUS.includes(value as UserStatus) ? (value as UserStatus) : 'online';
}

// --- Backoffice-Bereiche (individuelle Rechte) → perms.ts --------------------
export { AREA_IDS, effectivePermissions, normalizePermissions, cleanPermissions, storePermissions };

export function hasPermission(session: SessionPayload | null, ...perms: AdminPermission[]): boolean {
  if (!session) return false;
  const eff = effectivePermissions(session.role, session.permissions);
  return perms.some((p) => eff.includes(p));
}

// Rolle normalisieren. Nur ausdrücklich bekannte Rollen zählen; alles andere
// (fehlende/unbekannte Rolle) ergibt null → KEIN Zugang. Früher fiel Unbekanntes
// auf 'superadmin' zurück – damit wurde jedes fremde Token mit demselben
// Geheimnis (z. B. Manager-Token ohne role) zum Super-Admin.
function normalizeRole(raw: unknown): UserRole | null {
  if (raw === 'superadmin' || raw === 'admin') return 'superadmin'; // 'admin' = Alt-Sessions
  if (raw === 'match_admin') return 'match_admin';
  if (raw === 'referee') return 'referee';
  // Alt-Rolle „ticket_manager" gibt es nicht mehr → wie Team-Mitglied behandeln.
  if (raw === 'team_member' || raw === 'ticket_manager') return 'team_member';
  return null;
}

// Rolle/Rechte/aktiv FRISCH aus der DB (kurzer Cache je Instanz), damit eine
// Änderung in der Benutzerverwaltung sofort greift – ohne neu einloggen.
// Gelöschte oder deaktivierte Zugänge verlieren damit auch sofort den Zugriff.
const USER_TTL_MS = 20_000;
type FreshUser = { role: UserRole; permissions: AdminPermission[]; active: boolean } | null;
const userCache = new Map<string, { at: number; user: FreshUser }>();

async function freshUser(userId: string): Promise<FreshUser | undefined> {
  const hit = userCache.get(userId);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit.user;
  try {
    const rows = await sql`SELECT to_jsonb(u) AS j FROM users u WHERE id = ${userId} LIMIT 1`;
    const j = rows[0]?.j as Record<string, unknown> | undefined;
    const role = j ? normalizeRole(j.role) : null;
    const user: FreshUser = j && role
      ? { role, permissions: normalizePermissions(j.permissions), active: j.is_active !== false }
      : null;
    userCache.set(userId, { at: Date.now(), user });
    return user;
  } catch {
    return undefined; // DB nicht erreichbar → Token-Werte behalten
  }
}

// Nach einer Änderung in der Benutzerverwaltung: Cache dieser Instanz leeren.
export function forgetUser(userId: string): void {
  userCache.delete(userId);
}

function getSecret(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET ist nicht gesetzt');
  return new TextEncoder().encode(secret);
}

// Secure-Flag nur auf Vercel (Preview/Produktion) – Safari verwirft
// Secure-Cookies über http://localhost
function isSecureContext(): boolean {
  return !!process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'development';
}

// --- Team-Manager (Captains) -------------------------------------------------
// Eigener, schmaler Token für die Kader-Seite (/kader): kein Admin-Login, nur
// „diese E-Mail darf den Abend-Kader DIESES Teams melden". Gleiches Geheimnis,
// aber eigene Audience → als Admin-Session ungültig.
export async function createManagerToken(email: string, teamId: string): Promise<string> {
  return new SignJWT({ email, teamId })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience('hl-manager')
    .setIssuedAt()
    .setExpirationTime('120d')
    .sign(getSecret());
}
export async function verifyManagerToken(token: unknown): Promise<{ email: string; teamId: string } | null> {
  if (typeof token !== 'string' || !token) return null;
  try {
    const { payload } = await jwtVerify(token, getSecret(), { audience: 'hl-manager' });
    const email = typeof payload.email === 'string' ? payload.email : '';
    const teamId = typeof payload.teamId === 'string' ? payload.teamId : '';
    return email && teamId ? { email, teamId } : null;
  } catch {
    return null;
  }
}

export async function createSessionToken(user: SessionPayload): Promise<string> {
  return new SignJWT({
    userId: user.userId,
    email: user.email,
    name: user.name,
    role: user.role,
    permissions: storePermissions(normalizePermissions(user.permissions)), // mit Versions-Marker
    avatarUrl: typeof user.avatarUrl === 'string' ? user.avatarUrl : '',
    status: normalizeStatus(user.status),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(getSecret());
}

export function sessionCookie(token: string): string {
  const parts = [
    `${COOKIE_NAME}=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${SESSION_DAYS * 24 * 60 * 60}`,
  ];
  if (isSecureContext()) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie(): string {
  const parts = [`${COOKIE_NAME}=`, 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0'];
  if (isSecureContext()) parts.push('Secure');
  return parts.join('; ');
}

function readCookie(req: VercelRequest, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

// „Stichtag" für Zwangs-Abmeldung: Alle Tokens, die VOR diesem Zeitpunkt ausgestellt
// wurden (payload.iat < sessionsValidFrom), gelten als ungültig. Der Wert steht im
// settings-Key 'auth' und wird über die Aktion 'logout-all' auf jetzt gesetzt.
// Kurzer In-Instance-Cache, damit nicht jeder Request Postgres trifft; eine erzwungene
// Abmeldung greift dadurch instanzweit innerhalb von ≤ EPOCH_TTL_MS.
const EPOCH_TTL_MS = 30_000;
let epochCache = { value: 0, fetchedAt: 0 };

async function getSessionsValidFrom(): Promise<number> {
  const now = Date.now();
  if (now - epochCache.fetchedAt < EPOCH_TTL_MS) return epochCache.value;
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'auth'`;
    const raw = (rows[0]?.value as { sessionsValidFrom?: number } | undefined)?.sessionsValidFrom;
    const value = Number.isFinite(Number(raw)) ? Number(raw) : 0;
    epochCache = { value, fetchedAt: now };
  } catch {
    // DB-Fehler: niemanden aussperren – letzten bekannten Wert behalten, aber die Zeit
    // aktualisieren, damit wir nicht bei jedem Request erneut scheitern.
    epochCache = { value: epochCache.value, fetchedAt: now };
  }
  return epochCache.value;
}

// Von der 'logout-all'-Aktion aufgerufen, damit die ausführende Instanz den neuen
// Stichtag sofort kennt (ohne auf den Cache-Ablauf zu warten).
export function primeSessionsValidFrom(validFrom: number): void {
  epochCache = { value: validFrom, fetchedAt: Date.now() };
}

// Aktive Sitzung auslesen (oder null). Alt-Sessions mit role 'admin' gelten als Super-Admin.
// --- Claude-Zugang (Agent-Token) ---------------------------------------------
// Ein Super-Admin erzeugt im Backoffice (Benutzerverwaltung) einen Schlüssel für
// Claude. Claude schickt ihn als „Authorization: Bearer …" und handelt dann mit den
// Rechten dieses Super-Admins (frisch aus der DB). Jeder Super-Admin hat höchstens
// EINEN eigenen Schlüssel, die Schlüssel mehrerer Super-Admins gelten gleichzeitig.
// settings-Key 'agent' = Liste mit einem Eintrag je Person (früher: ein einzelner
// Eintrag, der beim Lesen und Schreiben übernommen wird). Neu erzeugen ersetzt nur den
// eigenen; „Alle anderen abmelden" sperrt weiterhin alle.
const AGENT_AUD = 'hl-agent';
const AGENT_DAYS = 365;
const AGENT_TTL_MS = 30_000;

export interface AgentState {
  jti: string;
  userId: string;
  name: string;
  createdAt: string;
}

let agentCache: { value: AgentState[]; fetchedAt: number } = { value: [], fetchedAt: 0 };

function parseAgentStates(raw: unknown): AgentState[] {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []; // alter Einzel-Eintrag → Liste
  return list
    .filter((v): v is Partial<AgentState> => !!v && typeof v === 'object')
    .filter((v) => typeof v.jti === 'string' && !!v.jti && typeof v.userId === 'string' && !!v.userId)
    .map((v) => ({ jti: v.jti!, userId: v.userId!, name: String(v.name ?? ''), createdAt: String(v.createdAt ?? '') }));
}

export async function getAgentStates(fresh = false): Promise<AgentState[]> {
  const now = Date.now();
  if (!fresh && now - agentCache.fetchedAt < AGENT_TTL_MS) return agentCache.value;
  try {
    const rows = await sql`SELECT value FROM settings WHERE key = 'agent'`;
    agentCache = { value: parseAgentStates(rows[0]?.value), fetchedAt: now };
  } catch {
    agentCache = { value: agentCache.value, fetchedAt: now };
  }
  return agentCache.value;
}

// Beide Schreibwege laufen in EINER SQL-Anweisung: Erzeugen zwei Super-Admins
// gleichzeitig einen Schlüssel, geht keiner der beiden verloren.
export async function saveAgentState(state: AgentState): Promise<void> {
  const rows = await sql`
    INSERT INTO settings AS s (key, value) VALUES ('agent', ${JSON.stringify([state])}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = COALESCE((
      SELECT jsonb_agg(e) FROM jsonb_array_elements(
        CASE jsonb_typeof(s.value) WHEN 'array' THEN s.value ELSE jsonb_build_array(s.value) END
      ) e WHERE e->>'userId' IS DISTINCT FROM ${state.userId}
    ), '[]'::jsonb) || EXCLUDED.value
    RETURNING value
  `;
  agentCache = { value: parseAgentStates(rows[0]?.value), fetchedAt: Date.now() };
}

export async function removeAgentState(userId: string): Promise<void> {
  const rows = await sql`
    UPDATE settings AS s SET value = COALESCE((
      SELECT jsonb_agg(e) FROM jsonb_array_elements(
        CASE jsonb_typeof(s.value) WHEN 'array' THEN s.value ELSE jsonb_build_array(s.value) END
      ) e WHERE e->>'userId' IS DISTINCT FROM ${userId}
    ), '[]'::jsonb)
    WHERE key = 'agent'
    RETURNING value
  `;
  agentCache = { value: parseAgentStates(rows[0]?.value), fetchedAt: Date.now() };
}

export async function createAgentToken(session: SessionPayload, jti: string): Promise<string> {
  return new SignJWT({ userId: session.userId, email: session.email, name: session.name, role: session.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(AGENT_AUD)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${AGENT_DAYS}d`)
    .sign(getSecret());
}

function readBearer(req: VercelRequest): string | null {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return null;
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

async function getAgentSession(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret(), { audience: AGENT_AUD });
    const state = (await getAgentStates()).find((s) => s.jti === payload.jti);
    if (!state) return null; // entzogen oder ersetzt
    const validFrom = await getSessionsValidFrom();
    const iat = typeof payload.iat === 'number' ? payload.iat : 0;
    if (validFrom > 0 && iat < validFrom) return null; // „Alle anderen abmelden"
    const userId = typeof payload.userId === 'string' ? payload.userId : '';
    if (!userId || userId !== state.userId) return null;
    let role = normalizeRole(payload.role);
    if (!role) return null;
    let permissions: AdminPermission[] = [];
    if (userId !== 'bootstrap') {
      const fresh = await freshUser(userId);
      if (!fresh || !fresh.active) return null; // auch bei DB-Fehler: lieber kein Zugang
      role = fresh.role;
      permissions = fresh.permissions;
    }
    return {
      userId,
      email: typeof payload.email === 'string' ? payload.email : '',
      name: 'Claude',
      role,
      permissions,
      avatarUrl: '',
      status: 'online',
      agent: true,
    };
  } catch {
    return null;
  }
}

export async function getSession(req: VercelRequest): Promise<SessionPayload | null> {
  const token = readCookie(req, COOKIE_NAME);
  if (!token) {
    const bearer = readBearer(req);
    return bearer ? getAgentSession(bearer) : null;
  }
  try {
    const { payload } = await jwtVerify(token, getSecret());
    // Nur echte Login-Sitzungen: Andere Tokens mit demselben Geheimnis (Manager-
    // Token haben aud 'hl-manager', keine Rolle) sind hier NIE gültig.
    if (payload.aud !== undefined) return null;

    // Zwangs-Abmeldung: vor dem Stichtag ausgestellte Tokens verwerfen.
    const validFrom = await getSessionsValidFrom();
    const iat = typeof payload.iat === 'number' ? payload.iat : 0;
    if (validFrom > 0 && iat < validFrom) return null;
    const tokenRole = normalizeRole(payload.role);
    if (!tokenRole) return null;
    let role: UserRole = tokenRole;
    let permissions = normalizePermissions(payload.permissions);
    const userId = typeof payload.userId === 'string' ? payload.userId : 'bootstrap';
    if (userId !== 'bootstrap') {
      const fresh = await freshUser(userId);
      if (fresh === null || (fresh && !fresh.active)) return null; // gelöscht / deaktiviert
      if (fresh) {
        role = fresh.role;
        permissions = fresh.permissions;
      }
    }
    return {
      userId,
      email: typeof payload.email === 'string' ? payload.email : '',
      name: typeof payload.name === 'string' ? payload.name : '',
      role,
      permissions,
      avatarUrl: typeof payload.avatarUrl === 'string' ? payload.avatarUrl : '',
      status: normalizeStatus(payload.status),
    };
  } catch {
    return null;
  }
}

export async function isAuthenticated(req: VercelRequest): Promise<boolean> {
  return (await getSession(req)) !== null;
}

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<unknown> | unknown;

// Wrapper: ohne gültige Session -> 401 (jeder eingeloggte Nutzer, egal welche Rolle)
export function requireAuth(handler: Handler): Handler {
  return async (req, res) => {
    if (!(await getSession(req))) {
      return res.status(401).json({ error: 'Nicht angemeldet' });
    }
    return handler(req, res);
  };
}

// Wrapper: nur bestimmte Rollen dürfen die Aktion ausführen.
export function requireRoles(roles: UserRole[]): (handler: Handler) => Handler {
  return (handler) => async (req, res) => {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
    if (!roles.includes(session.role)) return res.status(403).json({ error: 'Keine Berechtigung für diese Aktion.' });
    return handler(req, res);
  };
}

// Wrapper: nur Super-Admins (Vereine, Saisons, Benutzerverwaltung)
export const requireSuperadmin = requireRoles(['superadmin']);

// Wrapper: nur ein echter, angemeldeter Super-Admin – NICHT der Claude-Zugang.
// Für Zugänge/Rechte vergeben, damit ein Agent-Schlüssel sich keine Hintertür bauen kann.
export function requireHumanSuperadmin(handler: Handler): Handler {
  return async (req, res) => {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
    if (session.role !== 'superadmin' || session.agent) {
      return res.status(403).json({ error: 'Nur ein angemeldeter Super-Admin darf das.' });
    }
    return handler(req, res);
  };
}

// Wrapper: nur wer (mind.) einen der Bereiche freigegeben hat. Super-Admin immer.
export function requirePermission(...perms: AdminPermission[]): (handler: Handler) => Handler {
  return (handler) => async (req, res) => {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
    if (!hasPermission(session, ...perms)) return res.status(403).json({ error: 'Keine Berechtigung für diese Aktion.' });
    return handler(req, res);
  };
}

// --- Claude-Anbindung (Agent-Schlüssel) ---------------------------------------
// Damit Claude auf Zuruf GENAU diese Einstellungen ändern kann, ohne Admin-Login:
// Score-Einstellungen (Punkte je Aktion) und Spieler/Torwart des Spieltages.
// Der Schlüssel steht nur als Vercel-Umgebungsvariable HL_AGENT_KEY (mind. 32
// Zeichen) und wird im Header „X-HL-Agent-Key" geschickt. Ohne gesetzte Variable
// ist die Anbindung komplett aus. Andere Endpunkte kennen den Schlüssel nicht.
const AGENT_HEADER = 'x-hl-agent-key';
export function isAgentRequest(req: VercelRequest): boolean {
  const expected = process.env.HL_AGENT_KEY;
  if (!expected || expected.length < 32) return false;
  const raw = req.headers[AGENT_HEADER];
  const got = Array.isArray(raw) ? raw[0] : raw;
  if (typeof got !== 'string' || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Wie requirePermission – zusätzlich darf die Claude-Anbindung (nur wo ausdrücklich verwendet).
export function requirePermissionOrAgent(...perms: AdminPermission[]): (handler: Handler) => Handler {
  return (handler) => async (req, res) => {
    if (isAgentRequest(req)) {
      console.log(`[agent] ${req.method} ${req.url}`);
      return handler(req, res);
    }
    return requirePermission(...perms)(handler)(req, res);
  };
}

// Wrapper: Spiele + Abend-Aufstellung schreiben. Wer Ergebnisse oder das
// Tracking pflegt – und der Schiedsrichter (sein einziger Schreibzugriff).
export function requireMatchWrite(handler: Handler): Handler {
  return async (req, res) => {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: 'Nicht angemeldet' });
    if (session.role !== 'referee' && !hasPermission(session, 'results', 'tracking')) {
      return res.status(403).json({ error: 'Keine Berechtigung für diese Aktion.' });
    }
    return handler(req, res);
  };
}

// Wrapper: Tickets verwalten (Status setzen, zuweisen, Priorität ändern,
// löschen). Der Super-Admin darf immer, der Ticket-Manager ist die spezialisierte
// Rolle nur dafür. Tickets STELLEN und kommentieren darf jeder eingeloggte Nutzer
// (dafür reicht requireAuth) – nur das Verwalten ist hier eingeschränkt.
export const requireTicketManage = requireRoles(['superadmin']);

// Rückwärtskompatibler Alias für reine Lese-Endpunkte hinter Login (jede Rolle).
export const requireAdmin = requireAuth;

// --- Team-App-Zugang --------------------------------------------------------
// Wer darf in die interne Team-App (Chat, Aufgaben, Kalender, Tickets, Ideen,
// Benachrichtigungen, Push)? Bewusst NICHT der Schiedsrichter (referee): der
// pfeift nur Spiele und darf die internen Team-Daten nicht sehen. Alle anderen
// eingeloggten Rollen (Super-Admin, Spiel-Admin, Team-Mitglied) dürfen.
export const TEAM_APP_ROLES: UserRole[] = ['superadmin', 'match_admin', 'team_member'];
export function mayUseTeamApp(role: UserRole): boolean {
  return TEAM_APP_ROLES.includes(role);
}

// Gate für ALLE Team-App-Endpunkte. Gibt true zurück, wenn die Anfrage bereits
// abgelehnt wurde (401 ohne Login, 403 ohne Team-App-Zugang) – der Aufrufer
// bricht dann ab. So kommen z.B. Schiedsrichter GAR NICHT an die Team-Daten.
export async function denyWithoutTeamApp(req: VercelRequest, res: VercelResponse): Promise<boolean> {
  const session = await getSession(req);
  if (!session) {
    res.status(401).json({ error: 'Nicht angemeldet' });
    return true;
  }
  if (!mayUseTeamApp(session.role)) {
    res.status(403).json({ error: 'Kein Zugriff auf die Team-App.' });
    return true;
  }
  return false;
}
