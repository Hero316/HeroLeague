import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Share2 } from 'lucide-react';
import type { HomeMemorialConfig } from '../types';

// ===========================================================================
// Zweite Startseite: Gedenkseite. Eingeschaltet (Backoffice → Startseite) steht
// zwischen Kopf- und Fußzeile nur sie; Video, Countdown, Spiele, Partner und
// alles andere bleiben unverändert gespeichert und kommen beim Ausschalten zurück.
//
// Motiv: der Mittelkreis, an dem bei einer Schweigeminute alle stehen. Bewusst
// ohne Türkis-Leuchten, ohne Bewegung und ohne Foto.
// ===========================================================================

interface Props {
  config: HomeMemorialConfig;
}

export default function HomeMemorial({ config }: Props) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const words = config.name.trim().split(/\s+/).filter(Boolean);
  const longest = Math.max(6, ...words.map((w) => w.length));

  const share = async () => {
    const data = { title: `Spendenaufruf für die Familie von ${config.name}`, url: config.url };
    if (navigator.share) {
      try {
        await navigator.share(data);
      } catch { /* abgebrochen */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(config.url);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2500);
    } catch { /* kein Zugriff auf die Zwischenablage */ }
  };

  const btn =
    'inline-flex items-center justify-center gap-2.5 min-h-[54px] rounded-[14px] px-7 font-sans font-bold text-[15px] sm:text-base transition-[transform,background-color,border-color] duration-150 ease-out active:scale-[.98] cursor-pointer';

  return (
    <main className="relative overflow-hidden min-h-[calc(100svh-150px)] flex flex-col items-center justify-center px-4 sm:px-10 pt-8 pb-12 sm:pt-12 sm:pb-16 text-center">
      {/* Mittelkreis mit Mittellinie, darin der Name */}
      <div className="relative w-[min(76vw,300px)] sm:w-[min(52svh,430px)] sm:min-w-[340px] aspect-square flex items-center justify-center">
        <div
          aria-hidden="true"
          className="absolute -inset-[45%] pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(255,240,214,.13) 0%, rgba(255,240,214,.05) 34%, transparent 66%)' }}
        />
        <div aria-hidden="true" className="absolute inset-0 rounded-full border border-white/25" />
        <div aria-hidden="true" className="absolute top-1/2 right-full w-[60vw] h-px bg-linear-to-l from-white/25 to-white/[.04]" />
        <div aria-hidden="true" className="absolute top-1/2 left-full w-[60vw] h-px bg-linear-to-r from-white/25 to-white/[.04]" />

        <div className="relative">
          <p className="font-sans font-medium text-[15px] sm:text-lg text-hl-soft">Wir trauern um</p>
          <h1
            className="mt-2.5 sm:mt-3 font-display font-black uppercase leading-[.88] tracking-[-.01em] text-white"
            style={{ fontSize: `clamp(40px, ${(112 / longest).toFixed(1)}vw, ${Math.round(620 / longest)}px)` }}
          >
            {words.map((w, i) => (
              <React.Fragment key={i}>
                {i > 0 && ' '}
                <span className="block">{w}</span>
              </React.Fragment>
            ))}
          </h1>
          {config.place && <p className="mt-3 sm:mt-4 font-sans font-medium text-[13px] sm:text-[15px] text-hl-mute">{config.place}</p>}
        </div>
      </div>

      {config.text && (
        <p className="mt-8 sm:mt-10 max-w-[34ch] sm:max-w-[46ch] font-sans text-[17px] sm:text-xl leading-relaxed text-hl-text text-balance">
          {config.text}
        </p>
      )}

      <div className="mt-8 sm:mt-9 w-full max-w-[340px] sm:max-w-none flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
        <a href={config.url} target="_blank" rel="noopener noreferrer" className={`${btn} bg-white text-[#0A1415] hover:bg-[#E8EEEC]`}>
          Familie unterstützen
          <ArrowUpRight className="w-[18px] h-[18px]" aria-hidden="true" />
        </a>
        <button type="button" onClick={share} className={`${btn} border border-white/20 text-hl-text hover:border-white/45`}>
          {copied ? <Check className="w-[18px] h-[18px]" aria-hidden="true" /> : <Share2 className="w-[18px] h-[18px]" aria-hidden="true" />}
          <span aria-live="polite">{copied ? 'Link kopiert' : 'Spendenaufruf teilen'}</span>
        </button>
      </div>
      {config.note && <p className="mt-5 max-w-[42ch] font-sans text-[13px] leading-relaxed text-hl-mute text-balance">{config.note}</p>}
    </main>
  );
}
