import { useEffect, useRef } from 'react';

// Intro vor jedem Spiel-Video: läuft nach dem Klick auf Play, lässt sich nicht
// überspringen und ruft danach onDone auf – erst dann startet das Spiel.
// Bewusst eigene Komponente: Später kann hier statt der Logo-Animation ein
// Partner-Clip laufen („presented by …“), ohne dass MatchVideo sich ändert.

const DAUER_MS = 3400;
const DAUER_REDUZIERT_MS = 1600;

export default function VideoIntro({ onDone }: { onDone: () => void }) {
  const reduziert =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const dauer = reduziert ? DAUER_REDUZIERT_MS : DAUER_MS;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const t = window.setTimeout(() => doneRef.current(), dauer);
    return () => window.clearTimeout(t);
  }, [dauer]);

  return (
    <div className="absolute inset-0 flex items-center justify-center bg-brand-dark select-none" aria-hidden="true">
      <div
        className="absolute inset-0"
        style={{
          background: 'radial-gradient(60% 60% at 50% 50%, rgba(34,223,201,0.18) 0%, rgba(10,20,21,0) 70%)',
          animation: `hlIntroFade ${dauer}ms var(--ease-out) both`,
        }}
      />
      <img
        src="/assets/hero-league-logo.png"
        alt=""
        draggable={false}
        className="relative w-[46%] max-w-[340px] h-auto"
        style={{ animation: `${reduziert ? 'hlIntroFade' : 'hlIntroLogo'} ${dauer}ms var(--ease-out) both` }}
      />
    </div>
  );
}
