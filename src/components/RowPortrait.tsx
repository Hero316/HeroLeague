import React from 'react';

// Spielerbild links in einer Listenzeile (Hero One und die Vorschau im Foto-Studio).
// Das Feld ist IMMER gleich breit, egal wie breit das Bild ist – dadurch beginnen
// alle Namen an derselben Stelle (Maik, 02.01.2027). Schmale Bilder stehen links
// an der Kartenkante, breite verlieren nur etwas Schulter. Die Schnittkante rechts
// läuft unten weich aus (.hl-row-portrait), Gesicht und Haare bleiben voll sichtbar.
// Der Schatten sitzt am Feld, nicht am Bild: Am Bild würde die Maske ihn abschneiden.
export default function RowPortrait({ src, alt = '', title, className = '', children }: {
  src?: string;
  alt?: string;
  title?: string;
  className?: string; // Abstände zur Kartenkante (negativer Rand = Innenabstand der Zeile)
  children?: React.ReactNode; // Ersatz, wenn es kein freigestelltes Bild gibt
}) {
  return (
    <span className={`shrink-0 w-[88px] h-[116px] flex ${src ? 'items-end drop-shadow-[0_8px_18px_rgba(0,0,0,.5)]' : 'items-center justify-end'} ${className}`} title={title}>
      {src ? <img src={src} alt={alt} loading="lazy" className="hl-row-portrait h-full w-auto max-w-full object-cover object-bottom" /> : children}
    </span>
  );
}
