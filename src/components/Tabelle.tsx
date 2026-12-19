import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Team, Match, Standing } from '../types';
import { calculateStandings, rankChanges } from '../lib/standings';
import { TeamCrest, FormPill } from './ui';
import { useSettledList } from './anim';

interface TabelleProps {
  teams: Team[];
  matches: Match[];
  seasonLabel?: string;
  onSelectTeam?: (teamId: string) => void;
  onOpenMatch?: (matchId: string) => void; // Klick auf ein Form-Kästchen öffnet den Spielbericht
  compact?: boolean; // kompakte Variante für die Home-Karte (ohne Zonen-Balken/Legende)
}

// Ligatabelle im Glas-Karten-Design mit Zonen-Markierung und Form-Pillen.
// Mobil: weniger Spalten, volle Vereinsnamen dürfen zweizeilig umbrechen (kein Abschneiden).
export default function Tabelle({ teams, matches, seasonLabel, onSelectTeam, onOpenMatch, compact = false }: TabelleProps) {
  const standings: Standing[] = React.useMemo(() => calculateStandings(teams, matches), [teams, matches]);
  const teamsById = React.useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  // Plätze gewonnen/verloren gegenüber dem Ende des letzten Spieltags.
  const moves = React.useMemo(() => rankChanges(teams, matches), [teams, matches]);

  // Einsortier-Animation: startet alphabetisch und rutscht in die echte Tabelle.
  const { ref: listRef, items: displayStandings } = useSettledList(standings, (s) => s.teamName);

  // Abstiegszone = letzte 3 (bei 12 Teams: Platz 10–12; nur bei genug Teams).
  const relegationStart = standings.length >= 6 ? standings.length - 3 : Number.POSITIVE_INFINITY;

  const rankColors: Record<number, string> = { 1: '#E9C46A', 2: '#DDE3DF', 3: '#D59A68' };

  // Spaltenraster: kompakt = #, Club, SP, (TORE ab sm), TD, PKT
  // voll = mobil wie kompakt (+ Zonen-Balken), ab md zusätzlich S/U/N + TORE, ab xl Form
  // (Form-Spalte 126px = 5 Kästchen à 22px + 4 Lücken, sonst rutschen sie unter die Punkte)
  const gridCols = compact
    ? 'grid-cols-[42px_minmax(0,1fr)_26px_36px_38px] sm:grid-cols-[50px_minmax(0,1fr)_34px_56px_42px_46px]'
    : 'grid-cols-[46px_minmax(0,1fr)_26px_36px_40px] sm:grid-cols-[60px_minmax(0,1fr)_36px_60px_46px_50px] lg:grid-cols-[66px_minmax(0,1fr)_36px_32px_32px_32px_62px_48px_52px] xl:grid-cols-[66px_minmax(0,1fr)_36px_32px_32px_32px_62px_48px_52px_126px]';

  // Sichtbarkeit der Zusatzspalten je Variante
  const goalsCls = compact ? 'hidden sm:block' : 'hidden sm:block lg:block';
  const sunCls = compact ? 'hidden' : 'hidden lg:block';
  const formCls = compact ? 'hidden' : 'hidden xl:flex';

  if (standings.length === 0) {
    return (
      <div className="hl-card p-8 text-center text-hl-mute font-sans text-sm">
        Noch keine Vereine angelegt.
      </div>
    );
  }

  return (
    <div ref={listRef} className={compact ? '' : 'hl-card px-2.5 sm:px-[22px] py-3 sm:pt-3 sm:pb-[18px] hl-cascade-soft'}>
      {/* Kopfzeile */}
      <div
        className={`grid ${gridCols} gap-1.5 sm:gap-2 px-1.5 sm:px-2.5 pt-3 pb-3 border-b border-white/[.08] font-sans font-bold text-[10px] sm:text-[11px] ${compact ? '' : 'lg:text-xs'} tracking-wider text-hl-faint`}
      >
        <span>#</span>
        <span>CLUB</span>
        <span className="text-center">SP</span>
        <span className={`text-center ${sunCls}`}>S</span>
        <span className={`text-center ${sunCls}`}>U</span>
        <span className={`text-center ${sunCls}`}>N</span>
        <span className={`text-center ${goalsCls}`}>TORE</span>
        <span className="text-center">TD</span>
        <span className="text-center">PKT</span>
        <span className={`text-right ${formCls === 'hidden' ? 'hidden' : 'hidden xl:block'}`}>FORM</span>
      </div>

      {displayStandings.map((standing, index) => {
        const rank = index + 1;
        const isReleg = rank > relegationStart;

        return (
          // Zeile als div (role=button) statt <button>, weil die Form-Kästchen darin selbst
          // anklickbar sind (Spielbericht) – Buttons dürfen nicht in Buttons stecken.
          <motion.div
            layout="position"
            transition={{ type: 'spring', stiffness: 240, damping: 32 }}
            key={standing.teamId}
            role={onSelectTeam ? 'button' : undefined}
            tabIndex={onSelectTeam ? 0 : undefined}
            onClick={onSelectTeam ? () => onSelectTeam(standing.teamId) : undefined}
            onKeyDown={
              onSelectTeam
                ? (e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onSelectTeam(standing.teamId);
                    }
                  }
                : undefined
            }
            title={onSelectTeam ? `${standing.teamName} – Vereinsseite öffnen` : undefined}
            className={`grid ${gridCols} gap-1.5 sm:gap-2 items-center w-full text-left px-1.5 sm:px-2.5 py-[9px] rounded-[11px] border-b border-white/[.04] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent-light ${
              onSelectTeam ? 'cursor-pointer hover:bg-white/5' : ''
            } ${
              rank === 1
                ? 'bg-[rgba(233,196,106,.10)]'
                : isReleg
                ? 'bg-[rgba(255,84,66,.07)]'
                : ''
            }`}
          >
            {/* Rang: große Zahl (Top 3 in Gold/Silber/Bronze, Abstieg rot), daneben
                klein die Veränderung gegenüber dem letzten Spieltag. */}
            <span className="flex items-end gap-[3px] min-w-0">
              <span
                className={`font-display font-black tabular-nums leading-[.85] ${
                  compact ? 'text-[22px] sm:text-[26px]' : 'text-[26px] sm:text-[32px] lg:text-[36px]'
                } ${rankColors[rank] ? '' : isReleg ? 'text-hl-red-soft' : 'text-white/85'}`}
                style={rankColors[rank] ? { color: rankColors[rank] } : undefined}
              >
                {rank}
              </span>
              <RankMove move={moves[standing.teamId]} />
            </span>

            {/* Verein: voller Name, darf mobil zweizeilig umbrechen.
                Form kompakt darunter, wo keine eigene Form-Spalte sichtbar ist (mobil + Home-Karte). */}
            <span className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <TeamCrest
                name={standing.teamName}
                shortName={standing.shortName}
                color={standing.logoColor}
                logoUrl={standing.logoUrl}
                size="md"
              />
              <span className="flex flex-col gap-1 min-w-0">
                <span className={`font-sans font-bold ${compact ? 'text-[13.5px] sm:text-[15px]' : 'text-[15px] sm:text-[17px] lg:text-lg'} text-white leading-tight break-words`}>
                  {standing.teamName}
                </span>
                {standing.form.length > 0 && (
                  <span className={compact ? 'flex' : 'flex xl:hidden'}>
                    <FormStrip standing={standing} size="sm" align="start" teamsById={teamsById} onOpenMatch={onOpenMatch} />
                  </span>
                )}
              </span>
            </span>

            <span className="text-center font-sans text-[13.5px] sm:text-[15px] lg:text-base text-hl-mute">
              {standing.played}
            </span>
            <span className={`text-center font-sans text-[13.5px] sm:text-[15px] lg:text-base text-hl-mute ${sunCls}`}>{standing.won}</span>
            <span className={`text-center font-sans text-[13.5px] sm:text-[15px] lg:text-base text-hl-mute ${sunCls}`}>{standing.drawn}</span>
            <span className={`text-center font-sans text-[13.5px] sm:text-[15px] lg:text-base text-hl-mute ${sunCls}`}>{standing.lost}</span>
            <span className={`text-center font-sans text-[13.5px] sm:text-[15px] lg:text-base text-hl-soft ${goalsCls}`}>
              {standing.goalsFor}:{standing.goalsAgainst}
            </span>
            <span
              className={`text-center font-sans font-bold text-[13.5px] sm:text-[15px] lg:text-base ${
                standing.goalDifference > 0
                  ? 'text-hl-green-soft'
                  : standing.goalDifference < 0
                  ? 'text-hl-red-soft'
                  : 'text-hl-dim'
              }`}
            >
              {standing.goalDifference > 0 ? '+' : ''}{standing.goalDifference}
            </span>
            <span className={`text-center font-display font-black text-white ${compact ? 'text-lg sm:text-xl' : 'text-xl sm:text-2xl lg:text-[26px]'}`}>
              {standing.points}
            </span>
            <span className={`justify-end ${formCls}`}>
              <FormStrip standing={standing} size="md" align="end" teamsById={teamsById} onOpenMatch={onOpenMatch} />
            </span>
          </motion.div>
        );
      })}

      {/* Fußzeile */}
      {compact ? (
        <div className="pt-4 px-1.5 sm:px-2.5 font-sans font-semibold text-[10px] sm:text-[11px] lg:text-xs tracking-wider text-hl-faint">
          SORTIERUNG: 1. PUNKTE · 2. TORDIFFERENZ · 3. DIREKTER VERGLEICH · 4. ERZIELTE TORE
        </div>
      ) : (
        <div className="flex flex-wrap gap-3 sm:gap-5 items-center pt-[18px] px-1.5 sm:px-2.5 pb-1 font-sans font-semibold text-[10.5px] sm:text-xs lg:text-[13px] tracking-[.5px] text-hl-dim">
          {Number.isFinite(relegationStart) && (
            <span className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-[3px] bg-hl-red" />
              Abstiegszone ({relegationStart + 1}–{standings.length})
            </span>
          )}
          <span className="sm:ml-auto">
            SORTIERUNG: 1. PUNKTE · 2. TORDIFFERENZ · 3. DIREKTER VERGLEICH · 4. ERZIELTE TORE
            {seasonLabel ? ` · ${seasonLabel}` : ''}
          </span>
        </div>
      )}
    </div>
  );
}

