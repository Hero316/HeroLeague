import React from 'react';

// Ambienter Ganzseiten-Hintergrund: großflächige, weiche Farbverläufe mit
// langsamer Drift – gibt der Seite Tiefe statt flachem Grau. Jede Seite bekommt
// eine eigene Kombination aus Position, Akzentfarbe und Bewegung. Der Teal-Kern
// bleibt überall gleich (durchgehender Stil), nur der Zweit-Akzent wechselt
// dezent, damit sich die Seiten voneinander abheben, ohne stilfremd zu wirken.

type Glow = { anim: string; style: React.CSSProperties };

// Kurzschreibweise für einen radialen Verlauf.
const rad = (rgba: string) => `radial-gradient(circle, ${rgba}, transparent 70%)`;

const TEAL = 'rgba(34,223,201,';
const ACCENT = 'rgba(22,189,169,';
const GREEN = 'rgba(67,229,160,';
const GOLD = 'rgba(233,196,106,';
const MAGENTA = 'rgba(232,62,140,';
const VIOLET = 'rgba(139,92,246,';

const PAGE_GLOWS: Record<string, Glow[]> = {
  home: [
    { anim: 'hl-drift-a', style: { top: '-16%', left: '-10%', width: '66vw', height: '66vw', background: rad(`${TEAL}0.20)`) } },
    { anim: 'hl-drift-b', style: { bottom: '-24%', right: '-12%', width: '58vw', height: '58vw', background: rad(`${ACCENT}0.15)`) } },
    { anim: 'hl-drift-c', style: { top: '34%', right: '24%', width: '38vw', height: '38vw', background: rad(`${GREEN}0.08)`) } },
    // Warmer Gold-Schein oben rechts – bricht das Teal-Einerlei, ohne den Stil zu sprengen.
    { anim: 'hl-drift-b', style: { top: '2%', right: '-6%', width: '44vw', height: '44vw', background: rad(`${GOLD}0.10)`) } },
    { anim: 'hl-drift-c', style: { bottom: '6%', left: '10%', width: '34vw', height: '34vw', background: rad(`${GOLD}0.06)`) } },
  ],
  spielplan: [
    { anim: 'hl-drift-b', style: { top: '-14%', right: '-8%', width: '60vw', height: '60vw', background: rad(`${TEAL}0.18)`) } },
    { anim: 'hl-drift-a', style: { top: '40%', left: '-14%', width: '54vw', height: '54vw', background: rad(`${ACCENT}0.14)`) } },
    { anim: 'hl-drift-c', style: { bottom: '-22%', right: '18%', width: '40vw', height: '40vw', background: rad(`${GREEN}0.07)`) } },
  ],
  tabelle: [
    { anim: 'hl-drift-a', style: { top: '-12%', left: '18%', width: '58vw', height: '58vw', background: rad(`${TEAL}0.19)`) } },
    { anim: 'hl-drift-c', style: { top: '30%', left: '-16%', width: '50vw', height: '50vw', background: rad(`${GREEN}0.10)`) } },
    { anim: 'hl-drift-b', style: { bottom: '-26%', right: '-10%', width: '56vw', height: '56vw', background: rad(`${ACCENT}0.13)`) } },
  ],
  heroone: [
    { anim: 'hl-drift-a', style: { top: '-16%', left: '-8%', width: '60vw', height: '60vw', background: rad(`${TEAL}0.17)`) } },
    { anim: 'hl-drift-b', style: { top: '10%', right: '-6%', width: '46vw', height: '46vw', background: rad(`${GOLD}0.09)`) } },
    { anim: 'hl-drift-c', style: { bottom: '-24%', left: '20%', width: '46vw', height: '46vw', background: rad(`${ACCENT}0.12)`) } },
  ],
  statistiken: [
    { anim: 'hl-drift-b', style: { top: '-14%', right: '-10%', width: '60vw', height: '60vw', background: rad(`${TEAL}0.18)`) } },
    { anim: 'hl-drift-c', style: { bottom: '-20%', left: '-12%', width: '50vw', height: '50vw', background: rad(`${MAGENTA}0.08)`) } },
    { anim: 'hl-drift-a', style: { top: '36%', right: '22%', width: '38vw', height: '38vw', background: rad(`${ACCENT}0.12)`) } },
  ],
  highlights: [
    { anim: 'hl-drift-a', style: { top: '-15%', left: '16%', width: '58vw', height: '58vw', background: rad(`${TEAL}0.17)`) } },
    { anim: 'hl-drift-b', style: { top: '20%', left: '-14%', width: '48vw', height: '48vw', background: rad(`${VIOLET}0.09)`) } },
    { anim: 'hl-drift-c', style: { bottom: '-24%', right: '-8%', width: '54vw', height: '54vw', background: rad(`${ACCENT}0.13)`) } },
  ],
};
PAGE_GLOWS.default = PAGE_GLOWS.home;

