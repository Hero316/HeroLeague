import type { ActionKey, ScoringConfig } from '../types';

// ===========================================================================
// Standard-Score-Einstellungen — 1:1 aus der „Score-Einstellungen"-Tabelle.
// Alle Werte sind bewusst Testwerte und im Admin frei justierbar. Weil nur die
// Roh-Zähler gespeichert werden, wirkt jede Änderung hier sofort rückwirkend auf
// ALLE Noten, Quoten und Kartenwerte – ohne dass etwas neu getrackt werden muss.
// ===========================================================================

export const DEFAULT_SCORING: ScoringConfig = {
  // Jeder Wert ist DIREKT die Änderung der Note: ein Tor = +1,00 auf die Note,
  // ein verlorener Zweikampf = −0,06. Kein versteckter Faktor mehr – was hier
  // steht, ist das, was passiert. (Frühere Punkte × 0,20 = diese Werte.)
  points: {
    goal: 1.0,
    assist: 0.6,
    shot_on: 0.1,
    shot_miss: -0.1,
    pass_ok: 0.02,
    pass_fail: -0.07,
    key_pass: 0.15,
    dribble_won: 0.08,
    dribble_lost: -0.08,
    duel_won: 0.08,
    duel_lost: -0.06,
    interception: 0.15,
    turnover: -0.15,
    own_goal: -1.0,
    penalty_goal: 0.0,
    // Kopfballtor ist ein ganz normales Tor (die Taste zählt automatisch auch
    // `goal` mit) – hier bewusst 0 Zusatz, es geht nur um die Statistik.
    goal_header: 0.0,
    // Glanzparade zählt automatisch auch als normale Parade; dieser kleine
    // Zuschlag obendrauf macht den Unterschied zur Alltagsparade.
    save_top: 0.04,
    save: 0.12,
    gk_goal_against: -0.1,
    penalty_save: 0.4,
    shot_blocked_off: -0.03,
    shot_blocked_def: 0.2,
    gk_position_save: 0.05,
    // Foul: wirkt über die gekoppelte Aktion (verlorener Zweikampf bzw.
    // gewonnenes Dribbling) – hier bewusst 0 Zusatz, sonst doppelt.
    foul: 0.0,
    fouled: 0.0,
  },
  cleanSheetBonus: 0.4,
  // factor bleibt aus Kompatibilität im Typ, ist aber immer 1: Note = Start + Summe.
  rating: { base: 6.0, factor: 1, min: 1.0, max: 10.0, knee: 8.5, tenAt: 12.5 },
  hattrickBonus: 0.8,
  shotBlockFactor: 0.5,
  minimums: { apps: 5, passes: 25, shots: 10, duels: 15, gk: 5 },
  card: {
    basis: 40,
    elite: 94,
    totsStart: 95,
    fullGames: 8,
    caps: { g1_2: 85, g3_4: 89, g5_7: 92, g8plus: 94 },
    spanne: 46,
    mengeMax: 1.5,
    neutral: 60,
    vollAktionen: { pas: 18, sch: 6, dri: 8, def: 10, par: 8, sic: 8, stl: 4 },
    pas: {
      zielPassquote: 0.92,
      zielPaesseSpiel: 12,
      zielKeySpiel: 1.2,
      zielAssistsSpiel: 0.35,
      gewPassindex: 0.6,
      gewKey: 0.25,
      gewAssist: 0.15,
      indexGewQuote: 0.7,
      indexGewMenge: 0.3,
    },
    sch: { zielQuote: 0.55, zielMenge: 4, gewQuote: 0.7, gewMenge: 0.3 },
    dri: { zielQuote: 0.67, zielMenge: 3, gewQuote: 0.7, gewMenge: 0.3 },
    def: { zielQuote: 0.72, zielMenge: 4, gewQuote: 0.7, gewMenge: 0.3 },
    par: { zielQuote: 0.7, zielMenge: 4, gewQuote: 0.7, gewMenge: 0.3 },
    // SIC: Ziel-Quote = Anteil Spiele zu null (0,4 = fast jedes zweite Spiel),
    // Ziel-Menge = ab so vielen Gegentoren pro Spiel gibt es für die Menge 0.
    sic: { zielQuote: 0.4, zielMenge: 1.5, gewQuote: 0.6, gewMenge: 0.4 },
    // STL: Ziel-Quote = Abwehrquote inkl. Standparaden, Ziel-Menge =
    // Standparaden + Interceptions + gehaltene Elfmeter pro Spiel.
    stl: { zielQuote: 0.8, zielMenge: 2, gewQuote: 0.5, gewMenge: 0.5 },
  },
  tiers: { silber: 65, gold: 75, hero: 90, tots: 95 },
};