// Kleiner Pfeil + Anzahl Plätze neben der Platzierung (nichts bei unverändert).
function RankMove({ move }: { move?: number }) {
  if (!move) return null;
  const up = move > 0;
  return (
    <span
      className={`shrink-0 inline-flex items-center font-sans font-bold leading-none text-[9.5px] sm:text-[11px] pb-[2px] ${up ? 'text-hl-green-soft' : 'text-hl-red-soft'}`}
      title={`${Math.abs(move)} ${Math.abs(move) === 1 ? 'Platz' : 'Plätze'} ${up ? 'gewonnen' : 'verloren'} seit dem letzten Spieltag`}
    >
      <span className="text-[7px] sm:text-[8px] mr-[1px]">{up ? '▲' : '▼'}</span>
      {Math.abs(move)}
    </span>
  );
}

// Form-Leiste: die letzten 5 Spiele als S/U/N-Kästchen. Mit der Maus über ein Kästchen
// öffnet sich darüber eine Blase mit Ergebnis und Gegner; ein Klick führt in den
// Spielbericht (Maik, 19.12.2026). Am Handy (kein Hover) führt das Antippen direkt ins Spiel.
const PILL_PX = { sm: 15, md: 22 } as const;
const PILL_GAP = 4; // gap-1
const BUBBLE_EDGE = 10; // so weit ragt die Blase seitlich über die Leiste hinaus
const BUBBLE_BG = '#101d1e';

