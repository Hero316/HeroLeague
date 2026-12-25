import type { ActionCounts, Match, MatchPlayerStat, PlayerCard, ScoringConfig, StatRole } from '../types';
import { isKeeperActive, matchNote, normalizeCounts, playerCard, rohscore, rowsForCard, sumCounts, keeperPassSource } from './rating';

// ===========================================================================
// Auszeichnungen aus den getrackten Daten: Man of the Matchday, Top 5, HERO ONE
// (Saison) und Goldener Handschuh. Reine Funktionen. Der „Score" ist die Summe
// der Rohscores über die gewerteten Spiele; zusätzlich die Ø-Note.
// ===========================================================================

export interface RankedPlayer {
  teamId: string;
  playerName: string;
  games: number;
  keeperGames: number; // davon im Tor (bei Wechsel Feld/Tor ≠ games)
  keeperDays: number; // an so vielen Spieltagen/Abenden mindestens einmal im Tor
  role: StatRole;
  score: number; // Summe der Rohscores
  avgNote: number; // Ø Note (6–10)
  total: ActionCounts;
  card: PlayerCard;
  cleanSheets: number;
}

interface Acc {
  teamId: string;
  playerName: string;
  games: number;
  keeperGames: number;
  scoreSum: number;
  noteSum: number;
  counts: ActionCounts[];
  roleRows: { role: StatRole; counts: ActionCounts }[]; // je Spiel mit Rolle (für die Karte)
  keeperDays: Set<string>;
  cleanSheets: number;
}

function aggregate(rows: MatchPlayerStat[], cfg: ScoringConfig, matchFilter?: Set<string>): RankedPlayer[] {
  const map = new Map<string, Acc>();
  for (const r of rows) {
    if (matchFilter && !matchFilter.has(r.matchId)) continue;
    const counts = normalizeCounts(r.counts);
    const role: StatRole = r.role === 'keeper' ? 'keeper' : 'field';
    const k = `${r.teamId}::${r.playerName}`;
    let a = map.get(k);
    if (!a) {
      a = { teamId: r.teamId, playerName: r.playerName, games: 0, keeperGames: 0, scoreSum: 0, noteSum: 0, counts: [], roleRows: [], keeperDays: new Set(), cleanSheets: 0 };
      map.set(k, a);
    }
    a.games += 1;
    if (role === 'keeper') {
      a.keeperGames += 1;
      a.keeperDays.add(r.dayKey);
    }
    a.scoreSum += rohscore(counts, cfg, role);
    a.noteSum += matchNote(counts, cfg, role);
    a.counts.push(counts);
    a.roleRows.push({ role, counts });
    if (role === 'keeper' && counts.gk_goal_against === 0 && isKeeperActive(counts)) a.cleanSheets += 1;
  }
  const out: RankedPlayer[] = [];
  for (const a of map.values()) {
    const role: StatRole = a.keeperGames * 2 >= a.games ? 'keeper' : 'field';
    const total = sumCounts(a.counts);
    // Karte nur aus den Spielen in der Rolle der Karte (Torwart-Karte = Spiele im Tor).
    const own = rowsForCard(a.roleRows, role);
    out.push({
      teamId: a.teamId,
      playerName: a.playerName,
      games: a.games,
      keeperGames: a.keeperGames,
      keeperDays: a.keeperDays.size,
      role,
      score: Math.round(a.scoreSum * 10) / 10,
      // Eine Nachkommastelle, EINMAL gerundet – gleiche Note wie Spieltags-Ranglisten,
      // First/Second Team und Karte (vorher 2 Stellen → doppelt gerundet, 8,549 → 8,6).
      avgNote: Math.round((a.noteSum / Math.max(1, a.games)) * 10) / 10,
      total,
      card: playerCard(sumCounts(own.map((x) => x.counts)), own.length, role, cfg, false, a.cleanSheets, role === 'keeper' ? keeperPassSource(a.roleRows) : undefined),
      cleanSheets: a.cleanSheets,
    });
  }
  return out;
}