// Tief zusammenführen: gespeicherte (Teil-)Config über die Defaults legen, damit
// neue Felder immer einen Wert haben (robust gegen alte gespeicherte Stände).
export function mergeScoring(saved: unknown): ScoringConfig {
  const s0 = (saved ?? {}) as Partial<ScoringConfig>;
  const d = DEFAULT_SCORING;
  // Alte Stände hatten „Punkte × Faktor (0,20) = Note". Beim Laden einmal in
  // Notenpunkte umrechnen (Punkte × Faktor), Faktor auf 1 – dann stimmt alles
  // Gespeicherte weiter, nur eben ohne versteckte Multiplikation. Ein Stand ohne
  // Faktor-Feld, aber mit Punkten, stammt aus der Zeit mit Standard-Faktor 0,20.
  const s = legacyToNotePoints(s0);
  return {
    points: { ...d.points, ...(s.points ?? {}) },
    cleanSheetBonus: num(s.cleanSheetBonus, d.cleanSheetBonus),
    hattrickBonus: num(s.hattrickBonus, d.hattrickBonus ?? 0.8),
    rating: { ...d.rating, ...(s.rating ?? {}), factor: 1 },
    shotBlockFactor: num(s.shotBlockFactor, d.shotBlockFactor),
    minimums: { ...d.minimums, ...(s.minimums ?? {}) },
    card: {
      ...d.card,
      ...(s.card ?? {}),
      caps: { ...d.card.caps, ...(s.card?.caps ?? {}) },
      spanne: num(s.card?.spanne, d.card.spanne),
      mengeMax: num(s.card?.mengeMax, d.card.mengeMax),
      neutral: num(s.card?.neutral, d.card.neutral),
      vollAktionen: { ...d.card.vollAktionen, ...(s.card?.vollAktionen ?? {}) },
      pas: { ...d.card.pas, ...(s.card?.pas ?? {}) },
      sch: { ...d.card.sch, ...(s.card?.sch ?? {}) },
      dri: { ...d.card.dri, ...(s.card?.dri ?? {}) },
      def: { ...d.card.def, ...(s.card?.def ?? {}) },
      par: { ...d.card.par, ...(s.card?.par ?? {}) },
      // SIC/STL haben eine neue Bedeutung bekommen (Zu-null-Quote bzw. Abwehr-
      // quote inkl. Standparaden). Wer die ALTEN Standardwerte gespeichert hat,
      // hat sie nie angefasst – dann gelten die neuen Standards. Eigene Werte
      // bleiben unangetastet.
      sic: { ...d.card.sic, ...(isLegacyKeeperTarget(s.card?.sic, LEGACY_SIC) ? {} : s.card?.sic ?? {}) },
      stl: { ...d.card.stl, ...(isLegacyKeeperTarget(s.card?.stl, LEGACY_STL) ? {} : s.card?.stl ?? {}) },
    },
    tiers: {
      silber: num(s.tiers?.silber, d.tiers.silber),
      gold: num(s.tiers?.gold, d.tiers.gold),
      hero: num(s.tiers?.hero, d.tiers.hero),
      tots: num(s.tiers?.tots, d.tiers.tots),
    },
  };
}

function legacyToNotePoints(s: Partial<ScoringConfig>): Partial<ScoringConfig> {
  const f = typeof s.rating?.factor === 'number' && Number.isFinite(s.rating.factor) ? s.rating.factor : s.points ? 0.2 : 1;
  if (f === 1) return s;
  const r2 = (v: number) => Math.round(v * f * 1000) / 1000;
  const points: Partial<Record<ActionKey, number>> = {};
  for (const [k, v] of Object.entries(s.points ?? {})) if (typeof v === 'number' && Number.isFinite(v)) points[k as ActionKey] = r2(v);
  return {
    ...s,
    points: points as Record<ActionKey, number>,
    cleanSheetBonus: typeof s.cleanSheetBonus === 'number' ? r2(s.cleanSheetBonus) : s.cleanSheetBonus,
    rating: { ...(s.rating ?? DEFAULT_SCORING.rating), factor: 1 },
  };
}