function FormStrip({
  standing,
  size,
  align,
  teamsById,
  onOpenMatch,
}: {
  standing: Standing;
  size: 'sm' | 'md';
  align: 'start' | 'end';
  teamsById: Map<string, Team>;
  onOpenMatch?: (matchId: string) => void;
}) {
  const [active, setActive] = React.useState<number | null>(null);
  const reduce = useReducedMotion();
  const entries = standing.formMatches ?? [];

  // Ohne Spieldaten (alte Aufrufer): wie bisher nur die Kästchen.
  if (entries.length === 0) {
    return (
      <span className="inline-flex gap-1">
        {standing.form.map((res, i) => (
          <FormPill key={i} result={res} size={size} />
        ))}
      </span>
    );
  }

  const cur = active !== null ? entries[active] : undefined;
  const pill = PILL_PX[size];
  const fromEdge =
    active === null
      ? 0
      : (align === 'end' ? entries.length - 1 - active : active) * (pill + PILL_GAP) + pill / 2;
  const arrowAt = fromEdge + BUBBLE_EDGE; // Mitte des Pfeils, gemessen von der Blasenkante
  const side = align === 'end' ? 'right' : 'left';
  const labels = { W: 'Sieg', D: 'Unentschieden', L: 'Niederlage' } as const;

  return (
    // title="" unterdrückt den Browser-Tooltip der Zeile („Vereinsseite öffnen") über den Kästchen.
    <span className="relative inline-flex gap-1" title="" onPointerLeave={() => setActive(null)}>
      {entries.map((e, i) => {
        const home = teamsById.get(e.homeTeamId)?.name ?? '?';
        const away = teamsById.get(e.awayTeamId)?.name ?? '?';
        const label = `${labels[e.result]}: ${home} ${e.homeScore}:${e.awayScore} ${away}`;
        const pillEl = <FormPill result={e.result} size={size} bare />;
        if (!onOpenMatch) {
          return (
            <span
              key={e.matchId}
              aria-label={label}
              onPointerEnter={(ev) => ev.pointerType === 'mouse' && setActive(i)}
            >
              {pillEl}
            </span>
          );
        }
        return (
          <button
            key={e.matchId}
            type="button"
            aria-label={`${label} – Spielbericht öffnen`}
            onPointerEnter={(ev) => ev.pointerType === 'mouse' && setActive(i)}
            onFocus={(ev) => ev.currentTarget.matches(':focus-visible') && setActive(i)}
            onBlur={() => setActive(null)}
            onKeyDown={(ev) => ev.stopPropagation()}
            onClick={(ev) => {
              ev.stopPropagation();
              onOpenMatch(e.matchId);
            }}
            className="block rounded-md cursor-pointer transition-transform duration-150 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.12] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent-light motion-reduce:transition-none motion-reduce:hover:scale-100"
          >
            {pillEl}
          </button>
        );
      })}

      <AnimatePresence>
        {cur && (
          <motion.span
            key="blase"
            role="tooltip"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.55, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, scale: 0.85, y: 4, transition: { duration: 0.12 } }}
            transition={reduce ? { duration: 0.12 } : { type: 'spring', stiffness: 520, damping: 30, mass: 0.7 }}
            style={{
              [side]: -BUBBLE_EDGE,
              transformOrigin: `${align === 'end' ? `calc(100% - ${arrowAt}px)` : `${arrowAt}px`} 100%`,
            }}
            className="pointer-events-none absolute bottom-full mb-2.5 z-50 block"
          >
            <span
              className="relative block rounded-[14px] border border-white/10 px-3 py-2.5 shadow-[0_16px_40px_rgba(0,0,0,.55)] whitespace-nowrap"
              style={{ background: BUBBLE_BG }}
            >
              <span className="block text-center font-sans font-bold text-[10px] tracking-[1.6px] uppercase text-hl-dim mb-1.5">
                Spieltag {cur.matchday}
              </span>
              <span className="flex items-center gap-2.5">
                <BubbleTeam team={teamsById.get(cur.homeTeamId)} own={cur.homeTeamId === standing.teamId} />
                <span className="font-display font-black text-[22px] leading-none tabular-nums text-white">
                  {cur.homeScore}:{cur.awayScore}
                </span>
                <BubbleTeam team={teamsById.get(cur.awayTeamId)} own={cur.awayTeamId === standing.teamId} reverse />
              </span>
              <span
                aria-hidden
                className="absolute -bottom-[5px] w-2.5 h-2.5 rotate-45 border-r border-b border-white/10 transition-[left,right] duration-150 motion-reduce:transition-none"
                style={{ background: BUBBLE_BG, [side]: arrowAt - 5 }}
              />
            </span>
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

function BubbleTeam({ team, own, reverse = false }: { team?: Team; own: boolean; reverse?: boolean }) {
  const crest = (
    <TeamCrest
      name={team?.name ?? '?'}
      shortName={team?.shortName}
      color={team?.logoColor ?? '#22DFC9'}
      logoUrl={team?.logoUrl}
      size="sm"
    />
  );
  const name = (
    <span className={`font-sans font-bold text-[13px] ${own ? 'text-white' : 'text-hl-mute'}`}>{team?.name ?? '?'}</span>
  );
  return (
    <span className="flex items-center gap-1.5">
      {reverse ? (
        <>
          {name}
          {crest}
        </>
      ) : (
        <>
          {crest}
          {name}
        </>
      )}
    </span>
  );
}
