import type { MatchPlayerStat, PlayerOfMonth, ScoringConfig, StatRole } from '../types';
import { keeperByGlove, rankDay, type DayCandidate } from './awards';
import { countCleanSheets, matchNote, normalizeCounts, playerCard, sumCounts } from './rating';
import { goldenGloveRanking } from './trackingAwards';
import { leagueDayKey } from './stats';

// ===========================================================================
// „Starting Five" eines Spieltages (Admin-Vorschau /starting-five).
// Verglichen wird NUR innerhalb dieses einen Spieltages – nicht über die Saison.
//
//  • Spieltagswerte: dieselbe Rechnung wie die Spielerkarte (PAS/SCH/DRI/DEF bzw.
//    STL/PAR/PAS/SIC), aber nur mit den Spielen dieses Abends und ohne den
//    „wenig Spiele"-Deckel der Saisonkarte.
//  • Position des Abends (Feldspieler) aus diesen Werten:
//      Offensive = Schuss + Dribbling voll, Pass halb
//      Defensive = Defensive + Pass voll, Dribbling halb
//    (je 2,5 Gewichte) – die höhere Wertung ist seine Position an diesem Abend.
//  • Wer reinkommt: die Spieltagsnote (Schnitt der Spielnoten des Abends) –
//    dieselbe Rangliste wie „Spieler des Spieltages". Erst die 2 besten Offensiven
//    und 2 besten Defensiven = Starting Five, die nächsten 2 + 2 = Bank.
//  • Spieler des Spieltages: der gespeicherte (falls für diesen Spieltag gepflegt),
//    sonst die beste Note. Er steht immer in der Starting Five.
//  • Torwart: In der Starting Five steht der Torwart des Spieltages (gespeichert,
//    sonst der beste Torwart nach Goldener-Handschuh-Punkten NUR dieses Abends –
//    dieselbe Regel wie der Vorschlag im Admin, siehe rankDay). Auf der Bank der
//    nächstbeste Torwart nach derselben Rechnung.
// Liest nur – verändert keine Daten.
// ===========================================================================

export type FivePos = 'off' | 'def' | 'gk';

export interface FivePlayer {
  teamId: string;
  name: string;
  pos: FivePos;
  note: number; // Spieltagsnote (1 Nachkommastelle)
  games: number;
  score: number; // Positionswertung des Abends (0–99, gleiche Skala wie die Karte)
  off: number; // Offensiv-Wertung des Abends (Feldspieler)
  def: number; // Defensiv-Wertung des Abends (Feldspieler)
  potd?: boolean; // Spieler des Spieltages
  kotd?: boolean; // Torwart des Spieltages
  glove?: number; // Torwart: Handschuh-Punkte pro Spiel (nur wenn danach gereiht wird)
}

export interface StartingFive {
  matchday: number;
  season?: boolean; // Saison-Teams (über alle Spieltage) statt eines Spieltages
  keeperByGlove: boolean; // Torhüter nach Handschuh-Punkten gereiht (ab Spieltag 3) statt nach Note
  starters: { off: FivePlayer[]; def: FivePlayer[]; gk: FivePlayer | null };
  bench: { off: FivePlayer[]; def: FivePlayer[]; gk: FivePlayer | null };
}

const key = (teamId: string, name: string) => `${teamId}|${name}`;

// Spieltagswerte (gleiche Rechnung wie die Karte) eines Spielers in einer Rolle.
function dayAttrs(rows: MatchPlayerStat[], role: StatRole, cfg: ScoringConfig): Record<string, number> {
  const norm = rows.map((r) => ({ role: r.role, counts: normalizeCounts(r.counts) }));
  const total = sumCounts(norm.map((r) => r.counts));
  const card = playerCard(total, rows.length, role, cfg, true, countCleanSheets(norm));
  return Object.fromEntries(card.attrs.map((a) => [a.key, a.value]));
}

