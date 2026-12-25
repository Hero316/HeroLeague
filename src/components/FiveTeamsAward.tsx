import type React from 'react';
import { useState } from 'react';
import { Star } from 'lucide-react';
import type { MatchPlayerStat, Partner, PlayerCard, ScoringConfig, Team } from '../types';
import { fmtGlove, fmtNote } from '../lib/awards';
import { cardForPlayer } from '../lib/playerCards';
import type { FivePlayer, StartingFive } from '../lib/startingFive';
import FifaCard from './FifaCard';
import FiveExplain from './FiveExplain';
import FiveShareButton from './FiveShare';
import MatchdayLeaders from './MatchdayLeaders';

// ===========================================================================
// Startseite „Auszeichnungen des Spieltages": First Team und Second Team des
// Spieltages per Schalter (Start: First Team), je 2 Offensive, 2 Defensive,
// 1 Torwart auf einem kleinen Spielfeld. Karte = normale Saisonkarte, darunter
// die Spieltagsnote. Im First Team sind Spieler und Torwart des Spieltages
// markiert (goldener Rahmen mit Stern bzw. Hinweis).
// Daneben (PC rechts, Handy darunter) die Rubrik „Spieltag N" (MatchdayLeaders).
// Rechnung: lib/startingFive.ts. Liest nur.
// ===========================================================================

const GOLD = '#E9C46A';
const SILVER = '#C9D3D6';
const TEAL = '#22DFC9';

function pendingCard(keeper: boolean): PlayerCard {
  const keys = keeper ? ['STL', 'PAR', 'PAS', 'SIC'] : ['PAS', 'SCH', 'DRI', 'DEF'];
  return { role: keeper ? 'keeper' : 'field', ges: 0, tier: keeper ? 'gold' : 'hero', attrs: keys.map((k) => ({ key: k, label: k, value: 0 })) };
}

export interface FiveCtx {
  teams: Team[];
  trackingRows: MatchPlayerStat[];
  scoring: ScoringConfig;
  onSelectTeam?: (teamId: string, playerName?: string) => void;
}

export function FiveSlot({ p, ctx, first, seasonMode, extra }: { p: FivePlayer; ctx: FiveCtx; first: boolean; seasonMode: boolean; extra?: React.ReactNode }) {
  const label = p.potd ? (seasonMode ? 'Spieler der Saison' : 'Spieler des Spieltages') : seasonMode ? 'Torwart der Saison' : 'Torwart des Spieltages';
  const team = ctx.teams.find((t) => t.id === p.teamId);
  const image = team?.spielerliste?.find((x) => x.name === p.name)?.imageUrl;
  const season = cardForPlayer(p.name, p.teamId, ctx.trackingRows, ctx.scoring);
  const open = team && ctx.onSelectTeam ? () => ctx.onSelectTeam!(team.id, p.name) : undefined;
  const gold = first && (p.potd || p.kotd); // Spieler und Torwart des Spieltages
  const card = season ? (
    <FifaCard card={season.card} name={p.name} imageUrl={image} team={team} delta={season.delta} />
  ) : (
    <FifaCard card={pendingCard(p.pos === 'gk')} name={p.name} imageUrl={image} team={team} pending />
  );
  const width = 'w-[118px] sm:w-[140px] xl:w-[156px]';
  return (
    <div className="flex flex-col items-center min-w-0">
      <div className="relative">
        {gold && (
          <>
            <div
              className="absolute -inset-[4px] rounded-[28px] pointer-events-none"
              style={{ background: `linear-gradient(150deg, #FFF3C4, ${GOLD} 35%, #9C7A2B 70%, ${GOLD})`, boxShadow: `0 0 28px -2px ${GOLD}aa` }}
              aria-hidden="true"
            />
            <span
              className="absolute -top-2.5 -left-2.5 z-40 w-8 h-8 rounded-full grid place-items-center shadow-[0_6px_16px_rgba(0,0,0,.55)]"
              style={{ background: `linear-gradient(145deg, #FFF3C4, ${GOLD})` }}
              title={label}
            >
              <Star className="w-[18px] h-[18px] text-[#5A4210] fill-[#5A4210]" />
            </span>
          </>
        )}
        {open ? (
          <button type="button" onClick={open} aria-label={`${p.name} – Spielerseite öffnen`} className={`relative block ${width} cursor-pointer transition-transform duration-200 hover:-translate-y-1`}>
            {card}
          </button>
        ) : (
          <div className={`relative ${width}`}>{card}</div>
        )}
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span className="font-display font-black tabular-nums leading-none text-[22px] sm:text-[26px]" style={{ color: gold ? GOLD : TEAL }}>
          {fmtNote(p.note)}
        </span>
        <span className="font-sans font-bold uppercase tracking-[1.2px] text-[9px] sm:text-[10px] text-white/55">Note</span>
      </div>
      {p.glove !== undefined && (
        <div className="mt-0.5 font-sans font-bold tabular-nums text-[10px] sm:text-[11px] text-white/60">
          {fmtGlove(p.glove)} Handschuh-Pkt.
        </div>
      )}
      {first && (p.potd || p.kotd) && (
        <div className="mt-0.5 font-sans font-bold uppercase tracking-[1.1px] text-[8.5px] sm:text-[9.5px] text-center" style={{ color: GOLD }}>
          {label}
        </div>
      )}
      {extra}
    </div>
  );
}

