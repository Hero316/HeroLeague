import type React from 'react';
import { Star } from 'lucide-react';
import type { MatchPlayerStat, Partner, PlayerCard, ScoringConfig, Team } from '../types';
import { fmtGlove, fmtNote } from '../lib/awards';
import { cardForPlayer } from '../lib/playerCards';
import type { FivePlayer, StartingFive } from '../lib/startingFive';
import FifaCard from './FifaCard';
import FiveExplain from './FiveExplain';
import FiveShareButton from './FiveShare';

// ===========================================================================
// Startseite „Auszeichnungen des Spieltages": First Team und Second Team des
// Spieltages nebeneinander (Handy: untereinander), je 2 Offensive, 2 Defensive,
// 1 Torwart auf einem kleinen Spielfeld. Karte = normale Saisonkarte, darunter
// die Spieltagsnote. Im First Team sind Spieler und Torwart des Spieltages
// markiert (goldener Rahmen mit Stern bzw. Hinweis).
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

function Pitch({ title, color, five, ctx, first, sponsor }: { title: string; color: string; five: StartingFive; ctx: FiveCtx; first: boolean; sponsor?: Partner }) {
  const team = first ? five.starters : five.bench;
  return (
    <div className="min-w-0 flex flex-col">
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
        <h3
          className="text-center font-display font-black uppercase leading-none tracking-tight text-[24px] sm:text-[30px] xl:text-[34px]"
          style={{ color, textShadow: `0 0 30px ${color}44` }}
        >
          {title}
        </h3>
        {!five.season && <FiveShareButton first={first} title={title} color={color} five={five} sponsor={sponsor} teams={ctx.teams} trackingRows={ctx.trackingRows} scoring={ctx.scoring} />}
      </div>
      <div
        className="relative mt-4 flex-1 rounded-[28px] border border-white/10 overflow-hidden px-2 sm:px-5 pt-6 pb-6"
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
}: {
  five: StartingFive;
  sponsor?: Partner;
  teams: Team[];
  trackingRows: MatchPlayerStat[];
  scoring: ScoringConfig;
  onSelectTeam?: (teamId: string, playerName?: string) => void;
}) {
  const ctx: FiveCtx = { teams, trackingRows, scoring, onSelectTeam };
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-6 xl:gap-10 items-stretch">
        <Pitch title="First Team" color={GOLD} five={five} ctx={ctx} first sponsor={sponsor} />
        <Pitch title="Second Team" color={SILVER} five={five} ctx={ctx} first={false} sponsor={sponsor} />
      </div>
      <FiveExplain byGlove={five.keeperByGlove} season={!!five.season} />
    </div>
  );
}
