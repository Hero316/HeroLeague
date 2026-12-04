import type { ActionCounts, MatchPlayerStat, ScoringConfig, StatRole } from '../types';
import { countCleanSheets, matchNote, normalizeCounts, passversuche, sumCounts } from './rating';
import { leagueDayKey } from './stats';
import { gloveScore, glovePerGame, goldenGloveRanking, KEEPER_MIN_GAMES, leagueGaPerShot } from './trackingAwards';

// ===========================================================================
// Auszeichnungen des Spieltages (Spieler + Torwart) aus den GETRACKTEN Daten.
//  • bestOfDay: wer hatte am Spieltag die beste Note (Schnitt seiner Spiele)?
//    → Vorschlag für „Automatisch berechnen" im Backend.
//  • awardView: Spieltagsnote + Werte NUR aus diesem Spieltag (sie begründen
//    die Auszeichnung). Die Karte daneben ist die normale Saisonkarte
//    (cardForPlayer in playerCards.ts) – genau wie auf der Spielerseite.
// Liga-Spieltage haben den Schlüssel "s:<saison>:<spieltag>".
// ===========================================================================

// Spieltagsnote: Schnitt der Spielnoten, EINMAL auf eine Stelle gerundet – überall gleich.
export const round1 = (n: number) => Math.round(n * 10) / 10;