// Alte Torwart-Standardwerte (vor der Umstellung von SIC/STL).
const LEGACY_SIC = { zielQuote: 0.5, zielMenge: 1.5, gewQuote: 0.6, gewMenge: 0.4 };
const LEGACY_STL = { zielQuote: 0.6, zielMenge: 1, gewQuote: 0.5, gewMenge: 0.5 };
function isLegacyKeeperTarget(saved: unknown, legacy: { zielQuote: number; zielMenge: number; gewQuote: number; gewMenge: number }): boolean {
  if (!saved || typeof saved !== 'object') return false;
  const t = saved as Record<string, unknown>;
  return (Object.keys(legacy) as (keyof typeof legacy)[]).every((k) => t[k] === legacy[k]);
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

// --- Aktions-Metadaten (für das Erfassungs-Raster und die Einstellungen) -----

export type ActionGroup = 'Pass' | 'Schuss' | 'Dribbling' | 'Defensive' | 'Sonstiges' | 'Torwart';
export type ActionTone = 'positive' | 'negative' | 'special' | 'neutral' | 'goal';

export interface ActionMeta {
  key: ActionKey;
  label: string; // volle Bezeichnung
  short: string; // Kürzel
  icon: string; // Symbol auf der Taste
  group: ActionGroup;
  tone: ActionTone; // Farbwelt der Taste
  sign: 1 | 0 | -1; // positiv / neutral / negativ
  keeperOnly?: boolean; // nur für Torwart relevant
  hint?: string; // Hinweis im Tooltip – vor allem bei gekoppelten Tasten
}

// Reihenfolge & Gruppen wie im HERO Match Tracker.
export const ACTION_META: ActionMeta[] = [
  { key: 'pass_ok', label: 'Pass erfolgreich', short: 'Pass ✓', icon: '✓', group: 'Pass', tone: 'positive', sign: 1 },
  { key: 'pass_fail', label: 'Fehlpass', short: 'Fehlpass', icon: '✕', group: 'Pass', tone: 'negative', sign: -1 },
  { key: 'key_pass', label: 'Schlüsselpass', short: 'Schl.', icon: '🔑', group: 'Pass', tone: 'special', sign: 1, hint: 'zählt automatisch auch als angekommener Pass' },
  { key: 'assist', label: 'Assist', short: 'Vorlage', icon: '🅰', group: 'Pass', tone: 'special', sign: 1, hint: 'zählt automatisch auch als angekommener Pass' },
  { key: 'shot_on', label: 'Torschuss', short: 'TS', icon: '🎯', group: 'Schuss', tone: 'positive', sign: 1 },
  { key: 'shot_miss', label: 'Fehlschuss', short: 'Fehl.', icon: '↗', group: 'Schuss', tone: 'negative', sign: -1 },
  { key: 'shot_blocked_off', label: 'Schuss geblockt', short: 'Block', icon: '🧱', group: 'Schuss', tone: 'neutral', sign: -1 },
  { key: 'goal', label: 'Tor', short: 'Tor', icon: '⚽', group: 'Schuss', tone: 'goal', sign: 1 },
  { key: 'goal_header', label: 'Kopfballtor', short: 'Kopfball', icon: '🧠', group: 'Schuss', tone: 'goal', sign: 1, hint: 'zählt automatisch auch als Tor – NICHT zusätzlich „Tor“ drücken. Gleiche Punkte, nur extra in der Statistik.' },
  { key: 'dribble_won', label: 'Dribbling +', short: 'Drib ✓', icon: '✦', group: 'Dribbling', tone: 'positive', sign: 1 },
  { key: 'dribble_lost', label: 'Dribbling −', short: 'Drib ✕', icon: '✕', group: 'Dribbling', tone: 'negative', sign: -1 },
  { key: 'duel_won', label: 'Zweikampf +', short: 'ZK ✓', icon: '🛡', group: 'Defensive', tone: 'positive', sign: 1 },
  { key: 'duel_lost', label: 'Zweikampf −', short: 'ZK ✕', icon: '⚔', group: 'Defensive', tone: 'negative', sign: -1 },
  { key: 'interception', label: 'Interception', short: 'Abg.', icon: '✂', group: 'Defensive', tone: 'positive', sign: 1 },
  { key: 'shot_blocked_def', label: 'Schuss geblockt', short: 'Block D', icon: '▣', group: 'Defensive', tone: 'positive', sign: 1 },
  { key: 'turnover', label: 'Ballverlust', short: 'Ballv.', icon: '⚠', group: 'Sonstiges', tone: 'negative', sign: -1 },
  { key: 'own_goal', label: 'Eigentor', short: 'ET', icon: '🙈', group: 'Sonstiges', tone: 'negative', sign: -1 },
  { key: 'penalty_goal', label: 'Strafstoßtor', short: 'Elfm.', icon: 'P', group: 'Sonstiges', tone: 'special', sign: 0 },
  { key: 'foul', label: 'Foul begangen', short: 'Foul', icon: '🟨', group: 'Sonstiges', tone: 'negative', sign: -1, hint: 'zählt automatisch auch als verlorener Zweikampf – beim Gefoulten „Gefoult“ drücken.' },
  { key: 'fouled', label: 'Gefoult worden', short: 'Gefoult', icon: '🤕', group: 'Sonstiges', tone: 'positive', sign: 1, hint: 'zählt automatisch auch als gewonnenes Dribbling – beim Foulenden „Foul“ drücken.' },
  { key: 'save', label: 'Parade', short: 'Parade', icon: '🧤', group: 'Torwart', tone: 'positive', sign: 1, keeperOnly: true },
  { key: 'save_top', label: 'Glanzparade', short: 'Glanz', icon: '🔥', group: 'Torwart', tone: 'special', sign: 1, keeperOnly: true, hint: 'zählt automatisch auch als Parade – NICHT zusätzlich „Parade“ drücken. Gibt einen kleinen Zuschlag obendrauf.' },
  { key: 'gk_goal_against', label: 'Gegentor', short: 'Gegent.', icon: '🥅', group: 'Torwart', tone: 'negative', sign: -1, keeperOnly: true },
  { key: 'gk_position_save', label: 'Standparade', short: 'Standp.', icon: '🧍', group: 'Torwart', tone: 'positive', sign: 1, keeperOnly: true },
  { key: 'penalty_save', label: 'Gehaltener Elfm.', short: 'Elfm. ✓', icon: '✋', group: 'Torwart', tone: 'special', sign: 1, keeperOnly: true },
];

// Alle Aktions-Schlüssel in der Metadaten-Reihenfolge.
export const ACTION_KEYS: ActionKey[] = ACTION_META.map((a) => a.key);

// Sichtbare Gruppen je Rolle (wie im HERO Match Tracker).
export const FIELD_GROUPS: ActionGroup[] = ['Pass', 'Schuss', 'Dribbling', 'Defensive', 'Sonstiges'];
// Torwart: zuerst die Torwart-Tasten, danach ALLE Feldspieler-Tasten – unsere
// Keeper spielen mit (Pässe, Vorlagen, Dribblings, Tore, Elfmeter schießen …).
export const KEEPER_GROUPS: ActionGroup[] = ['Torwart', ...FIELD_GROUPS];

// Gekoppelte Aktionen: Wird die linke Aktion getrackt, zählt automatisch auch die
// rechte mit (Assist/Schlüsselpass sind angekommene Pässe). Das Tor ⇒ Torschuss
// wird NICHT hier gekoppelt, sondern steckt bereits in der Auswertung
// (gesamtschuesse zählt Tore als Schüsse) – so ändern sich keine Alt-Daten.
export const COUPLED_ACTIONS: Partial<Record<ActionKey, ActionKey>> = {
  assist: 'pass_ok',
  key_pass: 'pass_ok',
  // Ein Kopfballtor IST ein Tor: die Taste zählt beides, damit Torschützenliste,
  // Chancenverwertung und Karte unverändert weiterrechnen.
  goal_header: 'goal',
  // Eine Glanzparade IST eine Parade: sie zählt in die Paradenquote, in den
  // Goldenen Handschuh und in die Karte – plus den kleinen Zuschlag.
  save_top: 'save',
  // „X wird von Y gefoult": Y hat den Zweikampf verloren (nur mit Foul zu
  // stoppen), X hat das Dribbling gewonnen. Das Foul selbst zählt zusätzlich
  // als eigene Statistik.
  foul: 'duel_lost',
  fouled: 'dribble_won',
};

// Anzahl getrackter Aktionen eines Spielers (wie aktiv war er / wie viel lief
// über ihn). Jede Eingabe zählt EINMAL: Gekoppelte Aktionen (Vorlage ⇒ auch
// Pass, Kopfballtor ⇒ auch Tor, Foul ⇒ auch Zweikampf − …) werden nicht doppelt
// gezählt. Gegentore sind keine Aktion des Torwarts und zählen nicht.
export function actionCount(c: Partial<Record<ActionKey, number>>): number {
  let n = 0;
  for (const [k, v] of Object.entries(c)) if (k !== 'gk_goal_against' && typeof v === 'number' && v > 0) n += v;
  for (const [src, target] of Object.entries(COUPLED_ACTIONS) as [ActionKey, ActionKey][]) {
    n -= Math.min(c[src] ?? 0, c[target] ?? 0);
  }
  return Math.max(0, n);
}
