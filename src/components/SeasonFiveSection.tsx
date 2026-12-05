import { useMemo } from 'react';
import type { MatchPlayerStat, ScoringConfig, Team } from '../types';
import { seasonFive } from '../lib/startingFive';
import FiveTeamsAward from './FiveTeamsAward';

// ===========================================================================
// „Team of the Season" oben auf der Statistik-Seite (vorerst nur Admins):
// First + Second Team wie bei den Auszeichnungen des Spieltages, aber über
// alle getrackten Spieltage gerechnet. Rechnung: lib/startingFive.ts → seasonFive.
// Liest nur.
// ===========================================================================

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
  const five = useMemo(() => seasonFive(trackingRows, scoring), [trackingRows, scoring]);
  if (!five) return null;
  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-5">
        <h2 className="font-display font-black text-[26px] sm:text-4xl uppercase tracking-tight text-white leading-none">Team of the Season</h2>
        {previewBadge && (
          <span className="inline-flex items-center rounded-full border border-white/15 bg-white/[.04] px-3 py-1 font-sans font-bold uppercase tracking-[2px] text-[9.5px] text-white/55">
            Vorschau · nur Admins
          </span>
        )}
      </div>
      <FiveTeamsAward five={five} teams={teams} trackingRows={trackingRows} scoring={scoring} onSelectTeam={onSelectTeam} />
    </section>
  );
}