// Grundfarbe der Seite – dieselbe wie body in index.css.
const BASE = '#0A1415';

// Am Handy endet der fest stehende Hintergrund über der Safari-Leiste, darunter liegt
// die nackte Grundfarbe. War der Hintergrund dort dunkler (Vignette) oder farbig (Schein),
// sah man quer über die Seite eine waagerechte Linie (Maik, 02.01.2027). Deshalb läuft er
// unten weich in die Grundfarbe aus – egal, wo er aufhört. Bewusst keine Maske: Die müsste
// das iPhone bei den bewegten Verläufen in jedem Bild neu berechnen.
function BottomBlend() {
  return <div className="sm:hidden absolute inset-x-0 bottom-0 h-48" style={{ background: `linear-gradient(to bottom, rgba(10,20,21,0), ${BASE} 96%)` }} />;
}

// Hex → {r,g,b}; fällt bei Unsinn auf den Teal-Kern zurück.
function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const c = (hex || '').replace('#', '');
  const full = c.length === 3 ? c.split('').map((x) => x + x).join('') : c;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return { r: 34, g: 223, b: 201 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export default function PageBackground({
  page,
  teamColor,
  teamLogoUrl,
}: {
  page: string;
  teamColor?: string; // gesetzt = team-farbiger Hintergrund (Vereinsseite)
  teamLogoUrl?: string; // optionales, ganz dezentes Logo im Hintergrund
}) {
  // Vereinsseite: kompletter Hintergrund in Teamfarbe + hauchzartes Wappen.
  if (teamColor) {
    const { r, g, b } = hexToRgb(teamColor);
    const c = (a: number) => `radial-gradient(circle, rgba(${r},${g},${b},${a}), transparent 70%)`;
    return (
      <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden pointer-events-none" style={{ background: BASE }}>
        <div key={teamColor} className="hl-bg-in absolute inset-0">
          <div className="absolute rounded-full blur-[80px] hl-drift-a" style={{ top: '-18%', left: '-12%', width: '66vw', height: '66vw', background: c(0.22) }} />
          <div className="absolute rounded-full blur-[80px] hl-drift-b" style={{ bottom: '-24%', right: '-14%', width: '60vw', height: '60vw', background: c(0.16) }} />
          <div className="absolute rounded-full blur-[70px] hl-drift-c" style={{ top: '30%', right: '18%', width: '42vw', height: '42vw', background: c(0.10) }} />
          {/* sanfter Farbschleier über der ganzen Fläche */}
          <div className="absolute inset-0" style={{ background: `linear-gradient(160deg, rgba(${r},${g},${b},0.10), transparent 45%, rgba(${r},${g},${b},0.06))` }} />
        </div>
        {/* Vereinslogo – groß, extrem dezent, mittig im Hintergrund (Desktop UND Handy).
            Weiche radiale Maske blendet die Ränder aus, damit kein hartes „Viereck"
            entsteht, sondern das Logo sanft in den Hintergrund übergeht. */}
        {teamLogoUrl && (
          <div className="absolute inset-0 flex items-center justify-center">
            <img
              src={teamLogoUrl}
              alt=""
              aria-hidden
              decoding="async"
              referrerPolicy="no-referrer"
              className="w-[min(720px,80vw)] max-h-[72vh] object-contain opacity-[.05] blur-[1px] select-none"
              style={{
                WebkitMaskImage: 'radial-gradient(circle, #000 46%, transparent 72%)',
                maskImage: 'radial-gradient(circle, #000 46%, transparent 72%)',
              }}
            />
          </div>
        )}
        {/* Vignette: Ränder etwas dunkler, Kern ruhig */}
        <div className="absolute inset-0" style={{ background: 'radial-gradient(120% 85% at 50% 0%, transparent 52%, rgba(6,12,11,0.6) 100%)' }} />
        <BottomBlend />
      </div>
    );
  }

  const glows = PAGE_GLOWS[page] ?? PAGE_GLOWS.default;
  return (
    <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden pointer-events-none" style={{ background: BASE }}>
      {/* Verläufe wechseln beim Seitenwechsel weich durch (key = neustart der Einblendung) */}
      <div key={page} className="hl-bg-in absolute inset-0">
        {glows.map((g, i) => (
          <div key={i} className={`absolute rounded-full blur-[70px] ${g.anim}`} style={g.style} />
        ))}
      </div>
      {/* dezente Vignette: hält den Kern ruhig/grau, Ränder etwas dunkler */}
      <div
        className="absolute inset-0"
        style={{ background: 'radial-gradient(120% 80% at 50% 0%, transparent 55%, rgba(6,12,11,0.55) 100%)' }}
      />
      <BottomBlend />
    </div>
  );
}
