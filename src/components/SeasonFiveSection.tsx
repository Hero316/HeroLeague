import { useMemo, useState } from 'react';
import type { MatchPlayerStat, ScoringConfig, Team } from '../types';
import { seasonMoves, seasonTeams, type FivePlayer, type SeasonMove, type SeasonTeam } from '../lib/startingFive';
import { FiveSlot, type FiveCtx } from './FiveTeamsAward';
import FiveExplain from './FiveExplain';

// ===========================================================================
// „Teams of the Season" ganz oben auf der Statistik-Seite: First, Second und
// Third Team (15 Spieler) wie bei den Auszeichnungen des Spieltages, aber über
// alle getrackten Spieltage gerechnet – mit jedem neuen Spieltag automatisch neu.
// Per Schalter wird je ein Team gezeigt (Start: First Team). Unter dem Team:
// wer durch den letzten Spieltag neu dabei, auf-/abgestiegen oder rausgefallen ist. Rechnung: lib/startingFive.ts → seasonTeams/seasonMoves.
// Liest nur.
// ===========================================================================

const TIERS = [
  { title: 'First Team', color: '#E9C46A' },
  { title: 'Second Team', color: '#C9D3D6' },
  { title: 'Third Team', color: '#D9A177' },
];
const UP = '#5BE39A';
const TEAL = '#22DFC9';

const k = (teamId: string, name: string) => `${teamId}|${name}`;
const names = (list: SeasonMove[]) => list.map((m) => m.name).join(', ');

function MoveTag({ m }: { m?: SeasonMove }) {
  if (!m || m.to === null) return null;
  const up = m.from !== null && m.from > m.to;
  const text = m.from === null ? 'Neu dabei' : up ? `▲ aus ${TIERS[m.from].title}` : `▼ aus ${TIERS[m.from].title}`;
  const color = m.from === null ? TEAL : up ? UP : 'rgba(255,255,255,.5)';
  return (
    <div className="mt-1 rounded-full border px-2 py-0.5 font-sans font-bold uppercase tracking-[1px] text-[8.5px] sm:text-[9.5px] whitespace-nowrap" style={{ color, borderColor: `${color}55` }}>
      {text}
    </div>
  );
}

function Line({ players, ctx, first, moveOf }: { players: FivePlayer[]; ctx: FiveCtx; first: boolean; moveOf: (p: FivePlayer) => SeasonMove | undefined }) {
  if (players.length === 0) return null;
  return (
    <div className="flex justify-center gap-3 sm:gap-6">
      {players.map((p) => (
        <FiveSlot key={k(p.teamId, p.name)} p={p} ctx={ctx} first={first} seasonMode extra={<MoveTag m={moveOf(p)} />} />
      ))}
    </div>
  );
}