export function offScore(a: Record<string, number>): number {
  return ((a.SCH ?? 0) + (a.DRI ?? 0) + 0.5 * (a.PAS ?? 0)) / 2.5;
}
export function defScore(a: Record<string, number>): number {
  return ((a.DEF ?? 0) + (a.PAS ?? 0) + 0.5 * (a.DRI ?? 0)) / 2.5;
}
export function gkScore(a: Record<string, number>): number {
  return ((a.STL ?? 0) + (a.PAR ?? 0) + (a.PAS ?? 0) + (a.SIC ?? 0)) / 4;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function startingFive(
  rows: MatchPlayerStat[],
  seasonId: string,
  cfg: ScoringConfig,
  matchday: number,
  pom?: PlayerOfMonth | null
): StartingFive | null {
  const dayKey = leagueDayKey(seasonId, matchday);
  const day = rows.filter((r) => r.dayKey === dayKey);
  if (day.length === 0) return null;
  const rowsOf = (teamId: string, name: string, role: StatRole) =>
    day.filter((r) => r.teamId === teamId && r.playerName === name && r.role === role);

  // Gespeicherte Auszeichnungen gelten nur für „ihren" Spieltag (und nicht als Vorschau).
  const stored = pom && !pom.preview && pom.matchday === matchday ? pom : null;

  // --- Torhüter ---------------------------------------------------------
  const keepers: DayCandidate[] = rankDay(rows, seasonId, cfg, matchday, 'keeper');
  const byGlove = keeperByGlove(seasonId, matchday);
  const toKeeper = (c: DayCandidate): FivePlayer => {
    const a = dayAttrs(rowsOf(c.teamId, c.name, 'keeper'), 'keeper', cfg);
    return { teamId: c.teamId, name: c.name, pos: 'gk', note: c.note, games: c.games, score: r1(gkScore(a)), off: 0, def: 0, glove: byGlove ? c.glove : undefined };
  };
  const storedKeeper = stored?.keeper?.name
    ? keepers.find((c) => c.name === stored.keeper!.name && (!stored.keeper!.teamId || c.teamId === stored.keeper!.teamId))
    : undefined;
  const kotd = storedKeeper ?? keepers[0];
  const gk = kotd ? { ...toKeeper(kotd), kotd: true } : null;
  const nextKeeper = keepers.find((c) => c !== kotd); // nach Handschuh-Punkten sortiert (rankDay)
  const benchGk = nextKeeper ? toKeeper(nextKeeper) : null;

  // --- Feldspieler ------------------------------------------------------
  // Reihenfolge = Spieltagsnote (dieselbe Rangliste wie „Spieler des Spieltages").
  const taken = new Set([gk, benchGk].filter(Boolean).map((p) => key(p!.teamId, p!.name)));
  const field: FivePlayer[] = rankDay(rows, seasonId, cfg, matchday, 'field')
    .filter((c) => !taken.has(key(c.teamId, c.name)))
    .map((c) => {
      const a = dayAttrs(rowsOf(c.teamId, c.name, 'field'), 'field', cfg);
      const off = r1(offScore(a));
      const def = r1(defScore(a));
      const pos: FivePos = off >= def ? 'off' : 'def';
      return { teamId: c.teamId, name: c.name, pos, note: c.note, games: c.games, score: pos === 'off' ? off : def, off, def };
    });

  const potdEntry = stored?.name ? field.find((p) => p.name === stored.name && (!stored.teamId || p.teamId === stored.teamId)) : undefined;
  const lineup = buildLineup(field, potdEntry);
  return { matchday, keeperByGlove: byGlove, starters: { ...lineup.starters, gk }, bench: { ...lineup.bench, gk: benchGk } };
}

// Aus den nach Note sortierten Feldspielern: je Team 2 Offensive + 2 Defensive
// (First Team, Second Team, … – bis zu n Teams). Der beste (bzw. gespeicherte)
// Spieler bekommt potd und steht immer im First Team.
function buildTeams(field: FivePlayer[], n: number, potdEntry?: FivePlayer): { off: FivePlayer[]; def: FivePlayer[] }[] {
  const potd = potdEntry ?? field[0];
  if (potd) potd.potd = true;
  const per = 2 * n;

  const pick = (pos: 'off' | 'def') => {
    const list = field.filter((p) => p.pos === pos);
    if (potd && potd.pos === pos && list.indexOf(potd) > 1) {
      list.splice(list.indexOf(potd), 1);
      list.unshift(potd);
    }
    return list;
  };
  let offs = pick('off');
  let defs = pick('def');
  // Notfall: zu wenige Spieler einer Position → mit den Besten der anderen auffüllen.
  const fill = (need: FivePlayer[], other: FivePlayer[]) => {
    while (need.length < per && other.length > per) need.push(other.splice(per, 1)[0]);
  };
  fill(offs, defs);
  fill(defs, offs);
  offs = offs.slice(0, per);
  defs = defs.slice(0, per);
  return Array.from({ length: n }, (_, t) => ({ off: offs.slice(2 * t, 2 * t + 2), def: defs.slice(2 * t, 2 * t + 2) }));
}

function buildLineup(field: FivePlayer[], potdEntry?: FivePlayer) {
  const [starters, bench] = buildTeams(field, 2, potdEntry);
  return { starters, bench };
}

// ===========================================================================
// Teams of the Season: dieselbe Rechnung wie First/Second Team, aber über ALLE
// getrackten Spieltage der Saison – First, Second und Third Team (15 Spieler).
//  • Feldspieler: Ø-Note aller Spiele als Feldspieler (Gleichstand → Tore).
//    Gewertet wird, wer mindestens die Hälfte der getrackten Spiele seines Teams
//    als Feldspieler bestritten hat (sonst reicht ein einziges Glanzspiel).
//    Offensive/Defensive aus seinen Saisonwerten als Feldspieler.
//  • Torwart: der Goldene Handschuh der Saison (gleiche Wertung und Mindestspiele
//    wie die Bestenliste) – Platz 1 First Team, Platz 2 Second, Platz 3 Third.
//  • Bewegung: Vergleich mit dem Stand vor dem letzten getrackten Spieltag
//    (neu dabei, hoch-/runtergerutscht, rausgefallen).
// ===========================================================================
export const SEASON_FIELD_MIN_SHARE = 0.5;
export const SEASON_TEAM_COUNT = 3;

export interface SeasonTeam {
  off: FivePlayer[];
  def: FivePlayer[];
  gk: FivePlayer | null;
}

export interface SeasonTeams {
  days: number; // Anzahl der gewerteten Spieltage
  teams: SeasonTeam[]; // [First, Second, Third]
}

export interface SeasonMove {
  teamId: string;
  name: string;
  from: number | null; // vorheriges Team (0 = First, 1 = Second, 2 = Third), null = vorher nicht dabei
  to: number | null; // jetziges Team, null = rausgefallen
}

export interface SeasonMoves {
  sinceMatchday: number; // Bewegung durch diesen Spieltag
  moves: SeasonMove[]; // nur Spieler, deren Team sich geändert hat
}

export function seasonTeams(rows: MatchPlayerStat[], cfg: ScoringConfig, n = SEASON_TEAM_COUNT): SeasonTeams | null {
  if (rows.length === 0) return null;
  const days = new Set(rows.map((r) => r.dayKey)).size;

  // Getrackte Spiele je Team (Grundlage für die Mindestspiele).
  const teamGames = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!teamGames.has(r.teamId)) teamGames.set(r.teamId, new Set());
    teamGames.get(r.teamId)!.add(r.matchId);
  }

  // --- Torhüter: Goldener Handschuh ------------------------------------
  const gg = goldenGloveRanking(rows, cfg).slice(0, n);
  const keepers: FivePlayer[] = gg.map((e, i) => {
    const own = rows.filter((r) => r.teamId === e.teamId && r.playerName === e.playerName && r.role === 'keeper');
    const note = own.length ? r1(own.reduce((s, r) => s + matchNote(normalizeCounts(r.counts), cfg, 'keeper'), 0) / own.length) : 0;
    const a = dayAttrs(own, 'keeper', cfg);
    return { teamId: e.teamId, name: e.playerName, pos: 'gk', note, games: own.length, score: r1(gkScore(a)), off: 0, def: 0, glove: e.goldenGloveScore, kotd: i === 0 || undefined };
  });
  const taken = new Set(keepers.map((p) => key(p.teamId, p.name)));

  // --- Feldspieler ------------------------------------------------------
  const groups = new Map<string, MatchPlayerStat[]>();
  for (const r of rows) {
    if (r.role === 'keeper') continue;
    const k = key(r.teamId, r.playerName);
    if (taken.has(k)) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const field: (FivePlayer & { goals: number })[] = [];
  for (const g of groups.values()) {
    const teamTotal = teamGames.get(g[0].teamId)?.size ?? 0;
    if (g.length < Math.max(1, Math.ceil(teamTotal * SEASON_FIELD_MIN_SHARE))) continue;
    const norm = g.map((r) => normalizeCounts(r.counts));
    const note = r1(norm.reduce((s, c) => s + matchNote(c, cfg, 'field'), 0) / g.length);
    const a = dayAttrs(g, 'field', cfg);
    const off = r1(offScore(a));
    const def = r1(defScore(a));
    const pos: FivePos = off >= def ? 'off' : 'def';
    const goals = norm.reduce((s, c) => s + (c.goal || 0), 0);
    field.push({ teamId: g[0].teamId, name: g[0].playerName, pos, note, games: g.length, score: pos === 'off' ? off : def, off, def, goals });
  }
  field.sort((a, b) => b.note - a.note || b.goals - a.goals || a.name.localeCompare(b.name));

  const lines = buildTeams(field, n);
  return { days, teams: lines.map((l, i) => ({ ...l, gk: keepers[i] ?? null })) };
}

