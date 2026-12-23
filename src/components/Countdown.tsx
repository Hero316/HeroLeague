import React, { useEffect, useState } from 'react';

interface CountdownProps {
  target: string; // lokale datetime-local-Zeichenkette, z. B. "2026-10-04T19:00"
  title: string; // Überschrift über dem Countdown (z. B. „3. Spieltag")
  kicker?: string; // kleine Zeile unter der Überschrift (z. B. Datum + Uhrzeit)
  backdrop?: string; // großes, halb durchsichtiges Wort hinter den Zahlen (leer = keins)
  gold?: boolean; // goldene Opening-Night-Farbwelt statt Türkis
  ctaLabel?: string; // Taste unter dem Timer (leer = keine Taste)
  onCta?: () => void;
  // Ticket-Stand der verknüpften Zuschauer-Anmeldung (optional): darunter ein
  // schmaler Balken und „52 / 75"; ausverkauft → Taste zeigt „Ausverkauft", darunter „75 / 75".
  // `hidden`: Platzzahlen sind verborgen → kein Balken, nur „Begrenzte Plätze".
  tickets?: { capacity: number; remaining: number; hidden?: boolean } | null;
  // Sitzt im Verlauf des Startbilds: ohne eigene Kante/Linie, Farbschimmer läuft weich aus.
  blend?: boolean;
}