// --- Bestenlisten je Kategorie (Pässe, Dribblings, Zweikämpfe, Schüsse …) -----
// Top-Spieler nach einem Hauptwert (Menge), plus optionaler Quote.
export interface StatLeader {
  teamId: string;
  playerName: string;
  value: number; // Hauptwert (z.B. angekommene Pässe)
  quote: number | null; // 0..1 (z.B. Passquote), optional
  games: number;
}

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);

function leaders(
  rows: MatchPlayerStat[],
  cfg: ScoringConfig,
  o: {
    value: (t: ActionCounts) => number; // Menge (z.B. angekommene Pässe / gewonnene Zweikämpfe)
    quote?: (t: ActionCounts) => number | null;
    attempts?: (t: ActionCounts) => number; // Nenner der Quote (für Mindestanzahl + Quote-Sortierung)
    minAttempts?: number; // nur bei Quote-Sortierung: Mindestversuche, damit z.B. 1/1 nicht führt
    sortByQuote?: boolean; // true = nach Quote sortieren, sonst nach Menge
    limit?: number;
  }
): StatLeader[] {
  const min = o.minAttempts ?? 1;
  return aggregate(rows, cfg)
    .map((p) => ({
      teamId: p.teamId,
      playerName: p.playerName,
      value: o.value(p.total),
      quote: o.quote ? o.quote(p.total) : null,
      attempts: o.attempts ? o.attempts(p.total) : o.value(p.total),
      games: p.games,
    }))
    .filter((p) => (o.sortByQuote ? p.attempts >= min && p.quote != null : p.value > 0))
    .sort((a, b) =>
      o.sortByQuote
        ? (b.quote ?? 0) - (a.quote ?? 0) || b.value - a.value || a.playerName.localeCompare(b.playerName)
        : b.value - a.value || (b.quote ?? 0) - (a.quote ?? 0) || a.playerName.localeCompare(b.playerName)
    )
    .slice(0, o.limit ?? 10)
    .map(({ teamId, playerName, value, quote, games }) => ({ teamId, playerName, value, quote, games }));
}

// Mindestversuche, ab denen eine Quote gewertet wird (sonst führt „5 von 5").
export const PASS_MIN = 5;
export const DUEL_MIN = 10;
export const DRIBBLE_MIN = 10;
export const SHOT_MIN = 5;

// Summen je Spieler (für die sortierbaren Statistik-Tabellen).
export function playerTotals(rows: MatchPlayerStat[], cfg: ScoringConfig): RankedPlayer[] {
  return aggregate(rows, cfg);
}

// „Beste Dribbler": erfolgreiche Dribblings × Quote – so zählen Menge UND
// Erfolg (5 von 5 = 5,0 schlägt nicht 20 von 25 = 16,0).
export const dribblerValue = (won: number, lost: number): number | null => {
  const att = won + lost;
  return att >= DRIBBLE_MIN ? Math.round(((won * won) / att) * 10) / 10 : null;
};

