import { useMemo } from 'react';
import { assistRanking, pointsRanking, scorerRanking, type ScorerEntry } from '../lib/trackingAwards';
import { leagueDayKey } from '../lib/stats';
import { TeamCrest } from './ui';
import type { FiveCtx } from './FiveTeamsAward';

// ===========================================================================
// Kleine Rubrik „Spieltag N" neben First und Second Team (Startseite):
// Torschützenkönig, meiste Assists und Scorer dieses Spieltages. Gleichstand:
// Tore → Vorlagen, Vorlagen → Tore, Scorer → Tore (lib/trackingAwards.ts).
// Nur der Torschützenkönig ist golden. Liest nur.
// ===========================================================================

const GOLD = '#E9C46A';

export default function MatchdayLeaders({ seasonId, matchday, ctx, className = '' }: { seasonId: string; matchday: number; ctx: FiveCtx; className?: string }) {
  const { trackingRows, scoring, teams, onSelectTeam } = ctx;
  const entries = useMemo(() => {
    const key = leagueDayKey(seasonId, matchday);
    const day = trackingRows.filter((r) => r.dayKey === key);
    const list: { label: string; e?: ScorerEntry; value: (e: ScorerEntry) => number; king?: boolean }[] = [
      { label: 'Torschützenkönig', e: scorerRanking(day, scoring)[0], value: (e) => e.goals, king: true },
      { label: 'Meiste Assists', e: assistRanking(day, scoring)[0], value: (e) => e.assists },
      { label: 'Scorer (Tore + Assists)', e: pointsRanking(day, scoring)[0], value: (e) => e.goals + e.assists },
    ];
    return list.flatMap(({ label, e, value, king }) => (e ? [{ label, name: e.playerName, teamId: e.teamId, value: value(e), king }] : []));
  }, [trackingRows, scoring, seasonId, matchday]);

  if (entries.length === 0) return null;
  return (
    <section
      aria-label={`Spieltag ${matchday}`}
      className={`min-w-0 rounded-[28px] border border-white/10 px-5 pt-5 pb-2 text-left ${className}`}
      style={{ background: 'linear-gradient(180deg, rgba(10,30,30,.9), rgba(7,17,18,.94))' }}
    >
      <h3 className="font-display font-black uppercase tracking-tight leading-none text-white text-[26px] pb-4">Spieltag {matchday}</h3>
      {entries.map(({ label, name, teamId, value, king }) => {
        const team = teams.find((t) => t.id === teamId);
        const row = (
          <>
            <TeamCrest name={team?.name ?? name} shortName={team?.shortName} color={team?.logoColor ?? ''} logoUrl={team?.logoUrl} size="md" />
            <span className="flex-1 min-w-0 flex flex-col">
              <span className="font-sans font-semibold text-[12px] leading-tight text-white/65" style={king ? { color: GOLD } : undefined}>
                {label}
              </span>
              <span className="font-sans font-bold text-[16px] leading-snug text-white truncate">{name}</span>
              {team && <span className="font-sans text-[12px] leading-tight text-white/65 truncate">{team.name}</span>}
            </span>
            <span className="shrink-0 font-display font-black tabular-nums leading-none text-[33px]" style={{ color: king ? GOLD : '#fff' }}>
              {value}
            </span>
          </>
        );
        const cls = 'w-full flex items-center gap-3 py-3.5 border-t border-white/[.08] text-left';
        return team && onSelectTeam ? (
          <button
            key={label}
            type="button"
            onClick={() => onSelectTeam(team.id, name)}
            aria-label={`${label}: ${name}, ${value} – Spielerseite öffnen`}
            className={`${cls} cursor-pointer transition-opacity duration-150 hover:opacity-80 active:opacity-60`}
          >
            {row}
          </button>
        ) : (
          <div key={label} className={cls}>
            {row}
          </div>
        );
      })}
    </section>
  );
}
