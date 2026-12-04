import React from 'react';
import { motion } from 'motion/react';
import { Team } from '../types';
import { shade, readable } from './ui';
import PlayerPlaceholder from './PlayerPlaceholder';

// „Starting Five" des Teams (früher „Beste Aufstellung") als team-farbiges Mini-Fußballfeld: Torwart unten, 2 vorne,
// 2 hinten, 2 auf der Bank. Mit Tracking-Daten aus src/lib/bestLineup.ts
// (wie First/Second Team: Ø-Note, Position aus der Karte); ohne Tracking
// die individuell besten Spieler nach Siegquote.

export interface XIEntry {
  name: string;
  firstName: string;
  imageUrl?: string;
  winRate: number | null; // Siegquote in % (null = noch kein Einsatz)
  matchesPlayed: number;
  value?: string; // statt Siegquote anzeigen (z. B. Ø-Note aus dem Tracking)
}

interface BestLineupProps {
  goalkeeper: XIEntry | null;
  field: XIEntry[]; // bis zu 4, bereits nach Siegquote sortiert (best zuerst)
  bench: XIEntry[]; // bis zu 4 (Plätze 6–9)
  team: Team;
  onSelectPlayer?: (name: string) => void;
  tracked?: boolean; // true = aus dem Tracking berechnet (anderer Erklärtext)
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

// Spieler-Chip. Auf Modulebene + memoisiert, damit die Einblend-Animation nur EINMAL
// beim Laden läuft (nicht bei jedem Re-Render). Props bewusst primitiv.
const Chip = React.memo(function Chip({
  name,
  firstName,
  imageUrl,
  winRate,
  value,
  color,
  accent,
  index,
  size = 'field',
  badge,
  onSelect,
}: {
  name: string;
  firstName: string;
  imageUrl?: string;
  winRate: number | null;
  value?: string;
  color: string;
  accent: string;
  index: number;
  size?: 'field' | 'bench';
  badge?: string; // z. B. "TW" oder Rang
  onSelect?: (name: string) => void;
}) {
  // Größen richten sich nach der Kartenbreite (Container-Query), nicht nach dem Bildschirm:
  // schmale Seitenleiste = kompakt, breite Karte = große Spieler.
  const av =
    size === 'bench'
      ? 'w-11 h-11 @md:w-[52px] @md:h-[52px] @xl:w-[60px] @xl:h-[60px] @3xl:w-[72px] @3xl:h-[72px]'
      : 'w-[60px] h-[60px] @md:w-[76px] @md:h-[76px] @xl:w-[92px] @xl:h-[92px] @3xl:w-[116px] @3xl:h-[116px]';
  return (
    <motion.button
      type="button"
      onClick={onSelect ? () => onSelect(name) : undefined}
      initial={{ opacity: 0, scale: 0.6, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ delay: 0.05 * index, type: 'spring', stiffness: 260, damping: 20 }}
      whileHover={onSelect ? { scale: 1.09, y: -2 } : undefined}
      whileTap={onSelect ? { scale: 0.96 } : undefined}
      className={`relative flex flex-col items-center gap-0.5 ${size === 'bench' ? 'w-[62px] @md:w-[74px] @xl:w-[86px] @3xl:w-[104px]' : 'w-[80px] @md:w-[100px] @xl:w-[120px] @3xl:w-[150px]'} focus:outline-none ${onSelect ? 'cursor-pointer' : 'cursor-default'}`}
      title={onSelect ? `${name} – Details anzeigen` : name}
    >
      <div className="relative">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className={`${av} rounded-full object-cover border-2 shadow-[0_4px_12px_rgba(0,0,0,.45)]`}
            style={{ borderColor: color }}
          />
        ) : (
          <PlayerPlaceholder
            name={name}
            mark={initials(name) || '?'}
            className={`${av} rounded-full border-2 shadow-[0_4px_12px_rgba(0,0,0,.45)] text-sm`}
            style={{ borderColor: color }}
          />
        )}
        {badge && (
          <span
            className="absolute -top-1 -left-1 grid place-items-center min-w-[17px] h-[17px] @md:min-w-[20px] @md:h-[20px] @xl:min-w-[23px] @xl:h-[23px] px-[3px] rounded-full font-display font-black text-[9px] @md:text-[10px] @xl:text-[12px] text-[#0b0f10]"
            style={{ background: accent }}
          >
            {badge}
          </span>
        )}
      </div>
      <span className={`font-sans font-semibold ${size === 'bench' ? 'text-[11px] @md:text-[12px] @xl:text-[14px] @3xl:text-[16px]' : 'text-[12px] @md:text-[14px] @xl:text-[16px] @3xl:text-[19px]'} leading-tight text-white text-center truncate max-w-full drop-shadow-[0_1px_2px_rgba(0,0,0,.9)]`}>
        {firstName}
      </span>
      <span
        className={`font-display font-black leading-none drop-shadow-[0_1px_2px_rgba(0,0,0,.95)] ${
          size === 'bench' ? 'text-[14px] @md:text-[16px] @xl:text-[19px] @3xl:text-[22px]' : 'text-[18px] @md:text-[22px] @xl:text-[26px] @3xl:text-[32px]'
        }`}
        style={{ color: accent }}
      >
        {value ?? (winRate === null ? '–' : `${winRate}%`)}
      </span>
    </motion.button>
  );
});