// Beste Passquote: nach Quote sortiert (ab genügend Pässen), Menge = angekommene Pässe.
export function passLeaders(rows: MatchPlayerStat[], cfg: ScoringConfig): StatLeader[] {
  return leaders(rows, cfg, {
    value: (t) => t.pass_ok,
    quote: (t) => ratio(t.pass_ok, t.pass_ok + t.pass_fail),
    attempts: (t) => t.pass_ok + t.pass_fail,
    minAttempts: PASS_MIN,
    sortByQuote: true,
  });
}
// Beste Dribbler: nach Dribbler-Wert (erfolgreiche × Quote), ab DRIBBLE_MIN Dribblings.
export function dribbleLeaders(rows: MatchPlayerStat[], cfg: ScoringConfig): StatLeader[] {
  return aggregate(rows, cfg)
    .map((p) => ({ p, v: dribblerValue(p.total.dribble_won, p.total.dribble_lost) }))
    .filter((x): x is { p: RankedPlayer; v: number } => x.v != null)
    .sort((a, b) => b.v - a.v || a.p.playerName.localeCompare(b.p.playerName))
    .slice(0, 10)
    .map(({ p }) => ({
      teamId: p.teamId,
      playerName: p.playerName,
      value: p.total.dribble_won,
      quote: ratio(p.total.dribble_won, p.total.dribble_won + p.total.dribble_lost),
      games: p.games,
    }));
}
// Beste Zweikampfquote: nach Quote sortiert (ab genügend Zweikämpfen).
export function duelLeaders(rows: MatchPlayerStat[], cfg: ScoringConfig): StatLeader[] {
  return leaders(rows, cfg, {
    value: (t) => t.duel_won,
    quote: (t) => ratio(t.duel_won, t.duel_won + t.duel_lost),
    attempts: (t) => t.duel_won + t.duel_lost,
    minAttempts: DUEL_MIN,
    sortByQuote: true,
  });
}
// Meiste Torschüsse: Schüsse aufs Tor (inkl. Tore) nach Menge, mit Genauigkeit.
export function shotLeaders(rows: MatchPlayerStat[], cfg: ScoringConfig): StatLeader[] {
  return leaders(rows, cfg, {
    value: (t) => t.goal + t.shot_on,
    quote: (t) => ratio(t.goal + t.shot_on, t.goal + t.shot_on + t.shot_blocked_off + t.shot_miss),
  });
}
// Balleroberer: Interceptions + gewonnene Zweikämpfe (reine Menge).
export function ballWinnerLeaders(rows: MatchPlayerStat[], cfg: ScoringConfig, limit = 10): StatLeader[] {
  return leaders(rows, cfg, { value: (t) => t.interception + t.duel_won, limit });
}
// Kreativste: Schlüsselpässe (reine Menge).
export function keyPassLeaders(rows: MatchPlayerStat[], cfg: ScoringConfig): StatLeader[] {
  return leaders(rows, cfg, { value: (t) => t.key_pass });
}

// HERO ONE: Saison-Rangliste nach Gesamt-Score.
export function seasonRanking(rows: MatchPlayerStat[], cfg: ScoringConfig): RankedPlayer[] {
  return aggregate(rows, cfg).sort(
    (a, b) => b.score - a.score || b.avgNote - a.avgNote || a.playerName.localeCompare(b.playerName)
  );
}

// --- HERO ONE (Hauptseite) ------------------------------------------------
// Getrackter Score (Summe der Spiel-Scores) + kleiner Sieg-Bonus: Wer in einem
// beendeten Spiel getrackt wurde (= hat gespielt), bekommt bei Sieg +0,5, bei
// Remis +0,2 – das Tracking selbst misst Team-Erfolg nicht. Zum Vergleich:
// ein Tor = +1,0 (Standard-Score-Einstellung).
export const HERO_WIN_BONUS = 0.5;
export const HERO_DRAW_BONUS = 0.2;

export interface HeroRanked extends RankedPlayer {
  trackScore: number; // nur aus dem Tracking
  winBonus: number; // Sieg-/Remis-Bonus
  wins: number;
  draws: number;
}

