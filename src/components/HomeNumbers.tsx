import { useMemo } from 'react';
import type { Match, Team } from '../types';
import { CountUp, Reveal } from './anim';
import { TeamCrest } from './ui';

// ===========================================================================
// Startseite „Wer sind wir": Teams, Spiele und Tore der laufenden Season als
// große Anzeigetafel, darunter alle Wappen (führen zur Vereinsseite). Die
// Zahlen kommen immer live aus den Ergebnissen, nichts ist fest eingetragen.
// ===========================================================================

interface Props {
  teams: Team[];
  matches: Match[];
  onSelectTeam: (teamId: string) => void;
}

export default function HomeNumbers({ teams, matches, onSelectTeam }: Props) {
  const { games, goals } = useMemo(() => {
    const done = matches.filter((m) => m.status === 'beendet' && m.homeScore !== null && m.awayScore !== null);
    return { games: done.length, goals: done.reduce((sum, m) => sum + (m.homeScore ?? 0) + (m.awayScore ?? 0), 0) };
  }, [matches]);

  if (teams.length === 0 || games === 0) return null;
  const rows = [
    { value: teams.length, label: 'Teams' },
    { value: games, label: 'Spiele' },
    { value: goals, label: 'Tore' },
  ];

  return (
    <section className="relative max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 pt-14 sm:pt-24 pb-10 sm:pb-16">
      <Reveal y={34}>
        <h2 className="flex flex-col lg:flex-row lg:justify-between font-display font-black uppercase leading-[.9] tracking-[-.012em] text-[clamp(58px,17vw,120px)] lg:text-[clamp(72px,8.2vw,150px)]">
          {rows.map((r) => (
            <span key={r.label} className="block whitespace-nowrap">
              <CountUp value={r.value} className="tabular-nums text-white" />{' '}
              <span className="text-brand-accent-light">{r.label}</span>
            </span>
          ))}
        </h2>
      </Reveal>
      <Reveal y={26} delay={0.1}>
        <div className="mt-10 sm:mt-14 grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-x-3 gap-y-6 justify-items-center items-center">
          {teams.map((t) => (
            <TeamCrest key={t.id} name={t.name} shortName={t.shortName} color={t.logoColor} logoUrl={t.logoUrl} size="xl" onSelect={() => onSelectTeam(t.id)} />
          ))}
        </div>
      </Reveal>
    </section>
  );
}
