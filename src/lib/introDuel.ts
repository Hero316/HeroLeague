import type { Match, Team } from '../types';
import { calculateStandings } from './standings';

// Was im Intro vor dem Spiel-Video zwischen den Logos steht – immer nur Dinge von
// VOR diesem Spiel, damit der Ausgang nicht verraten wird:
// 1. Gab es das Duell in der Season schon: Spieltag und Ergebnis vom letzten Mal.
// 2. Erstes Duell ab Spieltag 2: die Tabellenplätze vor dem Spieltag.
// 3. Spieltag 1: nur „Erstes Aufeinandertreffen“.
export type IntroDuel =
  | { kind: 'letztes'; matchday: number; score: string }
  | { kind: 'plaetze'; home: number; away: number }
  | { kind: 'erstes'; matchday: number };

export function introDuel(match: Match, matches: Match[], teams: Team[]): IntroDuel | null {
  const season = matches.filter((m) => m.seasonId === match.seasonId);
  if (!season.some((m) => m.id === match.id)) return null; // z. B. Testspiel
  const before = season.filter(
    (m) => m.matchday < match.matchday && m.status === 'beendet' && m.homeScore !== null && m.awayScore !== null
  );
  const { homeTeamId: h, awayTeamId: a } = match;
  const last = before
    .filter((m) => (m.homeTeamId === h && m.awayTeamId === a) || (m.homeTeamId === a && m.awayTeamId === h))
    .sort((x, y) => y.matchday - x.matchday)[0];
  if (last) {
    // Ergebnis aus Sicht dieses Spiels: links steht immer das Heimteam des Videos.
    const same = last.homeTeamId === h;
    return {
      kind: 'letztes',
      matchday: last.matchday,
      score: same ? `${last.homeScore}:${last.awayScore}` : `${last.awayScore}:${last.homeScore}`,
    };
  }
  const played = new Set(season.flatMap((m) => [m.homeTeamId, m.awayTeamId]));
  const table = before.length > 0 ? calculateStandings(teams.filter((t) => played.has(t.id)), before) : [];
  const home = table.findIndex((s) => s.teamId === h) + 1;
  const away = table.findIndex((s) => s.teamId === a) + 1;
  if (home > 0 && away > 0) return { kind: 'plaetze', home, away };
  return { kind: 'erstes', matchday: match.matchday };
}