// Spieltag-Nummer aus einem Liga-Schlüssel (null für Events/fremde Saisons).
function matchdayOf(dayKey: string, seasonId: string): number | null {
  const prefix = `s:${seasonId}:`;
  if (!dayKey.startsWith(prefix)) return null;
  const n = Number(dayKey.slice(prefix.length));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Letzter getrackter (veröffentlichter) Spieltag der Saison.
export function latestTrackedMatchday(rows: MatchPlayerStat[], seasonId: string): number | null {
  let best: number | null = null;
  for (const r of rows) {
    const md = matchdayOf(r.dayKey, seasonId);
    if (md !== null && (best === null || md > best)) best = md;
  }
  return best;
}

export interface DayCandidate {
  teamId: string;
  name: string;
  note: number; // Schnitt der Spielnoten an diesem Spieltag
  games: number;
  counts: ActionCounts; // Summe des Spieltags
  glove?: number; // Torwart: Goldener-Handschuh-Punkte pro Spiel, NUR dieser Spieltag
  cleanSheets?: number; // Torwart: Spiele zu null an diesem Spieltag
}

// Alle getrackten Spieltage (Nummern) einer Saison, aufsteigend.
export function trackedMatchdays(rows: MatchPlayerStat[], seasonId: string): number[] {
  const set = new Set<number>();
  for (const r of rows) {
    const md = matchdayOf(r.dayKey, seasonId);
    if (md !== null) set.add(md);
  }
  return [...set].sort((a, b) => a - b);
}

// Torwart nach Torwartleistung gilt ab Spieltag 3 der Saison 2026/27 (so
// entschieden: Spieltag 1 und 2 bleiben, wie sie vergeben wurden – nach Note).
// Alle anderen Saisons von Anfang an.
const KEEPER_RULE_FROM: Record<string, number> = { 'saison-2026-27': 3 };
export function keeperByGlove(seasonId: string, matchday: number): boolean {
  return matchday >= (KEEPER_RULE_FROM[seasonId] ?? 1);
}

// Rangliste einer Rolle an einem Spieltag.
//  • Feldspieler: beste Note (Schnitt seiner Spiele) zuerst, Gleichstand → Tore.
//  • Torwart: NUR die Torwartleistung – die Goldener-Handschuh-Rechnung, auf
//    diesen einen Spieltag beschränkt (Schnitt pro Spiel im Tor; Paraden,
//    Gegentore gegenüber dem Erwarteten, zu null, Elfmeter). Tore, Vorlagen und
//    Pässe zählen hier nicht. Wer weniger als KEEPER_MIN_GAMES Spiele im Tor
//    stand (Aushilfe), kommt nach den Stamm-Torhütern. Gleichstand → zu null,
//    weniger Gegentore, mehr Paraden, Note. Die Note selbst bleibt unverändert
//    (zählt z. B. beim Spieler des Spieltages).
//    Vor der Umstellung (keeperByGlove = false): beste Note, Gleichstand →
//    Handschuh-Punkte des Abends, zu null, weniger Gegentore, mehr Paraden.
export function rankDay(
  rows: MatchPlayerStat[],
  seasonId: string,
  cfg: ScoringConfig,
  matchday: number,
  role: StatRole
): DayCandidate[] {
  const key = leagueDayKey(seasonId, matchday);
  const groups = new Map<string, MatchPlayerStat[]>();
  for (const r of rows) {
    if (r.dayKey !== key || r.role !== role) continue;
    const k = `${r.teamId}|${r.playerName}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const list: DayCandidate[] = [];
  for (const g of groups.values()) {
    const norm = g.map((r) => ({ role: r.role, counts: normalizeCounts(r.counts) }));
    const counts = sumCounts(norm.map((r) => r.counts));
    const note = round1(norm.reduce((s, r) => s + matchNote(r.counts, cfg, role), 0) / g.length);
    list.push({ teamId: g[0].teamId, name: g[0].playerName, note, games: g.length, counts, cleanSheets: countCleanSheets(norm) });
  }
  if (role === 'keeper') {
    // Schnitt der Gegentore pro Schuss aufs Tor an DIESEM Spieltag.
    const rate = leagueGaPerShot(list.map((c) => c.counts));
    for (const c of list) c.glove = glovePerGame(c.counts, c.cleanSheets ?? 0, rate, c.games);
    if (!keeperByGlove(seasonId, matchday)) {
      const total = new Map(list.map((c) => [c, gloveScore(c.counts, c.cleanSheets ?? 0, rate)]));
      return list.sort(
        (a, b) =>
          b.note - a.note ||
          (total.get(b) ?? 0) - (total.get(a) ?? 0) ||
          (b.cleanSheets ?? 0) - (a.cleanSheets ?? 0) ||
          a.counts.gk_goal_against - b.counts.gk_goal_against ||
          b.counts.save - a.counts.save
      );
    }
    // Genau die Werte des „Goldenen Handschuhs" für diesen Spieltag (Statistik-Seite,
    // Filter „N. Spieltag") – damit Torwart des Spieltages = dessen Platz 1 ist.
    // Wer dort nicht gewertet wird (Aushilfe unter KEEPER_MIN_GAMES), kommt danach.
    const gg = new Map(
      goldenGloveRanking(rows.filter((r) => r.dayKey === key), cfg).map((e) => [`${e.teamId}|${e.playerName}`, e.goldenGloveScore])
    );
    for (const c of list) {
      const v = gg.get(`${c.teamId}|${c.name}`);
      if (v !== undefined) c.glove = v;
    }
    const regular = (c: DayCandidate) => (gg.has(`${c.teamId}|${c.name}`) ? 1 : 0);
    return list.sort(
      (a, b) =>
        regular(b) - regular(a) ||
        (b.glove ?? 0) - (a.glove ?? 0) ||
        (b.cleanSheets ?? 0) - (a.cleanSheets ?? 0) ||
        a.counts.gk_goal_against - b.counts.gk_goal_against ||
        b.counts.save - a.counts.save ||
        b.note - a.note
    );
  }
  return list.sort((a, b) => b.note - a.note || b.counts.goal - a.counts.goal);
}

// Bester Spieler + bester Torwart eines Spieltages (Standard: letzter getrackter).
export function bestOfDay(
  rows: MatchPlayerStat[],
  seasonId: string,
  cfg: ScoringConfig,
  matchday?: number | null
): { matchday: number; field: DayCandidate | null; keeper: DayCandidate | null } | null {
  const md = matchday && matchday > 0 ? matchday : latestTrackedMatchday(rows, seasonId);
  if (!md) return null;
  const field = rankDay(rows, seasonId, cfg, md, 'field')[0] ?? null;
  const keeper = rankDay(rows, seasonId, cfg, md, 'keeper')[0] ?? null;
  if (!field && !keeper) return null;
  return { matchday: md, field, keeper };
}

export interface AwardView {
  note: number | null; // Spieltagsnote (Schnitt; null = an diesem Spieltag nicht getrackt)
  stats: { value: string; label: string }[]; // Werte des Spieltags (ohne Note)
}

// Spieltagsnote + Spieltagswerte eines Ausgezeichneten. `role` = Feldspieler/Torwart.
export function awardView(
  rows: MatchPlayerStat[],
  seasonId: string,
  cfg: ScoringConfig,
  teamId: string,
  name: string,
  role: StatRole,
  matchday?: number | null
): AwardView {
  const mine = rows.filter((r) => r.teamId === teamId && r.playerName === name && r.dayKey.startsWith(`s:${seasonId}:`));
  if (mine.length === 0) return { note: null, stats: [] };

  // Spieltag: der gewählte, sonst der letzte, an dem der Spieler getrackt wurde.
  const md =
    matchday && matchday > 0
      ? matchday
      : Math.max(...mine.map((r) => matchdayOf(r.dayKey, seasonId) ?? 0));
  const day = mine.filter((r) => r.dayKey === leagueDayKey(seasonId, md));
  if (day.length === 0) return { note: null, stats: [] };

  const dayRows = day.map((r) => ({ role: r.role, counts: normalizeCounts(r.counts) }));
  const total = sumCounts(dayRows.map((r) => r.counts));
  const note = round1(dayRows.reduce((s, r) => s + matchNote(r.counts, cfg, r.role), 0) / dayRows.length);

  const stats =
    role === 'keeper'
      ? (() => {
          // Nur Positives zeigen: Paradenquote statt „0× zu null"; „Zu null"
          // nur, wenn er wirklich ohne Gegentor geblieben ist.
          const shots = total.save + total.gk_goal_against;
          const clean = countCleanSheets(dayRows);
          return [
            { value: String(total.save), label: 'Paraden' },
            { value: shots > 0 ? `${Math.round((total.save / shots) * 100)} %` : '–', label: 'Paradenquote' },
            clean > 0
              ? { value: `${clean}×`, label: 'Zu null' }
              : { value: String(total.save_top), label: 'Glanzparaden' },
          ];
        })()
      : (() => {
          const tries = passversuche(total);
          return [
            { value: String(total.goal), label: 'Tore' },
            { value: String(total.assist), label: 'Vorlagen' },
            { value: tries > 0 ? `${Math.round((total.pass_ok / tries) * 100)} %` : '–', label: 'Passquote' },
          ];
        })();
  return { note, stats };
}

// Note deutsch formatiert (8,7).
export const fmtNote = (n: number) => n.toFixed(1).replace('.', ',');
// Handschuh-Punkte pro Spiel deutsch formatiert (1,48).
export const fmtGlove = (n: number) => n.toFixed(2).replace('.', ',');
