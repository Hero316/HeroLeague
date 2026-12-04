import { useMemo } from 'react';
import { ArrowDown, ArrowUp, Star } from 'lucide-react';
import PlayerPlaceholder from './PlayerPlaceholder';
import type { ActionCounts, Match, MatchPlayerStat, ScoringConfig, StatRole } from '../types';
import { assistRanking, matchdayRanking, scorerRanking } from '../lib/trackingAwards';
import type { TrackStatusMap } from '../lib/stats';
import { startingFive, type FivePlayer, type StartingFive } from '../lib/startingFive';
import { fmtGlove, fmtNote, keeperByGlove, rankDay, type DayCandidate } from '../lib/awards';

// ===========================================================================
// Statistik-Center → Spieltag: kleine Live-Übersicht über den Spielen.
// Top 10 je Spieler des Tages, Torhüter des Tages, Torjäger und Vorlagen –
// gezählt werden die Spiele, die auf „Fertig" stehen. Pfeile zeigen, wie sich
// der Platz durch das zuletzt fertig gemeldete Spiel verändert hat.
// Darunter First Team und Second Team des Abends (wie All-NBA; gleiche Rechnung
// wie /starting-five, lib/startingFive.ts) – „neu" = durch das letzte Spiel ins
// First Team gekommen, „Raus" = daraus rausgeflogen.
// ===========================================================================

interface Row {
  teamId: string;
  teamName: string;
  playerName: string;
  role: StatRole;
  counts: ActionCounts;
  out?: boolean;
  imageUrl?: string;
}

interface Entry {
  key: string;
  name: string;
  team: string;
  value: string;
  games: number; // ausgewertete (fertige) Spiele dieses Spielers an dem Abend
  move: number | 'neu' | 0; // Plätze gewonnen (+) / verloren (−) durch das letzte Spiel
}

const TOP = 10;
// Spieltag-Schlüssel nur für die Rechnung (startingFive erwartet einen Liga-Schlüssel).
const LIVE_SEASON = 'live';
const LIVE_DAY = 1;
const note = (n: number) => fmtNote(n);
const any = (c: ActionCounts) => Object.values(c).some((v) => v > 0);