export function heroRanking(rows: MatchPlayerStat[], cfg: ScoringConfig, matches: Match[]): HeroRanked[] {
  const byId = new Map(matches.map((m) => [m.id, m]));
  const bonus = new Map<string, { pts: number; wins: number; draws: number }>();
  for (const r of rows) {
    const m = byId.get(r.matchId);
    if (!m || m.status !== 'beendet' || m.homeScore == null || m.awayScore == null) continue;
    const side = r.teamId === m.homeTeamId ? 'home' : r.teamId === m.awayTeamId ? 'away' : null;
    if (!side) continue;
    const own = side === 'home' ? m.homeScore : m.awayScore;
    const opp = side === 'home' ? m.awayScore : m.homeScore;
    const k = `${r.teamId}::${r.playerName}`;
    const b = bonus.get(k) ?? { pts: 0, wins: 0, draws: 0 };
    if (own > opp) {
      b.pts += HERO_WIN_BONUS;
      b.wins += 1;
    } else if (own === opp) {
      b.pts += HERO_DRAW_BONUS;
      b.draws += 1;
    }
    bonus.set(k, b);
  }
  return aggregate(rows, cfg)
    .map((p) => {
      const b = bonus.get(`${p.teamId}::${p.playerName}`) ?? { pts: 0, wins: 0, draws: 0 };
      const winBonus = Math.round(b.pts * 10) / 10;
      return { ...p, trackScore: p.score, winBonus, wins: b.wins, draws: b.draws, score: Math.round((p.score + winBonus) * 10) / 10 };
    })
    .sort((a, b) => b.score - a.score || b.avgNote - a.avgNote || a.playerName.localeCompare(b.playerName));
}

// Goldener Handschuh / bester Torwart: Torhüter nach Karten-Gesamtwert.
export function keeperRanking(rows: MatchPlayerStat[], cfg: ScoringConfig): RankedPlayer[] {
  return aggregate(rows, cfg)
    .filter((p) => p.role === 'keeper')
    .sort((a, b) => b.card.ges - a.card.ges || b.cleanSheets - a.cleanSheets || b.score - a.score);
}

// Man of the Matchday / Top 5: Rangliste über die Spiele EINES Spieltags.
export function matchdayRanking(rows: MatchPlayerStat[], cfg: ScoringConfig, matchIds: Set<string>): RankedPlayer[] {
  return aggregate(rows, cfg, matchIds).sort((a, b) => b.score - a.score || b.avgNote - a.avgNote);
}

// --- Torschützenkönig & Vorlagen – rein aus den getrackten Toren/Vorlagen -----
// (Ein verwandelter Elfmeter steckt schon in „goal" – penalty_goal markiert ihn
// nur zusätzlich. Beides zu addieren zählte Elfmetertore doppelt. Eigentore
// zählen NICHT.)
export interface ScorerEntry {
  teamId: string;
  playerName: string;
  goals: number;
  assists: number;
  headerGoals: number; // davon per Kopf (Teilmenge von goals)
  games: number;
}
function tally(rows: MatchPlayerStat[], cfg: ScoringConfig): ScorerEntry[] {
  return aggregate(rows, cfg).map((p) => ({
    teamId: p.teamId,
    playerName: p.playerName,
    goals: p.total.goal,
    assists: p.total.assist,
    headerGoals: p.total.goal_header,
    games: p.games,
  }));
}
export function scorerRanking(rows: MatchPlayerStat[], cfg: ScoringConfig): ScorerEntry[] {
  return tally(rows, cfg)
    .filter((p) => p.goals > 0)
    .sort((a, b) => b.goals - a.goals || b.assists - a.assists || a.playerName.localeCompare(b.playerName));
}
export function assistRanking(rows: MatchPlayerStat[], cfg: ScoringConfig): ScorerEntry[] {
  return tally(rows, cfg)
    .filter((p) => p.assists > 0)
    .sort((a, b) => b.assists - a.assists || b.goals - a.goals || a.playerName.localeCompare(b.playerName));
}
// Scorer = Tore + Vorlagen, bei Gleichstand mehr Tore.
export function pointsRanking(rows: MatchPlayerStat[], cfg: ScoringConfig): ScorerEntry[] {
  return tally(rows, cfg)
    .filter((p) => p.goals + p.assists > 0)
    .sort((a, b) => b.goals + b.assists - (a.goals + a.assists) || b.goals - a.goals || a.playerName.localeCompare(b.playerName));
}