function Pitch({
  tier,
  team,
  ctx,
  moves,
  last,
  moveOf,
}: {
  tier: number;
  team: SeasonTeam;
  ctx: FiveCtx;
  moves: SeasonMove[];
  last: boolean;
  moveOf: (p: FivePlayer) => SeasonMove | undefined;
}) {
  const { title } = TIERS[tier];
  const here = moves.filter((m) => m.to === tier);
  const fresh = here.filter((m) => m.from === null);
  const up = here.filter((m) => m.from !== null && m.from > tier);
  const down = here.filter((m) => m.from !== null && m.from < tier);
  const out = last ? moves.filter((m) => m.to === null) : [];
  const lines = [
    ...(fresh.length ? [{ color: TEAL, label: `Neu im ${title}`, text: names(fresh) }] : []),
    ...[...new Set(up.map((m) => m.from!))].map((f) => ({ color: UP, label: `Hochgerutscht aus dem ${TIERS[f].title}`, text: names(up.filter((m) => m.from === f)) })),
    ...[...new Set(down.map((m) => m.from!))].map((f) => ({ color: 'rgba(255,255,255,.6)', label: `Aus dem ${TIERS[f].title}`, text: names(down.filter((m) => m.from === f)) })),
    ...(out.length ? [{ color: 'rgba(255,255,255,.6)', label: 'Rausgefallen', text: names(out) }] : []),
  ];
  return (
    <div className="min-w-0 flex flex-col">
      <div
        className="relative flex-1 rounded-[28px] border border-white/10 overflow-hidden px-2 sm:px-5 pt-6 pb-6"
        style={{ background: 'linear-gradient(180deg, rgba(34,223,201,.10), rgba(8,26,22,.55) 55%, rgba(6,14,15,.9))' }}
      >
        <div className="absolute inset-3 sm:inset-4 rounded-[20px] border border-white/[.08] pointer-events-none" aria-hidden="true" />
        <div className="absolute left-3 right-3 sm:left-4 sm:right-4 top-1/2 h-px bg-white/[.08] pointer-events-none" aria-hidden="true" />
        <div className="relative flex flex-col gap-5 sm:gap-6">
          <Line players={team.off} ctx={ctx} first={tier === 0} moveOf={moveOf} />
          <Line players={team.def} ctx={ctx} first={tier === 0} moveOf={moveOf} />
          <Line players={team.gk ? [team.gk] : []} ctx={ctx} first={tier === 0} moveOf={moveOf} />
        </div>
      </div>
      {lines.length > 0 && (
        <div className="mt-3 flex flex-col gap-1 px-1 font-sans text-[12px] sm:text-[13px] leading-snug">
          {lines.map((l) => (
            <div key={l.label} className="min-w-0">
              <span className="font-bold" style={{ color: l.color }}>{l.label}:</span> <span className="text-white/80">{l.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function SeasonFiveSection({
  trackingRows,
  scoring,
  teams,
  onSelectTeam,
  previewBadge = true,
}: {
  trackingRows: MatchPlayerStat[];
  scoring: ScoringConfig;
  teams: Team[];
  onSelectTeam?: (teamId: string, playerName?: string) => void;
  previewBadge?: boolean;
}) {
  const [tier, setTier] = useState(0);
  const data = useMemo(() => {
    const now = seasonTeams(trackingRows, scoring);
    return { now, moves: seasonMoves(trackingRows, scoring, now) };
  }, [trackingRows, scoring]);
  if (!data.now) return null;
  const moves = data.moves?.moves ?? [];
  const byKey = new Map(moves.map((m) => [k(m.teamId, m.name), m]));
  const moveOf = (p: FivePlayer) => byKey.get(k(p.teamId, p.name));
  const ctx: FiveCtx = { teams, trackingRows, scoring, onSelectTeam };
  const count = data.now.teams.length;
  const sel = Math.min(tier, count - 1);
  return (
    <section className="pt-2 pb-10">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-6">
        <h2 className="font-display font-black text-[26px] sm:text-4xl uppercase tracking-tight text-white leading-none">Teams of the Season</h2>
        {data.moves && (
          <span className="font-sans font-bold uppercase tracking-[1.5px] text-[11px] sm:text-xs text-hl-dim">nach dem {data.moves.sinceMatchday}. Spieltag</span>
        )}
        {previewBadge && (
          <span className="inline-flex items-center rounded-full border border-white/15 bg-white/[.04] px-3 py-1 font-sans font-bold uppercase tracking-[2px] text-[9.5px] text-white/55">
            Vorschau · nur Admins
          </span>
        )}
      </div>
      <div className="max-w-[760px] mx-auto">
        <div className="grid grid-cols-3 gap-1 rounded-full border border-white/10 bg-white/[.03] p-1 mb-4" role="tablist" aria-label="Team wählen">
          {data.now.teams.map((_, i) => {
            const on = i === sel;
            const { title, color } = TIERS[i];
            return (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setTier(i)}
                className={`min-w-0 truncate rounded-full px-2 py-2 sm:py-2.5 font-display font-black uppercase tracking-tight leading-none text-[15px] sm:text-[19px] transition-colors cursor-pointer ${on ? '' : 'text-white/45 hover:text-white/80'}`}
                style={on ? { color: '#0b1414', background: color, boxShadow: `0 0 24px ${color}44` } : undefined}
              >
                {title}
              </button>
            );
          })}
        </div>
        <Pitch tier={sel} team={data.now.teams[sel]} ctx={ctx} moves={moves} last={sel === count - 1} moveOf={moveOf} />
      </div>
      <div className="mt-6">
        <FiveExplain byGlove season />
      </div>
    </section>
  );
}