// Kleine Beschriftung über einer Feld-Reihe.
function RowLabel({ text }: { text: string }) {
  return (
    <div className="text-center mb-2 @md:mb-3">
      <span className="inline-block px-2 py-0.5 rounded-full bg-black/30 text-[9px] @md:text-[10px] @xl:text-[11px] font-sans font-bold uppercase tracking-[1px] text-white/85">
        {text}
      </span>
    </div>
  );
}

export default function BestLineup({ goalkeeper, field, bench, team, onSelectPlayer, tracked = false }: BestLineupProps) {
  const color = team.logoColor || '#22DFC9';
  const accent = readable(color);

  // Feld in 2 Reihen (oben = beste): [0,1] oben, [2,3] unten.
  const topRow = field.slice(0, 2);
  const bottomRow = field.slice(2, 4);
  let idx = 0;

  return (
    <div className="@container hl-card rounded-[20px] p-[22px]">
      <div className="font-sans font-extrabold text-[11px] lg:text-[13px] tracking-[2px] mb-1.5" style={{ color: accent }}>
        STARTING FIVE
      </div>
      <p className="font-sans text-[11px] lg:text-[12px] text-hl-dim mb-4">
        {tracked
          ? 'Vorne die 2 besten Offensiven, hinten die 2 besten Defensiven nach Ø-Note. Offensiv oder defensiv entscheidet die Karte: Schuss + Dribbling + ½ Pass gegen Defensive + Pass + ½ Dribbling · Bank nach Ø-Note · Zahl = Ø-Note.'
          : 'Beste Spieler nach Siegquote · fester Torwart – automatisch aus den Ergebnissen.'}
      </p>

      <div className="flex flex-col gap-2">
        {/* Fußballfeld */}
        <div
          className="relative flex-1 min-w-0 rounded-2xl overflow-hidden border border-white/10 px-2 pt-5 pb-11 @md:px-3 @md:pt-6 @md:pb-14 @xl:pb-16 @3xl:pb-20"
          style={{ background: `linear-gradient(180deg, ${shade(color, 0.5)}, ${shade(color, 0.22)})` }}
        >
          {/* Feldmarkierungen */}
          <div className="pointer-events-none absolute inset-0 opacity-40">
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 @md:w-24 @md:h-24 @xl:w-28 @xl:h-28 @3xl:w-36 @3xl:h-36 rounded-full border-2 border-white/50" />
            <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-px bg-white/50" />
            <div className="absolute left-1/2 -translate-x-1/2 bottom-0 w-24 h-9 @md:w-36 @md:h-12 @xl:w-44 @xl:h-14 @3xl:w-56 @3xl:h-16 border-2 border-b-0 border-white/50 rounded-t-md" />
            <div className="absolute left-1/2 -translate-x-1/2 top-0 w-24 h-9 @md:w-36 @md:h-12 @xl:w-44 @xl:h-14 @3xl:w-56 @3xl:h-16 border-2 border-t-0 border-white/50 rounded-b-md" />
          </div>

          <div className="relative flex flex-col gap-5 @md:gap-7 @xl:gap-9 @3xl:gap-11">
            {topRow.length > 0 && (
              <div>
              {tracked && <RowLabel text="Beste Offensivspieler des Teams" />}
              <div className="flex justify-around gap-2">
                {topRow.map((p) => (
                  <Chip key={p.name} name={p.name} firstName={p.firstName} imageUrl={p.imageUrl} winRate={p.winRate} value={p.value} color={color} accent={accent} index={idx++} onSelect={onSelectPlayer} />
                ))}
              </div>
              </div>
            )}
            {bottomRow.length > 0 && (
              <div>
              {tracked && <RowLabel text="Beste Defensivspieler des Teams" />}
              <div className="flex justify-around gap-2">
                {bottomRow.map((p) => (
                  <Chip key={p.name} name={p.name} firstName={p.firstName} imageUrl={p.imageUrl} winRate={p.winRate} value={p.value} color={color} accent={accent} index={idx++} onSelect={onSelectPlayer} />
                ))}
              </div>
              </div>
            )}
            {goalkeeper && (
              <div className="flex justify-center pt-1">
                <Chip
                  name={goalkeeper.name}
                  firstName={goalkeeper.firstName}
                  imageUrl={goalkeeper.imageUrl}
                  winRate={goalkeeper.winRate}
                  value={goalkeeper.value}
                  color={color}
                  accent={accent}
                  index={idx++}
                  badge="TW"
                  onSelect={onSelectPlayer}
                />
              </div>
            )}
          </div>
        </div>

        {/* Auswechselbank (bis zu 4) – unter dem Feld */}
        {bench.length > 0 && (
          <div className="rounded-2xl border border-white/10 bg-white/[.03] px-2 py-3 @md:py-4">
            <div className="font-sans font-bold text-[9px] @md:text-[10px] tracking-[1.5px] text-hl-dim uppercase text-center mb-2">Bank</div>
            <div className="flex justify-around gap-1">
            {bench.map((p, i) => (
              <Chip
                key={p.name}
                name={p.name}
                firstName={p.firstName}
                imageUrl={p.imageUrl}
                winRate={p.winRate}
                value={p.value}
                color={color}
                accent={accent}
                index={idx++}
                size="bench"
                badge={`${i + 6}`}
                onSelect={onSelectPlayer}
              />
            ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