// --- Goldener Handschuh – NEU: eigener Torwart-Score rein aus den getrackten
// Torwart-Aktionen. Belohnt: weniger kassieren als ERWARTET, Paraden, Spiele zu
// null, gehaltene Elfmeter und Stellungsspiel. „Erwartet" richtet sich nach den
// Schüssen, die auf SEIN Tor kamen (Paraden + Gegentore) × Liga-Schnitt der
// Gegentore pro Schuss – wer hinter einer schwachen Abwehr viel zu tun bekommt,
// wird dafür nicht bestraft (früher: Gegentore pro SPIEL → Stammkeeper schwacher
// Teams rutschten trotz vieler Paraden ins Minus).
export interface KeeperEntry extends RankedPlayer {
  goldenGloveScore: number; // Punkte PRO SPIEL im Tor (danach wird sortiert)
  goldenGlovePoints: number; // Punkte gesamt (Summe über alle Spiele im Tor)
  goalsConceded: number;
  saves: number;
  penaltySaves: number;
  positionSaves: number;
  saveRate: number | null; // Paraden / (Paraden + Gegentore)
}
// Mindestanzahl Torwart-Spiele, ab der ein Keeper gerankt wird.
export const KEEPER_MIN_GAMES = 3;
// Goldener Handschuh: gewertet wird der Schnitt PRO SPIEL – wer einen Abend
// fehlt (krank, Torwart-Wechsel im Team), hat damit keinen Nachteil. Dabei ist,
// wer an mindestens 60 % der bisherigen Spieltage im Tor stand (wächst mit:
// nach 2 Spieltagen 2, nach 3 → 2, nach 4 → 3, nach 5 → 3).
export const KEEPER_MIN_MATCHDAY_SHARE = 0.6;
export function keeperMinMatchdays(totalMatchdays: number): number {
  return Math.max(1, Math.ceil(totalMatchdays * KEEPER_MIN_MATCHDAY_SHARE - 1e-9));
}
const GG_W_GSAA = 0.4; // je Gegentor weniger als erwartet (nach Schüssen aufs Tor)
const GG_W_SAVE = 0.1; // je Parade
const GG_W_TOP = 0.1; // Bonus je Glanzparade (zählt zusätzlich schon als Parade → insgesamt 0,2)
const GG_W_CLEAN = 0.7; // je Spiel zu null
const GG_W_PEN = 1.0; // je gehaltenem Elfmeter
const GG_W_POS = 0.05; // je Standparade (sicher gefangen, ohne Gefahr – weniger als eine Parade)

// Erklärung der Goldener-Handschuh-Punkte (Info-Knopf auf der Website).
export const GOLDEN_GLOVE_EXPLAIN: string[] = [
  `Gewertet wird der Schnitt pro Spiel im Tor. Dabei ist, wer an mindestens ${Math.round(KEEPER_MIN_MATCHDAY_SHARE * 100)} % der bisherigen Spieltage im Tor stand (und mindestens ${KEEPER_MIN_GAMES} Spiele).`,
  `+${GG_W_GSAA} je Gegentor weniger als erwartet (bzw. − je Tor mehr). Erwartet = Schüsse aufs eigene Tor × Liga-Schnitt – wer viel zu tun bekommt, wird dafür nicht bestraft`,
  `+${GG_W_CLEAN} je Spiel zu null`,
  `+${GG_W_SAVE} je Parade, Glanzparade insgesamt +${GG_W_SAVE + GG_W_TOP}`,
  `+${GG_W_POS} je Standparade`,
  `+${GG_W_PEN} je gehaltenem Elfmeter`,
];

// Goldener-Handschuh-Punkte aus den Summen. `gaPerShot` = Liga-Schnitt der
// Gegentore pro Schuss aufs Tor (Saison bzw. – beim Torwart des Spieltages – nur
// dieser Spieltag), siehe `leagueGaPerShot`.
function gloveRaw(total: ActionCounts, cleanSheets: number, gaPerShot: number): number {
  const shots = total.save + total.gk_goal_against;
  const gsaa = shots * gaPerShot - total.gk_goal_against;
  return (
    GG_W_GSAA * gsaa +
    GG_W_SAVE * total.save +
    GG_W_TOP * total.save_top +
    GG_W_CLEAN * cleanSheets +
    GG_W_PEN * total.penalty_save +
    GG_W_POS * total.gk_position_save
  );
}
export function gloveScore(total: ActionCounts, cleanSheets: number, gaPerShot: number): number {
  return Math.round(gloveRaw(total, cleanSheets, gaPerShot) * 10) / 10;
}
// Dieselbe Rechnung als Schnitt pro Spiel im Tor (wie der Goldene Handschuh).
export function glovePerGame(total: ActionCounts, cleanSheets: number, gaPerShot: number, games: number): number {
  return Math.round((gloveRaw(total, cleanSheets, gaPerShot) / Math.max(1, games)) * 100) / 100;
}