export default function TrackingDayLeaders({
  rows,
  dayMatches,
  statusOf,
  cfg,
  dayKey,
}: {
  rows: Record<string, Row>; // Schlüssel: `${matchId}::${teamId}::${name}`
  dayMatches: Match[];
  statusOf?: (matchId: string) => TrackStatusMap[string] | undefined;
  cfg: ScoringConfig;
  dayKey?: string; // Liga-Spieltag "s:<saison>:<nr>" → richtige Torwart-Regel (siehe keeperByGlove)
}) {
  const data = useMemo(() => {
    const lg = /^s:(.+):(\d+)$/.exec(dayKey ?? '');
    const calcSeason = lg ? lg[1] : LIVE_SEASON;
    const calcDay = lg ? Number(lg[2]) : LIVE_DAY;
    const done = dayMatches
      .map((m) => ({ id: m.id, at: statusOf?.(m.id)?.status === 'done' ? statusOf(m.id)!.at : null }))
      .filter((d): d is { id: string; at: string } => !!d.at)
      .sort((a, b) => a.at.localeCompare(b.at));
    if (!done.length) return null;
    const teamNames = new Map<string, string>();
    const images = new Map<string, string>(); // `${teamId}::${name}` → Kaderfoto
    const stats: MatchPlayerStat[] = [];
    for (const [k, r] of Object.entries(rows)) {
      const matchId = k.split('::')[0];
      // Gleiche Regel wie überall: „Spielt nicht" nie, Feldspieler nur mit Aktion, Torwart immer.
      if (r.out || (r.role !== 'keeper' && !any(r.counts))) continue;
      teamNames.set(r.teamId, r.teamName);
      if (r.imageUrl && !images.has(`${r.teamId}::${r.playerName}`)) images.set(`${r.teamId}::${r.playerName}`, r.imageUrl);
      stats.push({ dayKey: '', matchId, teamId: r.teamId, playerName: r.playerName, role: r.role, counts: r.counts });
    }
    const all = new Set(done.map((d) => d.id));
    const before = new Set(done.slice(0, -1).map((d) => d.id)); // ohne das zuletzt fertige Spiel
    const pick = (ids: Set<string>) => stats.filter((s) => ids.has(s.matchId));

    const build = <T,>(
      now: T[],
      prev: T[],
      keyOf: (x: T) => string,
      valueOf: (x: T) => string,
      teamOf: (x: T) => string,
      nameOf: (x: T) => string,
      gamesOf: (x: T) => number,
    ): Entry[] => {
      const prevRank = new Map(prev.map((x, i) => [keyOf(x), i]));
      return now.slice(0, TOP).map((x, i) => {
        const p = prevRank.get(keyOf(x));
        const move: Entry['move'] = done.length < 2 ? 0 : p === undefined || p >= TOP ? 'neu' : p - i;
        return { key: keyOf(x), name: nameOf(x), team: teamNames.get(teamOf(x)) ?? teamOf(x), value: valueOf(x), games: gamesOf(x), move };
      });
    };
    type P = ReturnType<typeof matchdayRanking>[number];
    type S = ReturnType<typeof scorerRanking>[number];
    const kOf = (x: { teamId: string; playerName: string }) => `${x.teamId}::${x.playerName}`;
    // Reihenfolge = Spieltagsnote (Schnitt der Spielnoten), bei Gleichstand mehr
    // Tore – dieselbe Regel wie „Spieler des Spieltages" (rankDay) und das First
    // Team. Früher: Summe der Punkte über alle Spiele → wer schon mehr fertige
    // Spiele hatte, stand vorne, auch mit schlechterer Note.
    const players = (ids: Set<string>) =>
      matchdayRanking(pick(ids), cfg, ids)
        .filter((p) => p.role === 'field')
        .sort((a, b) => b.avgNote - a.avgNote || b.total.goal - a.total.goal);
    // Torhüter: nur Torwartleistung – Goldener-Handschuh-Punkte pro Spiel, nur
    // dieser Abend (dieselbe Rangliste wie Torwart des Spieltages / First Team).
    const keepers = (ids: Set<string>) =>
      rankDay(
        pick(ids).map((x) => ({ ...x, dayKey: `s:${calcSeason}:${calcDay}` })),
        calcSeason,
        cfg,
        calcDay,
        'keeper'
      );
    type K = DayCandidate;
    const kOfK = (x: K) => `${x.teamId}::${x.name}`;

    const fiveOf = (ids: Set<string>): StartingFive | null =>
      startingFive(
        pick(ids).map((x) => ({ ...x, dayKey: `s:${calcSeason}:${calcDay}` })),
        calcSeason,
        cfg,
        calcDay
      );
    const five = fiveOf(all);
    const fiveBefore = done.length >= 2 ? fiveOf(before) : null;
    const startersBefore = new Set(
      fiveBefore ? [...fiveBefore.starters.off, ...fiveBefore.starters.def, ...(fiveBefore.starters.gk ? [fiveBefore.starters.gk] : [])].map((p) => kOf({ teamId: p.teamId, playerName: p.name })) : []
    );

    const startersNow = five ? [...five.starters.off, ...five.starters.def, ...(five.starters.gk ? [five.starters.gk] : [])] : [];
    const nowKeys = new Set(startersNow.map((p) => kOf({ teamId: p.teamId, playerName: p.name })));
    const out = fiveBefore
      ? [...fiveBefore.starters.off, ...fiveBefore.starters.def, ...(fiveBefore.starters.gk ? [fiveBefore.starters.gk] : [])].filter(
          (p) => !nowKeys.has(kOf({ teamId: p.teamId, playerName: p.name }))
        )
      : [];

    return {
      games: done.length,
      five,
      out,
      imageOf: (p: FivePlayer) => images.get(`${p.teamId}::${p.name}`),
      fiveNew: (p: FivePlayer) => !!fiveBefore && !startersBefore.has(kOf({ teamId: p.teamId, playerName: p.name })),
      teamName: (id: string) => teamNames.get(id) ?? id,
      cols: [
        { title: 'Spieler des Tages', tone: 'text-brand-accent-light', list: build<P>(players(all), players(before), kOf, (p) => note(p.avgNote), (p) => p.teamId, (p) => p.playerName, (p) => p.games) },
        { title: 'Torhüter des Tages', tone: 'text-[#E9C46A]', list: build<K>(keepers(all), keepers(before), kOfK, (k) => (keeperByGlove(calcSeason, calcDay) ? `${fmtGlove(k.glove ?? 0)} Pkt.` : note(k.note)), (k) => k.teamId, (k) => k.name, (k) => k.games) },
        { title: 'Torjäger des Tages', tone: 'text-white', list: build<S>(scorerRanking(pick(all), cfg), scorerRanking(pick(before), cfg), kOf, (s) => `${s.goals}`, (s) => s.teamId, (s) => s.playerName, (s) => s.games) },
        { title: 'Vorlagen des Tages', tone: 'text-white', list: build<S>(assistRanking(pick(all), cfg), assistRanking(pick(before), cfg), kOf, (s) => `${s.assists}`, (s) => s.teamId, (s) => s.playerName, (s) => s.games) },
      ],
    };
  }, [rows, dayMatches, statusOf, cfg, dayKey]);

  if (!data) return null;

  return (
    <div className="mb-5">
      <div className="text-[10px] font-bold uppercase tracking-[2px] text-hl-dim mb-2">
        Stand nach {data.games} {data.games === 1 ? 'fertigen Spiel' : 'fertigen Spielen'}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
        {data.cols.map((c) => (
          <div key={c.title} className="hl-card p-3 min-w-0">
            <div className={`font-display font-black uppercase tracking-tight text-[13px] mb-2 ${c.tone}`}>{c.title}</div>
            {c.list.length === 0 ? (
              <div className="text-[12px] text-hl-faint">–</div>
            ) : (
              <ol className="space-y-1">
                {c.list.map((e, i) => (
                  <li key={e.key} className="flex items-center gap-2 min-w-0 text-[12.5px]">
                    <span className="shrink-0 w-4 text-right font-bold tabular-nums text-hl-faint">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-semibold text-hl-text">{e.name}</span>
                      <span className="text-hl-faint"> · {e.team}</span>
                    </span>
                    <Move move={e.move} />
                    <span className="shrink-0 w-8 text-right text-[10.5px] tabular-nums text-hl-faint" title={`${e.games} ${e.games === 1 ? 'Spiel' : 'Spiele'} ausgewertet`}>
                      {e.games} Sp.
                    </span>
                    <span className="shrink-0 font-display font-black tabular-nums text-white">{e.value}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))}
      </div>
      {data.five && <FiveLive five={data.five} out={data.out} games={data.games} isNew={data.fiveNew} teamName={data.teamName} imageOf={data.imageOf} />}
    </div>
  );
}

// First Team (= Starting Five) und Second Team (= nächste 2+2+1) des Abends live
// als zwei Spielfelder. Wer durch das zuletzt fertige Spiel ins First Team kam, leuchtet auf („NEU"); wer rausgeflogen
// ist, steht darunter. Rechnung: lib/startingFive.ts (wie /starting-five).
const GOLD = '#E9C46A';
const TEAL = '#22DFC9';
interface FiveProps {
  five: StartingFive;
  out: FivePlayer[];
  games: number;
  isNew: (p: FivePlayer) => boolean;
  teamName: (id: string) => string;
  imageOf: (p: FivePlayer) => string | undefined;
}

function Slot({ p, bench, props }: { p: FivePlayer; bench?: boolean; props: FiveProps }) {
  const img = props.imageOf(p);
  const fresh = !bench && props.isNew(p);
  const star = p.potd && !bench;
  const ring = star ? GOLD : fresh ? TEAL : 'rgba(255,255,255,.18)';
  return (
    <div className={`relative flex flex-col items-center min-w-0 w-[92px] sm:w-[118px] ${fresh ? 'hl-five-new' : ''}`}>
      <div className="relative">
        <div
          className="w-[68px] h-[68px] sm:w-[88px] sm:h-[88px] rounded-2xl overflow-hidden border-2 bg-black/40"
          style={{ borderColor: ring, boxShadow: star ? `0 0 18px -2px ${GOLD}99` : fresh ? `0 0 16px -3px ${TEAL}aa` : undefined }}
        >
          {img ? <img src={img} alt="" className="w-full h-full object-cover" loading="lazy" /> : <PlayerPlaceholder name={p.name} className="w-full h-full text-[18px]" />}
        </div>
        {star && (
          <span className="absolute -top-2 -left-2 w-7 h-7 rounded-full grid place-items-center shadow" style={{ background: GOLD }} title="Spieler des Tages">
            <Star className="w-4 h-4 text-[#5A4210] fill-[#5A4210]" />
          </span>
        )}
        {fresh && (
          <span className="absolute -top-2 -right-3 px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider text-[#04201c]" style={{ background: TEAL }}>
            neu
          </span>
        )}
        <span
          className="absolute left-1/2 -translate-x-1/2 -bottom-2.5 px-1.5 rounded-md bg-[#05090b] border font-display font-black tabular-nums leading-[20px] text-[14px] sm:text-[15px]"
          style={{ borderColor: star ? GOLD : 'rgba(255,255,255,.25)', color: star ? GOLD : '#fff' }}
        >
          {note(p.note)}
        </span>
      </div>
      <div className="mt-4 w-full text-center truncate font-semibold text-hl-text text-[12px] sm:text-[13px]">{p.name}</div>
      <div className="w-full text-center truncate text-[10px] text-hl-faint">{props.teamName(p.teamId)}</div>
    </div>
  );
}

// Ein Spielfeld (First oder Second Team): oben 2 Offensive, darunter 2 Defensive, dann der Torwart.
function Pitch({ part, bench, props }: { part: StartingFive['starters']; bench?: boolean; props: FiveProps }) {
  const row = (label: string, list: FivePlayer[]) =>
    list.length === 0 ? null : (
      <div className="flex flex-col items-center">
        <div className="mb-2 text-[9px] font-black uppercase tracking-[.18em] text-white/40">{label}</div>
        <div className="flex justify-center gap-4 sm:gap-8">
          {list.map((p) => (
            <Slot key={`${p.teamId}::${p.name}`} p={p} bench={bench} props={props} />
          ))}
        </div>
      </div>
    );
  return (
    <div
      className="relative rounded-2xl border border-white/10 overflow-hidden px-2 pt-4 pb-5 sm:px-4"
      style={{
        background: bench
          ? 'linear-gradient(180deg, rgba(255,255,255,.05), rgba(6,14,15,.85))'
          : 'linear-gradient(180deg, rgba(34,223,201,.12), rgba(8,26,22,.6) 55%, rgba(6,14,15,.9))',
      }}
    >
      <div className="absolute inset-2.5 rounded-xl border border-white/[.07] pointer-events-none" aria-hidden="true" />
      <div className="absolute left-2.5 right-2.5 top-1/2 h-px bg-white/[.07] pointer-events-none" aria-hidden="true" />
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-24 h-24 rounded-full border border-white/[.07] pointer-events-none" aria-hidden="true" />
      <div className="relative flex flex-col gap-5">
        {row('Offensive', part.off)}
        {row('Defensive', part.def)}
        {row('Torwart', part.gk ? [part.gk] : [])}
      </div>
    </div>
  );
}

function FiveLive(props: FiveProps) {
  const { five, out, games } = props;
  const gamesLabel = `nach ${games} ${games === 1 ? 'Spiel' : 'Spielen'}`;
  return (
    <div className="mt-2.5 hl-card p-3 sm:p-4 min-w-0">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <div className="min-w-0">
          <div className="flex items-baseline justify-between gap-3 mb-3">
            <div className="font-display font-black uppercase tracking-tight text-[15px] sm:text-[17px]" style={{ color: GOLD }}>
              First Team
            </div>
            <div className="lg:hidden text-[10px] font-bold uppercase tracking-[1.5px] text-hl-dim">{gamesLabel}</div>
          </div>
          <Pitch part={five.starters} props={props} />
        </div>
        <div className="min-w-0">
          <div className="flex items-baseline justify-between gap-3 mb-3">
            <div className="font-display font-black uppercase tracking-tight text-[15px] sm:text-[17px] text-[#C9D3D6]">Second Team</div>
            <div className="hidden lg:block text-[10px] font-bold uppercase tracking-[1.5px] text-hl-dim">{gamesLabel}</div>
          </div>
          <Pitch part={five.bench} bench props={props} />
          {out.length > 0 && (
            <div className="mt-3 text-[11.5px] text-rose-300/90 min-w-0">
              <span className="font-black uppercase tracking-wider text-[9.5px] mr-1.5">Raus</span>
              {out.map((p) => p.name).join(', ')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Move({ move }: { move: Entry['move'] }) {
  if (move === 'neu') return <span className="shrink-0 text-[9px] font-black uppercase tracking-wider text-brand-accent-light">neu</span>;
  if (move > 0)
    return (
      <span className="shrink-0 inline-flex items-center text-[10px] font-bold text-emerald-300">
        <ArrowUp className="w-3 h-3" />
        {move}
      </span>
    );
  if (move < 0)
    return (
      <span className="shrink-0 inline-flex items-center text-[10px] font-bold text-rose-300">
        <ArrowDown className="w-3 h-3" />
        {-move}
      </span>
    );
  return null;
}
