import { useState } from 'react';
import { Share2, Star } from 'lucide-react';
import type { MatchPlayerStat, Partner, PlayerCard, ScoringConfig, Team } from '../types';
import { fmtNote } from '../lib/awards';
import { cardForPlayer } from '../lib/playerCards';
import type { FivePlayer, StartingFive } from '../lib/startingFive';
import FifaCard from './FifaCard';
import { ShareSheet } from './ShareCard';

// ===========================================================================
// Teilen-Knopf für First bzw. Second Team: öffnet die Story-Vorlage (9:16, mit
// Hero-League-Wasserzeichen) mit genau diesem Team – 2 Offensive, 2 Defensive,
// Torwart, je mit Spieltagsnote – und erzeugt daraus ein Bild zum Teilen/Speichern.
// ===========================================================================

const GOLD = '#E9C46A';
const TEAL = '#22DFC9';

function pendingCard(keeper: boolean): PlayerCard {
  const keys = keeper ? ['STL', 'PAR', 'PAS', 'SIC'] : ['PAS', 'SCH', 'DRI', 'DEF'];
  return { role: keeper ? 'keeper' : 'field', ges: 0, tier: keeper ? 'gold' : 'hero', attrs: keys.map((k) => ({ key: k, label: k, value: 0 })) };
}

interface Data {
  teams: Team[];
  trackingRows: MatchPlayerStat[];
  scoring: ScoringConfig;
}

function StoryPlayer({ p, data, first }: { p: FivePlayer; data: Data; first: boolean }) {
  const team = data.teams.find((t) => t.id === p.teamId);
  const image = team?.spielerliste?.find((x) => x.name === p.name)?.imageUrl;
  const season = cardForPlayer(p.name, p.teamId, data.trackingRows, data.scoring);
  const gold = first && (p.potd || p.kotd);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 88 }}>
      <div style={{ position: 'relative', width: 88 }}>
        {gold && (
          <>
            <div
              style={{ position: 'absolute', inset: -3, borderRadius: 16, background: `linear-gradient(150deg, #FFF3C4, ${GOLD} 35%, #9C7A2B 70%, ${GOLD})` }}
              aria-hidden="true"
            />
            <span
              style={{ position: 'absolute', top: -7, left: -7, zIndex: 40, width: 20, height: 20, borderRadius: 999, display: 'grid', placeItems: 'center', background: `linear-gradient(145deg, #FFF3C4, ${GOLD})` }}
            >
              <Star style={{ width: 11, height: 11, color: '#5A4210', fill: '#5A4210' }} />
            </span>
          </>
        )}
        <div style={{ position: 'relative' }}>
          {season ? (
            <FifaCard card={season.card} name={p.name} imageUrl={image} team={team} delta={season.delta} className="rounded-[14px]!" />
          ) : (
            <FifaCard card={pendingCard(p.pos === 'gk')} name={p.name} imageUrl={image} team={team} pending className="rounded-[14px]!" />
          )}
        </div>
      </div>
      <div style={{ marginTop: 5, display: 'flex', alignItems: 'baseline', gap: 4 }}>
        <span className="font-display" style={{ fontWeight: 900, fontSize: 17, lineHeight: 1, color: gold ? GOLD : TEAL }}>
          {fmtNote(p.note)}
        </span>
        <span style={{ fontWeight: 700, fontSize: 7, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'rgba(255,255,255,.55)' }}>Note</span>
      </div>
      {first && (p.potd || p.kotd) && (
        <div style={{ marginTop: 2, fontWeight: 700, fontSize: 6.5, letterSpacing: '0.1em', textTransform: 'uppercase', color: GOLD, textAlign: 'center', whiteSpace: 'nowrap' }}>
          {p.potd ? 'Spieler des Spieltages' : 'Torwart des Spieltages'}
        </div>
      )}
    </div>
  );
}

function Line({ players, data, first }: { players: FivePlayer[]; data: Data; first: boolean }) {
  if (players.length === 0) return null;
  return (
    <div style={{ display: 'flex', justifyContent: 'center', gap: 14 }}>
      {players.map((p) => (
        <StoryPlayer key={`${p.teamId}|${p.name}`} p={p} data={data} first={first} />
      ))}
    </div>
  );
}

export default function FiveShareButton({
  first,
  title,
  color,
  five,
  sponsor,
  teams,
  trackingRows,
  scoring,
  withTitle = false,
}: {
  withTitle?: boolean; // Knopf-Text „First Team teilen" statt nur „Teilen"
  first: boolean;
  title: string;
  color: string;
  five: StartingFive;
  sponsor?: Partner;
  teams: Team[];
  trackingRows: MatchPlayerStat[];
  scoring: ScoringConfig;
}) {
  const [open, setOpen] = useState(false);
  const team = first ? five.starters : five.bench;
  const data: Data = { teams, trackingRows, scoring };
  const slug = title.toLowerCase().replace(/\s+/g, '-');
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${title} teilen`}
        className="shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 font-sans font-bold uppercase tracking-[1.2px] text-[10px] sm:text-[11px] cursor-pointer transition-colors hover:bg-white/[.08]"
        style={{ color, borderColor: `${color}55`, background: 'rgba(255,255,255,.03)' }}
      >
        <Share2 className="w-3.5 h-3.5 shrink-0" />
        {withTitle ? `${title} teilen` : 'Teilen'}
      </button>
      <ShareSheet
        open={open}
        onClose={() => setOpen(false)}
        accent={first ? GOLD : TEAL}
        filename={`hero-league-${slug}-spieltag-${five.matchday}.png`}
        shareText={`${title} des ${five.matchday}. Spieltages – Hero League ⚽ hero-league.de`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
          <div style={{ fontWeight: 700, fontSize: 8, letterSpacing: '0.22em', textTransform: 'uppercase', color: 'rgba(255,255,255,.6)' }}>
            Auszeichnungen des Spieltages
          </div>
          <div className="font-display" style={{ marginTop: 6, fontWeight: 900, fontSize: 30, lineHeight: 1, textTransform: 'uppercase', color }}>
            {title}
          </div>
          <div className="font-display" style={{ marginTop: 5, fontWeight: 900, fontSize: 14, lineHeight: 1, textTransform: 'uppercase', color: '#fff' }}>
            {five.matchday}. Spieltag
          </div>
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
            <Line players={team.off} data={data} first={first} />
            <Line players={team.def} data={data} first={first} />
            <Line players={team.gk ? [team.gk] : []} data={data} first={first} />
          </div>
          {sponsor?.logoUrl && (
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
              <span style={{ fontWeight: 700, fontSize: 6.5, letterSpacing: '0.22em', textTransform: 'uppercase', color: 'rgba(255,255,255,.6)' }}>präsentiert von</span>
              <span style={{ display: 'inline-flex', borderRadius: 8, background: '#fff', padding: '4px 8px' }}>
                <img src={sponsor.logoUrl} alt={sponsor.name || 'Sponsor'} crossOrigin="anonymous" style={{ height: 16, width: 'auto', display: 'block' }} />
              </span>
            </div>
          )}
        </div>
      </ShareSheet>
    </>
  );
}