// Liga-Schnitt: Anteil der Schüsse aufs Tor, die drin waren (über alle Keeper).
export function leagueGaPerShot(totals: ActionCounts[]): number {
  let ga = 0;
  let shots = 0;
  for (const t of totals) {
    ga += t.gk_goal_against;
    shots += t.save + t.gk_goal_against;
  }
  return shots > 0 ? ga / shots : 0;
}

export function goldenGloveRanking(rows: MatchPlayerStat[], cfg: ScoringConfig): KeeperEntry[] {
  const keepers = aggregate(rows, cfg).filter((p) => p.role === 'keeper');
  const gaPerShot = leagueGaPerShot(keepers.map((p) => p.total));
  // Bisherige Spieltage/Abende in den Daten → wie oft man mindestens im Tor stehen muss.
  const minDays = keeperMinMatchdays(new Set(rows.map((r) => r.dayKey)).size);

  return keepers
    .filter((p) => p.keeperGames >= KEEPER_MIN_GAMES && p.keeperDays >= minDays)
    .map((p) => {
      const gc = p.total.gk_goal_against;
      const saves = p.total.save;
      const gkActions = saves + gc;
      const raw = gloveRaw(p.total, p.cleanSheets, gaPerShot);
      return {
        ...p,
        goldenGloveScore: Math.round((raw / p.keeperGames) * 100) / 100,
        goldenGlovePoints: Math.round(raw * 10) / 10,
        goalsConceded: gc,
        saves,
        penaltySaves: p.total.penalty_save,
        positionSaves: p.total.gk_position_save,
        saveRate: gkActions > 0 ? saves / gkActions : null,
      };
    })
    .sort(
      (a, b) =>
        b.goldenGloveScore - a.goldenGloveScore ||
        b.cleanSheets - a.cleanSheets ||
        a.goalsConceded - b.goalsConceded ||
        a.playerName.localeCompare(b.playerName)
    );
}

// --- Kopfballtore -----------------------------------------------------------
// `goal_header` ist eine Teilmenge von `goal` (die Taste zählt beides), deshalb
// wird hier NICHT nochmal addiert – nur die Kopfballtore für sich.
export function headerGoalLeaders(rows: MatchPlayerStat[], cfg: ScoringConfig, limit = 10): StatLeader[] {
  return leaders(rows, cfg, {
    value: (t) => t.goal_header, // nur die Anzahl – keine Prozentangabe
    limit,
  });
}

// --- Torhüter-Bestenlisten --------------------------------------------------
// Eigene Rubrik, damit Keeper nicht nur als eine Zeile im Goldenen Handschuh
// auftauchen. Jede Liste ist Top `limit` (Standard 10) und nennt ihre Sortierung im Untertitel.
export interface KeeperBoard {
  id: string;
  label: string; // Überschrift der Liste
  hint: string; // wonach sortiert wird (eine Zeile)
  unit: string; // Einheit hinter dem großen Wert
  decimals: number;
  percent?: boolean; // Wert als Prozent darstellen
  rows: { teamId: string; playerName: string; value: number; sub: string }[];
}

// Ab wie vielen Torwart-Aktionen eine Quote überhaupt gerankt wird – sonst
// führt ein Keeper mit „1 von 1 gehalten" die Paradenquote an.
const KEEPER_MIN_ACTIONS = 8;

