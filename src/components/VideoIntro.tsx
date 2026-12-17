import { useEffect, useRef } from 'react';

// Intro vor jedem Spiel-Video: läuft nach dem Klick auf Play, lässt sich nicht
// überspringen und ruft danach onDone auf – erst dann startet das Spiel.
// Ablauf (Maik, 17.12.2026): Szene 1 HERO-League-Logo groß, wischt weg →
// Szene 2 „presented to you by“ + Partner, blendet aus. Unten läuft ein
// Balken über die ganze Dauer mit, damit man sieht, wie lange die Intro noch geht.
// 17.12.: auf 8,4 s verlängert (1,75-fach), ruhigere Übergänge (Maik: „wirkt wie auf 1,75-facher Geschwindigkeit“).
// Der Partner ist austauschbar (INTRO_SPONSOR bzw. Prop sponsor; null = nur Logo).

const DAUER_MS = 8400;
const DAUER_REDUZIERT_MS = 4500;

export type IntroSponsor = { name: string; logo: string; logoAlt: string };

// Logo wie im Stream-Overlay und im Studio (src/lib/studio.ts, Partner „dvag“).
export const INTRO_SPONSOR: IntroSponsor | null = {
  name: 'Florian Hinterheller',
  logo: '/assets/partners/dvag-mark-white.png',
  logoAlt: 'DVAG',
};

export default function VideoIntro({
  onDone,
  sponsor = INTRO_SPONSOR,
}: {
  onDone: () => void;
  sponsor?: IntroSponsor | null;
}) {
  const reduziert =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const dauer = reduziert ? DAUER_REDUZIERT_MS : DAUER_MS;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const t = window.setTimeout(() => doneRef.current(), dauer);
    return () => window.clearTimeout(t);
  }, [dauer]);

  const anim = (name: string, timing = 'var(--ease-out)') => `${name} ${dauer}ms ${timing} both`;
  // Ohne Partner bleibt das Logo die ganze Zeit stehen (wie die erste Fassung).
  const logoAnim = sponsor
    ? anim(reduziert ? 'hlIntroR1' : 'hlIntroS1')
    : anim(reduziert ? 'hlIntroFade' : 'hlIntroLogo');

  return (
    <div className="absolute inset-0 overflow-hidden bg-brand-dark select-none" aria-hidden="true">
      <div
        className="absolute inset-0"
        style={{
          background: 'radial-gradient(60% 60% at 50% 50%, rgba(34,223,201,0.18) 0%, rgba(10,20,21,0) 70%)',
          animation: anim('hlIntroFade'),
        }}
      />

      {/* Szene 1: HERO-League-Logo */}
      <div className="absolute inset-0 flex items-center justify-center">
        <img
          src="/assets/hero-league-logo.png"
          alt=""
          draggable={false}
          className="relative w-[46%] max-w-[340px] h-auto"
          style={{ animation: logoAnim }}
        />
      </div>

      {sponsor && (
        <>
          {/* Wisch-Übergang zwischen den Szenen */}
          {!reduziert && (
            <div
              className="absolute inset-y-0 left-0 w-[28%]"
              style={{
                background: 'linear-gradient(90deg, rgba(34,223,201,0) 0%, rgba(34,223,201,0.55) 55%, rgba(34,223,201,0) 100%)',
                animation: anim('hlIntroWipe', 'linear'),
              }}
            />
          )}

          {/* Szene 2: presented to you by … */}
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 sm:gap-3 px-6 text-center"
            style={{ animation: anim(reduziert ? 'hlIntroR2' : 'hlIntroS2') }}
          >
            <div className="font-sans font-black uppercase text-[10px] sm:text-[13px] tracking-[2.5px] sm:tracking-[3.5px] text-[#E2C45A]">
              presented to you by
            </div>
            <div className="flex max-w-full items-center justify-center gap-3 sm:gap-4">
              <img src={sponsor.logo} alt={sponsor.logoAlt} draggable={false} className="h-9 sm:h-14 w-auto shrink-0" />
              <div className="min-w-0 truncate font-sans font-extrabold tracking-tight text-white text-[18px] sm:text-[30px]">
                {sponsor.name}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Laufzeit-Balken unten über die ganze Intro */}
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
        <div
          className="h-full w-full origin-left bg-brand-accent-light"
          style={{ animation: `hlIntroProgress ${dauer}ms linear both` }}
        />
      </div>
    </div>
  );
}
