import type { ActionCounts, MatchPlayerStat, ScoringConfig } from '../types';
import { matchNote, normalizeCounts, playerCard, sumCounts } from './rating';
import { defScore, offScore } from './startingFive';

// ===========================================================================
// Beste Aufstellung aus dem Tracking (Teamseite, Mini-Feld 2-2 + Torwart + Bank).
// Gleiche Rechnung wie First/Second Team (lib/startingFive.ts), nur über die
// ganze Saison und innerhalb des Teams:
//  • Reihenfolge = Ø-Note (Spiele auf dem Feld), Gleichstand → mehr Tore
//  • Offensiv oder defensiv entscheidet die Karte (Feldspiele):
//      Offensive = (Schuss + Dribbling + ½ Pass) / 2,5
//      Defensive = (Defensive + Pass + ½ Dribbling) / 2,5 – der höhere Wert gewinnt
//  • vorne die 2 besten Offensiven, hinten die 2 besten Defensiven (fehlen
//    welche einer Position → mit den nächstbesten der anderen auffüllen)
//  • Torwart: der im Kader ausgewählte Torwart (sonst wer am häufigsten im Tor stand)
//  • Bank: die nächsten 4 nach Ø-Note
// ===========================================================================

export interface LineupPlayer {
  name: string;
  games: number; // getrackte Spiele als Feldspieler (bzw. im Tor beim Torwart)
  off: number; // Offensiv-Wert aus der Karte
  def: number; // Defensiv-Wert aus der Karte
  avgNote: number;
}

export interface TrackedLineup {
  goalkeeper: LineupPlayer | null;
  attack: LineupPlayer[]; // bis zu 2
  defense: LineupPlayer[]; // bis zu 2
  bench: LineupPlayer[]; // bis zu 4
}

export function trackedLineup(
  rows: MatchPlayerStat[],
  cfg: ScoringConfig,
  teamId: string,
  kader: { name: string; goalkeeper?: boolean }[]
): TrackedLineup | null {
  const inKader = new Set(kader.map((p) => p.name));
  const acc = new Map<string, { games: number; keeperGames: number; field: ActionCounts[]; note: number }>();
  for (const r of rows) {
    if (r.teamId !== teamId || !inKader.has(r.playerName)) continue;
    const c = normalizeCounts(r.counts);
    const a = acc.get(r.playerName) ?? { games: 0, keeperGames: 0, field: [], note: 0 };
    if (r.role === 'keeper') {
      a.keeperGames += 1;
    } else {
      a.games += 1;
      a.note += matchNote(c, cfg, 'field');
      a.field.push(c);
    }
    acc.set(r.playerName, a);
  }
  if (acc.size === 0) return null;

  // Torwart: Kader-Auswahl zuerst (bei mehreren markierten der mit den meisten
  // Spielen im Tor), sonst meiste Spiele im Tor.
  const flagged = kader
    .filter((p) => p.goalkeeper)
    .map((p) => p.name)
    .sort((x, y) => (acc.get(y)?.keeperGames ?? 0) - (acc.get(x)?.keeperGames ?? 0))[0];
  const keeperName =
    flagged ??
    [...acc.entries()].filter(([, a]) => a.keeperGames > 0).sort((x, y) => y[1].keeperGames - x[1].keeperGames)[0]?.[0] ??
    null;
  const keeperAcc = keeperName ? acc.get(keeperName) : undefined;
  const goalkeeper: LineupPlayer | null = keeperName
    ? { name: keeperName, games: keeperAcc?.keeperGames ?? 0, off: 0, def: 0, avgNote: keeperNote(rows, cfg, teamId, keeperName) }
    : null;

  // Feldspieler: Ø-Note + Position aus der Karte (nur Spiele auf dem Feld).
  const field = [...acc.entries()]
    .filter(([name, a]) => name !== keeperName && a.games > 0)
    .map(([name, a]) => {
      const total = sumCounts(a.field);
      const card = playerCard(total, a.games, 'field', cfg);
      const attrs = Object.fromEntries(card.attrs.map((x) => [x.key, x.value]));
      return {
        name,
        games: a.games,
        avgNote: Math.round((a.note / a.games) * 10) / 10,
        goals: total.goal,
        off: offScore(attrs),
        def: defScore(attrs),
      };
    });
  if (field.length === 0) return { goalkeeper, attack: [], defense: [], bench: [] };

  // Mindest-Einsätze, damit ein einziges starkes Spiel nicht reicht.
  const maxGames = Math.max(...field.map((p) => p.games));
  const minGames = Math.max(Math.min(2, maxGames), Math.ceil(maxGames * 0.3));
  const byNote = (a: (typeof field)[number], b: (typeof field)[number]) =>
    b.avgNote - a.avgNote || b.goals - a.goals || b.games - a.games || a.name.localeCompare(b.name);
  // Stammspieler zuerst (nach Note), dann die mit wenigen Einsätzen.
  const ordered = [...field.filter((p) => p.games >= minGames).sort(byNote), ...field.filter((p) => p.games < minGames).sort(byNote)];

  const offs = ordered.filter((p) => p.off >= p.def);
  const defs = ordered.filter((p) => p.off < p.def);
  const attack = offs.slice(0, 2);
  const defense = defs.slice(0, 2);
  // Zu wenige einer Position → mit den nächstbesten (nach Note) der anderen auffüllen.
  const rest = () => ordered.filter((p) => !attack.includes(p) && !defense.includes(p));
  while (attack.length < 2 && rest().length > 0) attack.push(rest()[0]);
  while (defense.length < 2 && rest().length > 0) defense.push(rest()[0]);
  const bench = rest().slice(0, 4);

  const strip = (p: (typeof field)[number]): LineupPlayer => ({ name: p.name, games: p.games, off: p.off, def: p.def, avgNote: p.avgNote });
  return { goalkeeper, attack: attack.map(strip), defense: defense.map(strip), bench: bench.map(strip) };
}

function keeperNote(rows: MatchPlayerStat[], cfg: ScoringConfig, teamId: string, name: string): number {
  const mine = rows.filter((r) => r.teamId === teamId && r.playerName === name);
  if (mine.length === 0) return 0;
  const sum = mine.reduce((s, r) => s + matchNote(normalizeCounts(r.counts), cfg, r.role === 'keeper' ? 'keeper' : 'field'), 0);
  return sum / mine.length;
}