function Line({ players, ctx, first, season }: { players: FivePlayer[]; ctx: FiveCtx; first: boolean; season: boolean }) {
  if (players.length === 0) return null;
  return (
    <div className="flex justify-center gap-3 sm:gap-6">
      {players.map((p) => (
        <FiveSlot key={`${p.teamId}|${p.name}`} p={p} ctx={ctx} first={first} seasonMode={season} />
      ))}
    </div>
  );
}

// Schalter First / Second Team statt beide Teams untereinander (spart am Handy
// eine ganze Bildschirmhöhe). Aussehen wie der Schalter bei „Teams of the
// Season" auf der Statistik-Seite (SeasonFiveSection). Maik, 12.12.2026.
const TIERS = [
  { title: 'First Team', color: GOLD },
  { title: 'Second Team', color: SILVER },
];

function Pitch({ five, ctx, first }: { five: StartingFive; ctx: FiveCtx; first: boolean }) {
  const team = first ? five.starters : five.bench;
  return (
    <div className="min-w-0 flex flex-col">
      <div
        className="relative flex-1 rounded-[28px] border border-white/10 overflow-hidden px-2 sm:px-5 pt-6 pb-6"
        style={{ background: 'linear-gradient(180deg, rgba(34,223,201,.10), rgba(8,26,22,.55) 55%, rgba(6,14,15,.9))' }}
      >
        <div className="absolute inset-3 sm:inset-4 rounded-[20px] border border-white/[.08] pointer-events-none" aria-hidden="true" />
        {/* Keine Mittellinie: Ohne Anstoßkreis lief sie quer hinter den Karten
            und wirkte wie eine harte Bildkante (Maik, 09.12.2026). */}
        <div className="relative flex flex-col gap-5 sm:gap-6">
          <Line players={team.off} ctx={ctx} first={first} season={!!five.season} />
          <Line players={team.def} ctx={ctx} first={first} season={!!five.season} />
          <Line players={team.gk ? [team.gk] : []} ctx={ctx} first={first} season={!!five.season} />
        </div>
      </div>
    </div>
  );
}

export default function FiveTeamsAward({
  five,
  teams,
  trackingRows,
  scoring,
  onSelectTeam,
  sponsor,
  seasonId,
}: {
  five: StartingFive;
  seasonId?: string; // gesetzt = Rubrik „Spieltag N" neben den Teams zeigen
  sponsor?: Partner;
  teams: Team[];
  trackingRows: MatchPlayerStat[];
  scoring: ScoringConfig;
  onSelectTeam?: (teamId: string, playerName?: string) => void;
}) {
  const [tier, setTier] = useState(0);
  const ctx: FiveCtx = { teams, trackingRows, scoring, onSelectTeam };
  const first = tier === 0;
  const { title, color } = TIERS[tier];
  const board = !!seasonId && !five.season;
  // Mit Rubrik: am PC zwei Spalten (Feld + Rubrik), ab 1440 px bleibt das Feld
  // mittig und die Rubrik steht rechts daneben. Am Handy alles untereinander.
  const layout = board
    ? 'max-w-[760px] lg:max-w-[1058px] min-[90rem]:max-w-none min-[90rem]:w-auto lg:grid-cols-[minmax(0,1fr)_278px] min-[90rem]:grid-cols-[278px_minmax(0,760px)_278px] min-[90rem]:justify-center min-[90rem]:-mx-[58px]'
    : 'max-w-[760px]';
  const mid = board ? 'min-[90rem]:col-start-2' : '';
  return (
    <div className="flex flex-col gap-6">
      <div className={`w-full mx-auto min-w-0 grid grid-cols-1 gap-x-5 ${layout}`}>
        <div className={`flex items-center gap-2 mb-4 min-w-0 lg:col-start-1 ${mid}`}>
          <div className="flex-1 min-w-0 grid grid-cols-2 gap-1 rounded-full border border-white/10 bg-white/[.03] p-1" role="tablist" aria-label="Team wählen">
            {TIERS.map((t, i) => {
              const on = i === tier;
              return (
                <button
                  key={t.title}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setTier(i)}
                  className={`min-w-0 truncate rounded-full px-2 py-2 sm:py-2.5 font-display font-black uppercase tracking-tight leading-none text-[15px] sm:text-[19px] transition-colors cursor-pointer ${on ? '' : 'text-white/45 hover:text-white/80'}`}
                  style={on ? { color: '#0b1414', background: t.color, boxShadow: `0 0 24px ${t.color}44` } : undefined}
                >
                  {t.title}
                </button>
              );
            })}
          </div>
          {!five.season && (
            <FiveShareButton first={first} title={title} color={color} five={five} sponsor={sponsor} teams={teams} trackingRows={trackingRows} scoring={scoring} />
          )}
        </div>
        <div className={`min-w-0 lg:col-start-1 ${mid}`}>
          <Pitch five={five} ctx={ctx} first={first} />
        </div>
        {board && <MatchdayLeaders seasonId={seasonId!} matchday={five.matchday} ctx={ctx} className="mt-5 lg:mt-0 lg:self-start lg:col-start-2 min-[90rem]:col-start-3" />}
      </div>
      <FiveExplain byGlove={five.keeperByGlove} season={!!five.season} />
    </div>
  );
}