// Fetter Countdown oben auf der Startseite bis zum Anstoß. Rechnet live gegen
// den Zielzeitpunkt – egal wie oft an-/ausgeschaltet wird. Nach Ablauf bleibt
// er (rot glühend) stehen, bis er im Backend deaktiviert wird.
export default function Countdown({ target, title, kicker: kickerText, backdrop, gold = false, ctaLabel, onCta, tickets, blend = false }: CountdownProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const targetMs = new Date(target).getTime();
  const diff = Number.isFinite(targetMs) ? targetMs - now : 0;
  const expired = diff <= 0;
  const clamped = Math.max(0, diff);

  const days = Math.floor(clamped / 86400000);
  const hours = Math.floor((clamped % 86400000) / 3600000);
  const minutes = Math.floor((clamped % 3600000) / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);

  const cells = [
    { v: days, l: days === 1 ? 'Tag' : 'Tage' },
    { v: hours, l: 'Stunden' },
    { v: minutes, l: 'Minuten' },
    { v: seconds, l: 'Sekunden' },
  ];
  const pad = (n: number) => String(n).padStart(2, '0');

  // Farbwelt: Gold für die Opening Night, sonst das gewohnte Türkis.
  // Nach Ablauf schaltet beides auf Rot und der Timer bleibt stehen.
  const numberGlow = expired
    ? 'text-hl-red [text-shadow:0_0_44px_rgba(255,84,66,.6)]'
    : gold
      ? 'text-hl-gold [text-shadow:0_0_44px_rgba(233,196,106,.5)]'
      : 'text-brand-accent-light [text-shadow:0_0_44px_rgba(34,223,201,.45)]';
  const showCta = !!(ctaLabel && onCta) && !expired;
  const hasTickets = !!tickets && tickets.capacity > 0;
  const sold = hasTickets ? Math.min(tickets!.capacity, Math.max(0, tickets!.capacity - tickets!.remaining)) : 0;
  const soldOut = (hasTickets || !!tickets?.hidden) && tickets!.remaining <= 0;

  // Überschrift + kleine Zeile darunter. Ohne Texte bleiben nur die Zahlen. Nach Ablauf ersetzt „Anpfiff" die kleine Zeile.
  const heading = (title || '').trim();
  const line = (kickerText || '').trim();
  const word = (backdrop || '').trim();
  const sub = expired ? (heading || line ? 'Anpfiff — es geht los!' : '') : line;
  const soldPct = hasTickets ? Math.round((sold / tickets!.capacity) * 100) : 0;

  return (
    <section
      className={`relative overflow-hidden ${
        blend ? '' : `border-b ${expired ? 'border-[rgba(255,84,66,.25)]' : gold ? 'border-hl-gold/25' : 'border-white/[.06]'}`
      }`}
    >
      {/* dezenter Farbschimmer */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          ...(blend ? { WebkitMaskImage: 'linear-gradient(180deg, transparent, #000 40%, #000 55%, transparent)', maskImage: 'linear-gradient(180deg, transparent, #000 40%, #000 55%, transparent)' } : {}),
          background: expired
            ? 'radial-gradient(120% 130% at 50% 0%, rgba(255,84,66,.16), transparent 60%)'
            : gold
              ? 'radial-gradient(120% 130% at 50% 0%, rgba(233,196,106,.20), transparent 62%)'
              : 'radial-gradient(120% 130% at 50% 0%, rgba(34,223,201,.14), transparent 60%)',
        }}
      />

      <div
        className={`relative z-0 max-w-[1320px] mx-auto px-4 sm:px-10 text-center hl-fade ${
          showCta ? 'py-7 sm:py-6 lg:py-7' : 'py-5'
        }`}
      >
        {(heading || sub) && (
          <div className="mb-5 sm:mb-4">
            {heading && (
              <h2 className="font-display font-black uppercase leading-none tracking-tight text-white text-[22px] sm:text-[26px] lg:text-[30px]">
                {heading}
              </h2>
            )}
            {sub && (
              <div
                className={`font-sans font-extrabold text-[11px] sm:text-xs tracking-[3px] sm:tracking-[3.5px] uppercase ${heading ? 'mt-2' : ''} ${
                  expired ? 'text-hl-red-soft' : gold ? 'text-hl-gold' : 'text-brand-accent-light'
                }`}
              >
                {sub}
              </div>
            )}
          </div>
        )}

        <div className={`relative flex items-start justify-center gap-1.5 sm:gap-4 mx-auto ${showCta ? 'max-w-[560px]' : 'max-w-[460px]'}`}>
          {/* Großes Wort hinter den Zahlen. Es steht auf der Unterkante der Ziffern,
              damit es nie durch „Tage / Stunden …" läuft; die Größe richtet sich
              nach der Textlänge, damit es am Handy nicht abgeschnitten wird. */}
          {word && !expired && (
            <span
              aria-hidden="true"
              className={`absolute left-1/2 bottom-[calc(100%-31px)] sm:bottom-[calc(100%-41px)] lg:bottom-[calc(100%-48px)] -translate-x-1/2 -z-10 h-[.72em] leading-[.72] whitespace-nowrap pointer-events-none select-none font-display font-black uppercase tracking-tight bg-clip-text text-transparent bg-linear-to-b ${
                gold ? 'from-hl-gold/30 to-hl-gold/10' : 'from-white/25 to-white/[.07]'
              }`}
              style={{ fontSize: `min(${(90 / (Math.max(6, word.length) * 0.47)).toFixed(1)}vw, 180px)` }}
            >
              {word}
            </span>
          )}
          {cells.map((c, i) => (
            <React.Fragment key={c.l}>
              {i > 0 && (
                <span
                  className={`font-display font-black text-3xl sm:text-4xl lg:text-[44px] leading-[.8] ${
                    expired ? 'text-hl-red/30' : 'text-white/15'
                  }`}
                >
                  :
                </span>
              )}
              <div className={`flex flex-col items-center ${showCta ? 'min-w-[52px] sm:min-w-[76px]' : 'min-w-[46px] sm:min-w-[68px]'}`}>
                <span className={`font-display font-black tabular-nums text-4xl sm:text-5xl lg:text-[56px] leading-[.85] ${numberGlow}`}>
                  {pad(c.v)}
                </span>
                <span className="font-sans font-bold text-[9px] sm:text-[10px] tracking-[2px] uppercase text-hl-dim mt-2.5 sm:mt-2">
                  {c.l}
                </span>
              </div>
            </React.Fragment>
          ))}
        </div>

        {/* Untere Hälfte: direkt anmelden, ohne die Seite zu verlassen. */}
        {showCta && (
          <div className="mt-6 sm:mt-5 flex flex-col items-center">
            {soldOut ? (
              // Ausverkauft: keine Anmelde-Taste mehr, sondern ein klares Schild.
              <span
                className="inline-flex items-center gap-2 rounded-full px-7 py-3 sm:py-2.5 font-display font-black uppercase tracking-wide text-[13px] sm:text-sm text-hl-gold border-2 border-hl-gold/60 bg-hl-gold/10"
              >
                Ausverkauft
              </span>
            ) : (
              <button
                onClick={onCta}
                className="inline-flex items-center gap-2 rounded-full px-7 py-3 sm:py-2.5 font-display font-black uppercase tracking-wide text-[13px] sm:text-sm text-brand-dark transition-transform cursor-pointer hover:scale-[1.03] active:scale-[.99]"
                style={{
                  background: 'linear-gradient(135deg,#F4D588,#E9C46A)',
                  boxShadow: '0 14px 34px -14px rgba(233,196,106,.75)',
                }}
              >
                {ctaLabel}
                <span aria-hidden="true">→</span>
              </button>
            )}
            {tickets?.hidden && !soldOut && (
              <div className="mt-3 font-sans font-bold text-[11px] sm:text-[12px] tracking-[1.5px] text-hl-gold">Begrenzte Plätze</div>
            )}
            {hasTickets && (
              <div className="mt-3 w-full max-w-[220px]">
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div className="h-full rounded-full bg-hl-gold" style={{ width: `${soldPct}%` }} />
                </div>
                <div className="mt-1.5 font-sans font-bold text-[11px] sm:text-[12px] tracking-[1.5px] text-hl-dim tabular-nums">
                  {sold} / <span className="text-hl-gold">{tickets!.capacity}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