const dayNo = (dayKey: string) => Number(dayKey.split(':').pop()) || 0;

function tierMap(t: SeasonTeams | null): Map<string, { tier: number; p: FivePlayer }> {
  const m = new Map<string, { tier: number; p: FivePlayer }>();
  t?.teams.forEach((team, tier) => {
    for (const p of [...team.off, ...team.def, ...(team.gk ? [team.gk] : [])]) m.set(key(p.teamId, p.name), { tier, p });
  });
  return m;
}

// Bewegung durch den letzten getrackten Spieltag: Stand mit allen Spieltagen
// gegen den Stand ohne den letzten. null, wenn es noch keinen Vorher-Stand gibt.
export function seasonMoves(rows: MatchPlayerStat[], cfg: ScoringConfig, now: SeasonTeams | null): SeasonMoves | null {
  if (!now) return null;
  const last = Math.max(...rows.map((r) => dayNo(r.dayKey)));
  const prevRows = rows.filter((r) => dayNo(r.dayKey) !== last);
  if (prevRows.length === 0) return null;
  const before = tierMap(seasonTeams(prevRows, cfg, now.teams.length));
  const after = tierMap(now);
  const moves: SeasonMove[] = [];
  for (const [k, a] of after) {
    const b = before.get(k);
    if (!b || b.tier !== a.tier) moves.push({ teamId: a.p.teamId, name: a.p.name, from: b ? b.tier : null, to: a.tier });
  }
  for (const [k, b] of before) if (!after.has(k)) moves.push({ teamId: b.p.teamId, name: b.p.name, from: b.tier, to: null });
  return { sinceMatchday: last, moves };
}