export function keeperBoards(rows: MatchPlayerStat[], cfg: ScoringConfig, limit = 10): KeeperBoard[] {
  const glove = goldenGloveRanking(rows, cfg);
  // Für die Mengenlisten ALLE Keeper (auch unter KEEPER_MIN_GAMES) – dort ist
  // eine kleine Stichprobe kein Problem, anders als bei den Quoten.
  const all = aggregate(rows, cfg).filter((p) => p.role === 'keeper');

  // Nur Spiele im Tor zählen – wer auch im Feld spielt, hat sonst „10 Spiele im Tor".
  const games = (p: RankedPlayer) => Math.max(1, p.keeperGames);
  const gkActions = (p: RankedPlayer) => p.total.save + p.total.gk_goal_against;
  const spiele = (p: RankedPlayer) => `${p.keeperGames} ${p.keeperGames === 1 ? 'Spiel' : 'Spiele'} im Tor`;

  const board = (
    id: string,
    label: string,
    hint: string,
    unit: string,
    decimals: number,
    source: RankedPlayer[],
    value: (p: RankedPlayer) => number,
    sub: (p: RankedPlayer) => string,
    o: { asc?: boolean; percent?: boolean; keepZero?: boolean } = {}
  ): KeeperBoard => ({
    id,
    label,
    hint,
    unit,
    decimals,
    percent: o.percent,
    rows: source
      .map((p) => ({ teamId: p.teamId, playerName: p.playerName, value: value(p), sub: sub(p) }))
      .filter((r) => (o.keepZero ? true : r.value > 0))
      .sort((a, b) => (o.asc ? a.value - b.value : b.value - a.value) || a.playerName.localeCompare(b.playerName))
      .slice(0, limit),
  });

  const out: KeeperBoard[] = [];

  if (glove.length)
    out.push({
      id: 'glove',
      label: 'Goldener Handschuh',
      hint: `Punkte pro Spiel · ab ${Math.round(KEEPER_MIN_MATCHDAY_SHARE * 100)} % der Spieltage im Tor`,
      unit: 'pro Spiel',
      decimals: 2,
      rows: glove.slice(0, limit).map((p) => ({
        teamId: p.teamId,
        playerName: p.playerName,
        value: p.goldenGloveScore,
        sub: `${p.keeperGames} Spiele im Tor · ${p.cleanSheets}× zu null · ${p.goalsConceded} Gegentore`,
      })),
    });

  out.push(
    board('saves', 'Meiste Paraden', 'Summe aller Paraden', 'Paraden', 0, all, (p) => p.total.save, (p) =>
      `${spiele(p)} · ${(p.total.save / games(p)).toFixed(1)} pro Spiel`
    ),
    board(
      'saveRate',
      'Beste Paradenquote',
      `Paraden ÷ (Paraden + Gegentore) · ab ${KEEPER_MIN_ACTIONS} Torschüssen`,
      '',
      0,
      all.filter((p) => gkActions(p) >= KEEPER_MIN_ACTIONS),
      (p) => p.total.save / Math.max(1, gkActions(p)),
      (p) => `${p.total.save} von ${gkActions(p)} gehalten`,
      { percent: true }
    ),
    board('clean', 'Meiste weiße Westen', 'Spiele ohne Gegentor', 'Spiele zu null', 0, all, (p) => p.cleanSheets, (p) =>
      `${spiele(p)} · ${p.total.gk_goal_against} Gegentore`
    ),
    board(
      'conceded',
      'Wenigste Gegentore',
      `Gegentore pro Spiel · ab ${KEEPER_MIN_GAMES} Spielen im Tor`,
      'Gegentore pro Spiel',
      2,
      all.filter((p) => p.keeperGames >= KEEPER_MIN_GAMES),
      (p) => p.total.gk_goal_against / games(p),
      (p) => `${p.total.gk_goal_against} Gegentore in ${p.keeperGames} Spielen`,
      { asc: true, keepZero: true }
    ),
    board('top', 'Glanzparaden', 'Die Paraden, bei denen alle aufstehen', 'Glanzparaden', 0, all, (p) => p.total.save_top, (p) =>
      `von ${p.total.save} Paraden insgesamt`
    ),
    board('pens', 'Gehaltene Elfmeter', 'Vom Punkt pariert', 'Elfmeter', 0, all, (p) => p.total.penalty_save, (p) => spiele(p)),
    board('pos', 'Standparaden', 'Sichere Beute – ohne Gefahr weggefangen', 'Standparaden', 0, all, (p) => p.total.gk_position_save, (p) =>
      spiele(p)
    ),
    board(
      'pass',
      'Beste Passquote (Torhüter)',
      'Angekommene Pässe ÷ Passversuche · ab 10 Pässen',
      '',
      0,
      all.filter((p) => p.total.pass_ok + p.total.pass_fail >= 10),
      (p) => p.total.pass_ok / Math.max(1, p.total.pass_ok + p.total.pass_fail),
      (p) => `${p.total.pass_ok} von ${p.total.pass_ok + p.total.pass_fail} angekommen`,
      { percent: true }
    )
  );

  return out.filter((b) => b.rows.length > 0);
}

