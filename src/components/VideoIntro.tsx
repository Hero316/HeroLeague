import { useEffect, useRef, type CSSProperties } from 'react';
import type { Team } from '../types';
import type { IntroDuel } from '../lib/introDuel';
import { readable, useLogoBox } from './ui';

// Intro vor jedem Spiel-Video: läuft nach dem Klick auf Play und lässt sich nicht
// überspringen. Darunter lädt schon das Spiel. MatchVideo setzt `leave`, sobald es
// läuft; dann blendet die Intro aus und ruft onDone auf.
// Baut sich aus dem Spielplan selbst (Maik, 25./26.12.2026): beide Logos ohne Namen,
// dazwischen das letzte Aufeinandertreffen, unten der Partner. Bewusst ruhig, ohne
// Effekte (Maik: aufeinanderprallende Logos und Scheinwerfer wirken „kindisch“).
// Das Aussehen steht in index.css (hl-vi-…), alle Maße in cqw = Breite des Players.

export const INTRO_MS = 5000;
const OUT_MS = 500;

export type IntroSponsor = { name: string; logo: string; logoAlt: string };

// Logo wie im Stream-Overlay und im Studio (src/lib/studio.ts, Partner „dvag“).
export const INTRO_SPONSOR: IntroSponsor | null = {
  name: 'DVAG Florian Hinterheller',
  logo: '/assets/partners/dvag-mark-white.png',
  logoAlt: 'DVAG',
};

// Logo wie TeamLogoImg auf den sichtbaren Inhalt zugeschnitten (beide gleich groß),
// darüber läuft einmal ein Lichtschimmer, der genau die Form des Logos hat.
function Crest({ team, side }: { team?: Team; side: 'l' | 'r' }) {
  const box = useLogoBox(team?.logoUrl ?? '');
  if (!team?.logoUrl) {
    return <div className={`hl-vi-crest hl-vi-${side} hl-vi-icon`}><span className="hl-vi-logo">{team?.logoIcon || '⚽'}</span></div>;
  }
  let pos: CSSProperties = { inset: 0, width: '100%', height: '100%' };
  if (box) {
    const wide = box.ratio >= 1;
    const w = wide ? 100 / box.w : (100 / box.h) * box.ar;
    const h = wide ? 100 / box.w / box.ar : 100 / box.h;
    pos = { width: `${w}%`, height: `${h}%`, left: `${(100 - box.w * w) / 2 - box.x * w}%`, top: `${(100 - box.h * h) / 2 - box.y * h}%` };
  }
  const mask = `url("${team.logoUrl}") center / contain no-repeat`;
  return (
    <div className={`hl-vi-crest hl-vi-${side}`}>
      <div className="hl-vi-logo">
        <img src={team.logoUrl} alt="" draggable={false} referrerPolicy="no-referrer" className="absolute max-w-none object-contain" style={pos} />
        <span className="hl-vi-sheen absolute" style={{ ...pos, WebkitMask: mask, mask }} />
      </div>
    </div>
  );
}

function Middle({ duel }: { duel: IntroDuel | null }) {
  if (!duel) return <div className="hl-vi-duel hl-vi-mid"><strong>VS</strong></div>;
  if (duel.kind === 'letztes') {
    return (
      <div className="hl-vi-duel">
        <small>Letztes<br />Aufeinandertreffen:</small>
        <em>Spieltag {duel.matchday}</em>
        <strong>{duel.score}</strong>
      </div>
    );
  }
  if (duel.kind === 'plaetze') {
    return (
      <div className="hl-vi-duel hl-vi-rank">
        <small>Erstes<br />Aufeinandertreffen:</small>
        <strong>#{duel.home} gegen #{duel.away}</strong>
      </div>
    );
  }
  return (
    <div className="hl-vi-duel hl-vi-first">
      <small>Spieltag {duel.matchday}</small>
      <strong>Erstes<br />Aufeinandertreffen</strong>
    </div>
  );
}

export default function VideoIntro({
  home,
  away,
  duel,
  leave,
  onDone,
  sponsor = INTRO_SPONSOR,
}: {
  home?: Team;
  away?: Team;
  duel: IntroDuel | null;
  leave: boolean;
  onDone: () => void;
  sponsor?: IntroSponsor | null;
}) {
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (!leave) return;
    const t = window.setTimeout(() => doneRef.current(), OUT_MS);
    return () => window.clearTimeout(t);
  }, [leave]);

  const side = (team: Team | undefined, s: 'l' | 'r') => (
    <div className={`hl-vi-side hl-vi-${s}`} style={{ '--c': readable(team?.logoColor ?? '#93a19a') } as CSSProperties}>
      {team?.logoUrl && <img src={team.logoUrl} alt="" draggable={false} referrerPolicy="no-referrer" className="hl-vi-ghost" />}
    </div>
  );

  return (
    <div className="absolute inset-0 [container-type:inline-size]" aria-hidden="true">
      <div className={`hl-vi${leave ? ' hl-vi-leave' : ''}`} style={{ '--d': `${INTRO_MS}ms`, '--o': `${OUT_MS}ms` } as CSSProperties}>
        {side(home, 'l')}
        {side(away, 'r')}
        <div className="hl-vi-scene">
          <Crest team={home} side="l" />
          <Crest team={away} side="r" />
          <Middle duel={duel} />
        </div>
        {sponsor && (
          <div className="hl-vi-by">
            <span>präsentiert von</span>
            <img src={sponsor.logo} alt={sponsor.logoAlt} draggable={false} />
            <b>{sponsor.name}</b>
          </div>
        )}
      </div>
    </div>
  );
}