// Erklärung für das „i" bei First/Second Team (Startseite, Bestenlisten).
export function fiveExplain(byGlove: boolean, season = false): string[] {
  if (season)
    return [
      `Gerechnet wird über die ganze Saison – alle getrackten Spieltage.`,
      `Feldspieler: Reihenfolge nach Ø-Note aller Spiele als Feldspieler, bei Gleichstand mehr Tore. Dabei ist, wer mindestens die Hälfte der Spiele seines Teams als Feldspieler bestritten hat.`,
      'Offensive oder Defensive ergibt sich aus seinen Saisonwerten: Offensive = Schuss + Dribbling + halber Pass, Defensive = Defensive + Pass + halbes Dribbling. Der höhere Wert entscheidet.',
      'First Team: die 2 besten Offensiven und die 2 besten Defensiven. Second Team: die nächsten 2 + 2, Third Team: die nächsten 2 + 2.',
      'Spieler der Saison: die beste Ø-Note. Er steht immer im First Team.',
      'Torwart: der Goldene Handschuh der Saison – Handschuh-Punkte pro Spiel im Tor (Gegentore im Vergleich zu den erwarteten, Paraden, Spiele zu null, gehaltene Elfmeter), mit denselben Mindestspielen wie in der Bestenliste. Platz 1 ist Torwart der Saison (First Team), Platz 2 steht im Second Team, Platz 3 im Third Team.',
      'Nach jedem neuen Spieltag wird neu gerechnet. Unter jedem Team steht, wer neu dabei, aufgestiegen oder rausgefallen ist – im Vergleich zum Stand vor dem letzten Spieltag.',
    ];
  return [
    'Feldspieler: Reihenfolge nach Spieltagsnote (Schnitt seiner Spiele an diesem Abend), bei Gleichstand mehr Tore.',
    'Offensive oder Defensive ergibt sich aus seinen Werten an diesem Abend: Offensive = Schuss + Dribbling + halber Pass, Defensive = Defensive + Pass + halbes Dribbling. Der höhere Wert entscheidet.',
    'First Team: die 2 besten Offensiven und die 2 besten Defensiven. Second Team: die nächsten 2 + 2.',
    'Spieler des Spieltages: die beste Note. Er steht immer im First Team.',
    byGlove
      ? 'Torwart: nicht nach Note, sondern nur nach Torwartleistung – Goldener-Handschuh-Punkte pro Spiel an diesem Spieltag (Gegentore im Vergleich zu den erwarteten, Paraden, Spiele zu null, gehaltene Elfmeter). Der Beste ist Torwart des Spieltages (First Team), der Zweite steht im Second Team. Die Note eines Torwarts enthält auch Pässe, Tore und Vorlagen – deshalb kann ein Torwart mit niedrigerer Note vorne stehen.'
      : 'Torwart: die beste Spieltagsnote eines Torhüters. Der Beste ist Torwart des Spieltages (First Team), der Zweite steht im Second Team.',
  ];
}