// --- Platzierungen EINES Spielers über alle Bestenlisten -------------------
// Für den Steckbrief: „#3 · Meiste Paraden · 22". Feldspieler und Torhüter
// bekommen jeweils ihre Listen; wer in einer Liste nicht in den Top 10 steht,
// bekommt sie nicht genannt. Beste Platzierungen zuerst.
export interface Placement {
  label: string;
  rank: number;
  value: string;
}

export function playerPlacements(
  rows: MatchPlayerStat[],
  cfg: ScoringConfig,
  teamId: string,
  playerName: string,
  matches?: Match[]
): Placement[] {
  const me = (r: { teamId: string; playerName: string }) => r.teamId === teamId && r.playerName === playerName;
  const out: Placement[] = [];
  const add = <T extends { teamId: string; playerName: string }>(label: string, list: T[], value: (r: T) => string) => {
    const i = list.findIndex(me);
    if (i >= 0 && i < 10) out.push({ label, rank: i + 1, value: value(list[i]) });
  };
  const pctOf = (q: number | null) => (q == null ? '' : `${Math.round(q * 100)} %`);

  const agg = aggregate(rows, cfg);
  const self = agg.find(me);
  if (!self) return [];

  // Bewusst KEIN „HERO-Score"-Platz: die HERO-ONE-Wertung bleibt geheim.
  if (self.role === 'keeper') {
    for (const b of keeperBoards(rows, cfg)) {
      add(b.label, b.rows, (r) => (b.percent ? `${Math.round(r.value * 100)} %` : b.decimals > 0 ? r.value.toFixed(b.decimals) : String(r.value)));
    }
    add('Beste Passquote', passLeaders(rows, cfg), (r) => pctOf(r.quote));
  } else {
    add('Torschützen', scorerRanking(rows, cfg), (r) => `${r.goals} Tore`);
    add('Vorlagen', assistRanking(rows, cfg), (r) => `${r.assists}`);
    add('Kopfballtore', headerGoalLeaders(rows, cfg), (r) => `${r.value}`);
    add('Beste Passquote', passLeaders(rows, cfg), (r) => pctOf(r.quote));
    add('Beste Zweikampfquote', duelLeaders(rows, cfg), (r) => pctOf(r.quote));
    add('Beste Dribbler', dribbleLeaders(rows, cfg), (r) => `${r.value} · ${pctOf(r.quote)}`);
    add('Meiste Schüsse aufs Tor', shotLeaders(rows, cfg), (r) => `${r.value}`);
    add('Balleroberer', ballWinnerLeaders(rows, cfg), (r) => `${r.value}`);
    add('Schlüsselpässe', keyPassLeaders(rows, cfg), (r) => `${r.value}`);
  }
  return out.sort((a, b) => a.rank - b.rank);
}
