import React from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, LayoutGroup } from 'motion/react';
import { ChevronDown, X, Smartphone, Search, LayoutDashboard, Star, Trophy, Radio, KeyRound, Award, ClipboardList, Ticket, Handshake, ArrowRight, Shield, Globe, CalendarDays } from 'lucide-react';
import { ActiveTab, Partner, PartnersConfig, Team } from '../types';
import { apiFetch } from '../lib/api';
import { trackSponsorClick } from '../lib/sponsors';
import { cachedPartnerProgram, loadPartnerProgram } from '../lib/partners';
import { PARTNER_SEITE_NEU } from '../lib/partnerSeite';
import { useBackClose } from '../lib/backStack';
import { useInstall } from './InstallProvider';
import { useMediaQuery } from '../lib/useMediaQuery';
import { GAME_MINUTES } from '../lib/matchTiming';

// Gemeinsame Design-Bausteine des neuen Hero-League-Looks.

// Schließt ein Overlay NUR, wenn der Druck wirklich auf dem dunklen Hintergrund
// begann (nicht innerhalb der Karte). Behebt zwei iOS-Ärgernisse:
//  1) Beim Öffnen eines Modals landet der nachgelagerte „Ghost-Click" von iOS
//     sonst auf dem frisch erschienenen Hintergrund → das Modal blitzt nur kurz
//     auf und schließt sofort wieder (wirkt wie „schwarz + rauszoomen").
//  2) Text im Modal markieren und außerhalb loslassen schließt es nicht mehr.
// Auf den dunklen Hintergrund (motion.div) anwenden statt onClick={onClose}.
export function useBackdropDismiss(onClose: () => void) {
  const downOnBackdrop = React.useRef(false);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      downOnBackdrop.current = e.target === e.currentTarget;
    },
    onClick: (e: React.MouseEvent) => {
      if (downOnBackdrop.current && e.target === e.currentTarget) onClose();
      downOnBackdrop.current = false;
    },
  };
}

// Zählt offene Modals, damit der Hintergrund-Scroll erst wieder frei ist, wenn
// das LETZTE Modal geschlossen wurde (Modals können sich stapeln).
let modalLockCount = 0;
function lockBodyScroll() {
  if (modalLockCount === 0) {
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
  modalLockCount++;
}
function unlockBodyScroll() {
  modalLockCount = Math.max(0, modalLockCount - 1);
  if (modalLockCount === 0) {
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
  }
}

// Hängt ein Modal-Overlay direkt an <body> (Portal) und sperrt den
// Hintergrund-Scroll. WICHTIG für iOS: nur so ist `position: fixed` wirklich
// bildschirmfest. Liegt das Overlay dagegen im scrollbaren Kalender-/Chat-
// Container, „scheint der Hintergrund durch", verschiebt sich beim Tippen in ein
// Eingabefeld nach oben oder man tippt versehentlich in den Hintergrund.
export function ModalPortal({ children }: { children: React.ReactNode }) {
  React.useEffect(() => {
    lockBodyScroll();
    return () => unlockBodyScroll();
  }, []);
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}

// Freundlicher Leer-Zustand: Icon in weicher Kachel, Titel und optionaler
// Hinweis – statt einer nackten grauen Textzeile. Theme-fähig (hell & dunkel).
export function EmptyState({
  icon: Icon,
  title,
  hint,
  className = '',
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  hint?: string;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
      className={`flex flex-col items-center justify-center text-center py-14 px-6 ${className}`}
    >
      <div className="w-14 h-14 rounded-2xl hl-surf-soft border border-white/10 flex items-center justify-center mb-3.5 shadow-sm">
        <Icon className="w-7 h-7 text-hl-mute" />
      </div>
      <p className="text-sm font-sans font-semibold text-hl-soft">{title}</p>
      {hint && <p className="text-[13px] font-sans text-hl-mute mt-1 max-w-[16rem] leading-snug">{hint}</p>}
    </motion.div>
  );
}

// Animierter Umschalter (Segmented Control) mit gleitender Pille – wie bei
// hochwertigen Apps. Die aktive Pille „fliegt" per layoutId sanft an die neue
// Stelle, statt hart umzuspringen. groupId muss je Instanz eindeutig sein.
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  groupId,
  className = '',
  fill = false,
  accent,
}: {
  options: { value: T; label: string; icon?: React.ComponentType<{ className?: string }> }[];
  value: T;
  onChange: (v: T) => void;
  groupId: string;
  className?: string;
  fill?: boolean;
  accent?: string; // Hex-Farbe für die aktive Pille (Vorgabe: Marken-Türkis)
}) {
  return (
    <div className={`relative flex items-center gap-0.5 hl-surf-soft border border-white/10 rounded-2xl p-1 max-w-full ${fill ? 'w-full' : 'overflow-x-auto no-scrollbar'} ${className}`}>
      {options.map((o) => {
        const active = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            className={`relative py-2 rounded-xl text-xs font-sans font-bold uppercase tracking-wider cursor-pointer flex items-center justify-center whitespace-nowrap transition-colors duration-200 active:scale-95 ${
              fill ? 'flex-1 min-w-0 px-2' : 'shrink-0 px-3.5'
            } ${active ? 'text-white' : 'text-hl-mute hover:text-white'}`}
          >
            {active && (
              <motion.span
                layoutId={`seg-${groupId}`}
                className={`absolute inset-0 rounded-xl shadow-sm ${accent ? '' : 'bg-brand-accent-light shadow-brand-accent-light/30'}`}
                style={accent ? { background: accent, boxShadow: `0 1px 6px -1px ${accent}66` } : undefined}
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
              />
            )}
            <span className={`relative z-10 flex items-center min-w-0 ${fill ? 'gap-1' : 'gap-1.5'}`}>
              {Icon && <Icon className={`shrink-0 ${fill ? 'w-3.5 h-3.5' : 'w-4 h-4'}`} />}
              <span className="truncate">{o.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// Hex-Farbe abdunkeln (für die Verlaufs-Wappen)
export function shade(hex: string, factor: number): string {
  const clean = (hex || '#22DFC9').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return '#0c1413';
  // Faktor < 1 dunkelt ab, > 1 hellt auf; Werte sicher auf 0–255 begrenzen.
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((num >> 16) & 255) * factor);
  const g = clamp(((num >> 8) & 255) * factor);
  const b = clamp((num & 255) * factor);
  return `rgb(${r}, ${g}, ${b})`;
}

// Monogramm aus dem Kürzel bzw. Namen (max. 2 Zeichen)
// Vereinsfarbe als TEXT-/Akzentfarbe auf dunklem Grund lesbar machen.
// Die Farbe im Backend ist frei wählbar – ein dunkles Blau oder Weinrot ist als
// Wappen-Hintergrund perfekt, als Schrift auf dem dunklen Design aber
// unsichtbar. Statt Umrandung oder Glow (wirkt billig und hilft bei
// Dunkel-auf-Dunkel nicht) heben wir die HELLIGKEIT an und behalten den
// Farbton: aus Dunkelblau wird ein klares Blau, aus Weinrot ein kräftiges Rot.
// Helle Farben bleiben unverändert. Gibt immer Hex zurück (für `${x}22`-Tints).
export function readable(hex: string): string {
  const clean = (hex || '').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return hex || '#22DFC9';
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let sat = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  // Ziel: mindestens ~0,62 Helligkeit. Fast farblose Töne (Schwarz/Grau)
  // werden zu hellem Grau, kräftige Töne behalten ihre Sättigung.
  const MIN_L = 0.62;
  if (l >= MIN_L) return `#${full}`;
  const nl = sat < 0.12 ? 0.74 : MIN_L;
  const ns = sat < 0.12 ? sat : Math.max(sat, 0.55);
  const hue2rgb = (pp: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return pp + (q - pp) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return pp + (q - pp) * (2 / 3 - t) * 6;
    return pp;
  };
  const q = nl < 0.5 ? nl * (1 + ns) : nl + ns - nl * ns;
  const pp = 2 * nl - q;
  const to = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  return `#${to(hue2rgb(pp, q, h + 1 / 3))}${to(hue2rgb(pp, q, h))}${to(hue2rgb(pp, q, h - 1 / 3))}`;
}

export function monogram(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return '?';
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return trimmed.slice(0, 2).toUpperCase();
}

// box = einheitlicher quadratischer Slot (alle Logos gleich groß & zentriert),
// img = Bildgröße; freigestellte Logos füllen den Slot (fast) vollständig aus.
const CREST_SIZES = {
  xs: { box: 'w-5 h-5 text-[8px] rounded-[6px]', img: 'w-5 h-5' },
  sm: { box: 'w-7 h-7 text-[11px] rounded-[9px]', img: 'w-7 h-7' },
  md: { box: 'w-8 h-8 text-xs rounded-[10px]', img: 'w-8 h-8' },
  lg: { box: 'w-11 h-11 text-base rounded-[13px]', img: 'w-11 h-11' },
  xl: { box: 'w-[58px] h-[58px] text-2xl rounded-[16px]', img: 'w-[58px] h-[58px]' },
  hero: { box: 'w-24 h-24 text-4xl rounded-[26px]', img: 'w-24 h-24' },
} as const;

export type CrestSize = keyof typeof CREST_SIZES;

interface TeamCrestProps {
  name: string; // voller Name (für alt/title)
  shortName?: string;
  color: string;
  logoUrl?: string;
  size?: CrestSize;
  onSelect?: () => void; // gesetzt = anklickbar, öffnet die Vereinsseite
}

// Vereins-Wappen: Logo-Bild falls gepflegt, sonst Verlaufs-Monogramm im Design-Stil.
// Mit onSelect wird das Wappen zu einer Taste, die die Vereinsseite öffnet (Desktop + Handy).
export function TeamCrest({ name, shortName, color, logoUrl, size = 'md', onSelect }: TeamCrestProps) {
  const s = CREST_SIZES[size];
  const isLogo = Boolean(logoUrl);

  const inner = isLogo ? (
    <TeamLogoImg url={logoUrl!} alt={name} className={s.img} />
  ) : (
    monogram(shortName || name)
  );

  const baseClass = `${s.box} grid place-items-center shrink-0`;
  const fallbackClass = isLogo ? '' : 'font-display font-black text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,.16)]';
  const fallbackStyle = isLogo
    ? undefined
    : { background: `linear-gradient(140deg, ${color || '#22DFC9'}, ${shade(color || '#22DFC9', 0.45)})` };

  if (onSelect) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        title={`${name} – Vereinsseite öffnen`}
        className={`${baseClass} ${fallbackClass} cursor-pointer transition-transform duration-150 hover:scale-110 focus:outline-none focus:ring-2 focus:ring-brand-accent-light`}
        style={fallbackStyle}
      >
        {inner}
      </button>
    );
  }

  return (
    <span className={`${baseClass} ${fallbackClass}`} style={fallbackStyle} title={name}>
      {inner}
    </span>
  );
}

// Form-Pille (W/U/N) im Design-Stil
export function FormPill({ result, size = 'md', bare = false }: { result: 'W' | 'D' | 'L'; size?: 'sm' | 'md'; bare?: boolean }) {
  const styles: Record<string, string> = {
    W: 'bg-[rgba(67,229,160,.15)] text-hl-green-soft',
    D: 'bg-[rgba(233,196,106,.16)] text-[#F0CE77]',
    L: 'bg-[rgba(255,84,66,.15)] text-hl-red-soft',
  };
  const labels: Record<string, string> = { W: 'Sieg', D: 'Unentschieden', L: 'Niederlage' };
  const chars: Record<string, string> = { W: 'S', D: 'U', L: 'N' };
  // sm: kompakte Variante für die Anzeige direkt unter dem Vereinsnamen (mobil).
  const sizeCls = size === 'sm' ? 'w-[15px] h-[15px] rounded text-[9px]' : 'w-[22px] h-[22px] rounded-md text-[11px]';
  return (
    <span
      className={`grid place-items-center font-sans font-extrabold ${sizeCls} ${styles[result]}`}
      title={bare ? undefined : labels[result]}
    >
      {chars[result]}
    </span>
  );
}

interface PageHeaderProps {
  kicker: string;
  title: string;
  text?: string;
}

// Seitenkopf der Unterseiten (Spielplan, Tabelle, ...)
export function PageHeader({ kicker, title, text }: PageHeaderProps) {
  return (
    <div className="relative">
      <div className="relative max-w-[1320px] xl:max-w-[1600px] 2xl:max-w-[1780px] mx-auto px-4 sm:px-10 pt-10 sm:pt-13 pb-6">
        <div className="font-sans font-extrabold text-xs tracking-[3px] text-brand-accent-light uppercase hl-fade">{kicker}</div>
        <h1 className="mt-3 font-display font-black text-5xl sm:text-7xl leading-[.86] tracking-tight uppercase text-white hl-fade">
          {title}
        </h1>
        {text && <p className="mt-3.5 max-w-[560px] text-[15.5px] leading-relaxed text-hl-mute hl-fade">{text}</p>}
      </div>
    </div>
  );
}

// Modulweiter Cache der Partner: nur einmal je Seitenaufruf laden, danach zeigen
// alle Footer-Instanzen die Logos sofort (der Footer wird pro Route neu gemountet).
let partnersCache: PartnersConfig | null = null;
let partnersInflight: Promise<Partner[]> | null = null;

// Partner einmal laden und merken (Startseite, Partner-Sektion, Sponsor-Logo
// der Auszeichnung). So erscheint das Logo beim Wechsel zur Startseite sofort.
export function loadPartners(): Promise<Partner[]> {
  if (partnersCache) return Promise.resolve(partnersCache.items);
  if (!partnersInflight) {
    partnersInflight = apiFetch<PartnersConfig>('/api/twitch?resource=partners')
      .then((data) => {
        partnersCache = { items: Array.isArray(data.items) ? data.items : [] };
        return partnersCache.items;
      })
      .catch(() => {
        partnersInflight = null;
        return [] as Partner[];
      });
  }
  return partnersInflight;
}
export const cachedPartners = (): Partner[] | null => partnersCache?.items ?? null;

// Wiederverwendbarer Sponsor-/Partner-Link: rendert einen normalen Link und
// zählt jeden Klick pro Sponsor (aufgeschlüsselt nach `placement`). Überall wo
// ein Sponsor verlinkt wird, diesen Baustein nutzen – dann werden künftige
// Platzierungen automatisch mitgezählt. Ohne `href` wird nur der Inhalt gerendert.
export function SponsorLink({
  sponsorId,
  sponsorName,
  placement,
  href,
  className,
  title,
  style,
  children,
}: {
  sponsorId: string;
  sponsorName?: string;
  placement: string;
  href?: string;
  className?: string;
  title?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  if (!href) {
    return (
      <span title={title} className={className} style={style}>
        {children}
      </span>
    );
  }
  const ping = () => trackSponsorClick(sponsorId, sponsorName ?? '', placement);
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      className={className}
      style={style}
      onClick={ping}
      onAuxClick={ping}
    >
      {children}
    </a>
  );
}

// Sichtbarer Inhalt eines Logos (ohne durchsichtigen/weißen Rand), als Anteil
// von Breite/Höhe (0..1). Hochgeladene Logos haben oft viel leeren Rand –
// dadurch wirkten gleich „große" Logos unterschiedlich groß. Einmal pro URL
// berechnet und gemerkt. Klappt das Auslesen nicht (z. B. fremde Domain ohne
// CORS), bleibt es bei null → Logo wird wie bisher ungeschnitten gezeigt.
// ratio = Seitenverhältnis des Inhalts, ar = Seitenverhältnis der ganzen Datei.
type LogoBox = { x: number; y: number; w: number; h: number; ratio: number; ar: number };
const logoBoxCache = new Map<string, LogoBox | null>();
// Gemessene Logos auch über Seitenaufrufe hinweg merken → beim nächsten Besuch
// sofort richtig zugeschnitten, ohne kurzes Ausblenden.
const LOGO_BOX_KEY = 'hl:logo-box:v1';
try {
  const saved = JSON.parse(localStorage.getItem(LOGO_BOX_KEY) || '{}') as Record<string, LogoBox>;
  for (const [u, b] of Object.entries(saved)) if (b && typeof b.ar === 'number') logoBoxCache.set(u, b);
} catch {
  /* kein Speicher verfügbar → es wird eben neu gemessen */
}
function rememberLogoBox(url: string, box: LogoBox) {
  try {
    const saved = JSON.parse(localStorage.getItem(LOGO_BOX_KEY) || '{}') as Record<string, LogoBox>;
    saved[url] = box;
    localStorage.setItem(LOGO_BOX_KEY, JSON.stringify(saved));
  } catch {
    /* egal – nur ein Merkzettel */
  }
}

function measureLogo(url: string): Promise<LogoBox | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const nw = img.naturalWidth;
        const nh = img.naturalHeight;
        if (!nw || !nh) return resolve(null);
        const k = Math.min(1, 400 / Math.max(nw, nh));
        const cw = Math.max(1, Math.round(nw * k));
        const ch = Math.max(1, Math.round(nh * k));
        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, cw, ch);
        const d = ctx.getImageData(0, 0, cw, ch).data;
        // Hat das Bild einen durchsichtigen Rand? Sonst zählt (fast) Weiß als Rand.
        const corner = d[3] < 16 || d[(cw - 1) * 4 + 3] < 16;
        const isBg = (i: number) =>
          d[i + 3] < 16 || (!corner && d[i] > 244 && d[i + 1] > 244 && d[i + 2] > 244);
        let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
        for (let y = 0; y < ch; y++) {
          for (let x = 0; x < cw; x++) {
            if (!isBg((y * cw + x) * 4)) {
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
            }
          }
        }
        if (x1 < 0) return resolve(null);
        const box = { x: x0 / cw, y: y0 / ch, w: (x1 - x0 + 1) / cw, h: (y1 - y0 + 1) / ch };
        resolve({ ...box, ratio: (box.w * nw) / (box.h * nh), ar: nw / nh });
      } catch {
        resolve(null); // Canvas „tainted" (kein CORS) → ungeschnitten anzeigen
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function useLogoBox(url: string): LogoBox | null | undefined {
  const [box, setBox] = React.useState<LogoBox | null | undefined>(() =>
    logoBoxCache.has(url) ? logoBoxCache.get(url) : undefined
  );
  React.useEffect(() => {
    if (!url) return;
    if (logoBoxCache.has(url)) {
      setBox(logoBoxCache.get(url));
      return;
    }
    let alive = true;
    measureLogo(url).then((b) => {
      logoBoxCache.set(url, b);
      if (b) rememberLogoBox(url, b);
      if (alive) setBox(b);
    });
    return () => {
      alive = false;
    };
  }, [url]);
  return box;
}

// Vereinslogo, zugeschnitten auf seinen sichtbaren Inhalt und mittig in eine
// QUADRATISCHE Box eingepasst: Die äußersten Kanten (links/rechts/oben/unten)
// jedes Logos füllen dieselbe Box – egal wie viel durchsichtigen Rand die
// hochgeladene Datei hat. Zwei runde Wappen sind so immer gleich groß.
// Größe (und z. B. drop-shadow) kommen über className/style; die Box muss
// quadratisch sein (w-12 h-12, 15cqw × 15cqw, aspect-square …).
export function TeamLogoImg({
  url,
  alt = '',
  className = '',
  style,
}: {
  url: string;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const box = useLogoBox(url);
  if (!box) {
    // Noch nicht vermessen (kurz unsichtbar) bzw. nicht messbar (wie bisher, ungeschnitten).
    return (
      <img
        src={url}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className={`object-contain ${className}`}
        style={box === undefined ? { ...style, opacity: 0 } : style}
      />
    );
  }
  // Lage/Größe der ganzen Datei in % der Box, so dass der Inhalt mit seiner
  // längeren Seite genau die Box füllt und mittig sitzt.
  const wide = box.ratio >= 1;
  const imgW = wide ? 100 / box.w : (100 / box.h) * box.ar;
  const imgH = wide ? 100 / box.w / box.ar : 100 / box.h;
  const left = (100 - box.w * imgW) / 2 - box.x * imgW;
  const top = (100 - box.h * imgH) / 2 - box.y * imgH;
  return (
    <span
      role={alt ? 'img' : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      className={`relative block shrink-0 overflow-hidden ${className}`}
      style={style}
    >
      <img
        src={url}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        className="absolute max-w-none"
        style={{ width: `${imgW}%`, height: `${imgH}%`, left: `${left}%`, top: `${top}%` }}
      />
    </span>
  );
}

// Ein einzelnes Partner-Logo. Drei Varianten:
// - Standard: farbig hochgeladen, per CSS grau dargestellt und erst beim Hovern
//   farbig (auf Touch-Geräten dauerhaft farbig).
// - `glow` = Hauptpartner: IMMER farbig (PC + Handy); auf dem Handy leuchtet es
//   dauerhaft, auf dem PC beim Hovern (dann auch etwas größer).
// - `softColor` = Bank-/Ausrüstungspartner: IMMER farbig (PC + Handy), KEIN
//   Dauer-Glow; beim Hovern nur ein dezentes Leuchten.
// Größe: `size` = [Handy, ab sm] als { h: Höhe des SICHTBAREN Logos, w: max.
// Breite } in px. Das Logo wird auf seinen echten Inhalt zugeschnitten, damit
// alle Logos unabhängig vom Rand in der hochgeladenen Datei gleich wirken.
type LogoSize = { h: number; w: number };
function PartnerLogo({
  partner,
  size,
  glow = false,
  softColor = false,
  balance = false,
}: {
  partner: Partner;
  size: [LogoSize, LogoSize];
  glow?: boolean;
  softColor?: boolean;
  /** Optisch gleich groß in einer Reihe mit breiten Schriftzügen: kompakte
   *  (runde/quadratische) Logos werden höher, damit sie nicht winzig wirken. */
  balance?: boolean;
}) {
  const sm = useMediaQuery('(min-width: 640px)');
  const { h: baseH, w: maxW } = sm ? size[1] : size[0];
  const box = useLogoBox(partner.logoUrl);
  const maxH = balance && box ? Math.round(baseH * Math.min(1.6, Math.max(0.85, Math.pow(box.ratio / 4.5, -0.35)))) : baseH;
  const cls = glow
    ? 'hl-partner-main-logo'
    : softColor
      ? 'hl-partner-color-logo'
      : 'hl-partner-logo grayscale brightness-[.45] contrast-[1.1] opacity-90 transition duration-300 ease-out hover:grayscale-0 hover:brightness-100 hover:contrast-100 hover:opacity-100 hover:scale-105';

  let inner: React.ReactNode;
  if (box) {
    // Sichtbaren Ausschnitt auf maxH × maxW einpassen (Seitenverhältnis bleibt).
    let h = maxH;
    let w = h * box.ratio;
    if (w > maxW) {
      w = maxW;
      h = w / box.ratio;
    }
    inner = (
      <span className={`${cls} relative block overflow-hidden`} style={{ width: w, height: h }}>
        <img
          src={partner.logoUrl}
          alt={partner.name || 'Partner'}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute max-w-none"
          style={{ width: w / box.w, height: h / box.h, left: -(box.x * w) / box.w, top: -(box.y * h) / box.h }}
        />
      </span>
    );
  } else {
    // Noch nicht vermessen / nicht messbar → wie bisher, ohne Zuschnitt.
    inner = (
      <img
        src={partner.logoUrl}
        alt={partner.name || 'Partner'}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className={`${cls} w-auto object-contain`}
        style={{ height: maxH, maxWidth: maxW, opacity: box === undefined ? 0 : undefined }}
      />
    );
  }
  return (
    <SponsorLink
      sponsorId={partner.id}
      sponsorName={partner.name}
      placement="partners"
      href={partner.linkUrl}
      title={partner.name}
      className="inline-flex items-center justify-center"
    >
      {inner}
    </SponsorLink>
  );
}

// Logo ohne eingebackenen Rand, eingepasst in maxH × maxW (z. B. Partner-Seite).
export function TrimmedLogo({ url, alt, maxH, maxW, className = '' }: { url: string; alt: string; maxH: number; maxW: number; className?: string }) {
  const box = useLogoBox(url);
  if (box) {
    let h = maxH;
    let w = h * box.ratio;
    if (w > maxW) {
      w = maxW;
      h = w / box.ratio;
    }
    return (
      <span className={`relative block overflow-hidden ${className}`} style={{ width: w, height: h }}>
        <img
          src={url}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute max-w-none"
          style={{ width: w / box.w, height: h / box.h, left: -(box.x * w) / box.w, top: -(box.y * h) / box.h }}
        />
      </span>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={`w-auto object-contain ${className}`}
      style={{ height: maxH, maxWidth: maxW, opacity: box === undefined ? 0 : undefined }}
    />
  );
}

// Logo-Größen (sichtbarer Inhalt): Hauptpartner klar am größten; Bank- und
// Ausrüstungspartner identisch; normale Partner etwas kleiner.
const SIZE_MAIN: [LogoSize, LogoSize] = [{ h: 120, w: 300 }, { h: 170, w: 460 }];
const SIZE_DUO: [LogoSize, LogoSize] = [{ h: 40, w: 220 }, { h: 50, w: 250 }];
const SIZE_REST: [LogoSize, LogoSize] = [{ h: 36, w: 170 }, { h: 44, w: 190 }];

// Hauptpartner auch aus Altdaten erkennen, die noch `main:true` statt `tier`
// gespeichert haben.
function isMainPartner(p: Partner): boolean {
  return p.tier === 'main' || (p as unknown as { main?: boolean }).main === true;
}

// Partner-/Sponsoren-Sektion ganz unten auf jeder öffentlichen Seite. Der
// Hauptpartner steht ganz oben – am größten, immer farbig und leuchtend, hebt
// sich klar ab. Darunter der Bankpartner (mit eigener Überschrift), darunter das
// normale Raster. Leere Liste ⇒ die Sektion wird nicht gerendert.
export function PartnerSection() {
  const [partners, setPartners] = React.useState<Partner[]>(partnersCache?.items ?? []);

  React.useEffect(() => {
    if (partnersCache) return; // schon geladen
    void loadPartners().then(setPartners);
  }, []);

  const withLogo = partners.filter((p) => p.logoUrl);
  if (withLogo.length === 0) return null;
  const mains = withLogo.filter(isMainPartner);
  const banks = withLogo.filter((p) => p.tier === 'bank');
  const gears = withLogo.filter((p) => p.tier === 'gear');
  const rest = withLogo.filter((p) => !isMainPartner(p) && p.tier !== 'bank' && p.tier !== 'gear');

  return (
    <section className="bg-[linear-gradient(180deg,#e2e8fb_0%,#ccd6f2_100%)] text-[#0b0b0f]">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-10 py-8 sm:py-12">
        {/* Durchgehender, gleichmäßiger vertikaler Rhythmus (überall derselbe
            Abstand). Reihenfolge: ganz oben die große „Hauptpartner"-Überschrift
            + Logo, direkt darunter der Bankpartner (Überschrift im selben
            kursiv-fetten Stil, blau & etwas kleiner) und – nur falls es weitere,
            kleinere Sponsoren gibt – ganz unten die „Partner"-Überschrift mit den
            übrigen Logos. */}
        <div className="flex flex-col items-center gap-3 sm:gap-4">
          {/* Hauptüberschrift ganz oben: „Hauptpartner" – groß, kursiv und gold
              schimmernd, im Stil des früheren „Partner"-Titels. Darunter das
              immer farbige, leuchtende Hauptpartner-Logo (klickbar). Eingebackener
              Rand im Logo wird automatisch weggeschnitten (PartnerLogo), daher
              feste, gleichmäßige Abstände. */}
          {mains.length > 0 && (
            <>
              <h2 className="hl-partner-hero text-center font-sans font-black italic text-4xl sm:text-5xl tracking-tight px-3 sm:px-4">
                {mains[0].label.trim() || 'Hauptpartner'}
              </h2>
              <div className="flex flex-wrap items-center justify-center gap-x-16 sm:gap-x-24 gap-y-6 py-2 sm:py-3">
                {mains.map((p) => (
                  <PartnerLogo key={p.id} partner={p} size={SIZE_MAIN} glow />
                ))}
              </div>
            </>
          )}

          {/* Bankpartner, Schuh- & Ausrüstungspartner und (bis zu einem) weiterer
              Partner – direkt unter dem Hauptpartner in EINER Reihe, gleich breite
              Spalten (Maik 10.12.: Reach Café gleich groß daneben). Überschrift im
              Hauptpartner-Stil, je in der Farbe des Partners (Bank blau,
              Ausrüstung grün, Partner schwarz); Logos optisch gleich groß
              (balance), alle auf einer Linie. Am Handy untereinander. Gibt es
              mehrere weitere Partner, bekommen sie wie bisher ein eigenes Raster. */}
          {(() => {
            const restInRow = rest.length === 1 ? rest : [];
            const restBelow = rest.length === 1 ? [] : rest;
            const row = [
              ...banks.map((p) => ({ p, cls: 'hl-partner-bank', title: p.label })),
              ...gears.map((p) => ({ p, cls: 'hl-partner-gear', title: p.label })),
              ...restInRow.map((p) => ({ p, cls: 'hl-partner-title', title: 'Partner' })),
            ];
            const cols = row.length >= 3 ? 'lg:grid-cols-3 max-w-[1240px] lg:gap-x-6' : row.length === 2 ? 'lg:grid-cols-2 max-w-[1000px] lg:gap-x-20' : 'max-w-[1000px]';
            return (
              <>
                {row.length > 0 && (
                  <div className={`grid grid-cols-1 ${cols} gap-y-7 w-full`}>
                    {row.map(({ p, cls, title }) => (
                      <div key={p.id} className="flex flex-col items-center gap-3 sm:gap-4 min-w-0">
                        {title && (
                          <span
                            className={`${cls} text-center font-sans font-black italic text-2xl sm:text-3xl ${row.length >= 3 ? 'lg:text-[20px] xl:text-[24px] lg:px-1.5' : ''} tracking-tight px-3 sm:px-4 whitespace-nowrap`}
                          >
                            {title}
                          </span>
                        )}
                        <div className="h-[64px] sm:h-[80px] flex items-center justify-center">
                          <PartnerLogo partner={p} size={SIZE_DUO} softColor balance />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Mehrere weitere Partner: „Partner"-Überschrift mit eigenem Raster darunter. */}
                {restBelow.length > 0 && (
                  <>
                    <h2 className="hl-partner-title text-center font-sans font-black italic text-3xl sm:text-4xl tracking-tight px-3 sm:px-4">
                      Partner
                    </h2>
                    <div className="flex flex-wrap items-center justify-center gap-x-12 sm:gap-x-16 gap-y-8">
                      {restBelow.map((p) => (
                        <PartnerLogo key={p.id} partner={p} size={SIZE_REST} />
                      ))}
                    </div>
                  </>
                )}
              </>
            );
          })()}
        </div>
      </div>
    </section>
  );
}

// „Partner werden"-Balken unter dem Partnerbereich – auf jeder öffentlichen
// Seite, sobald das Partnerprogramm im Backoffice eingeschaltet ist. Führt zur
// Landingpage /partner (dort selbst ausgeblendet).
export function PartnerCta({ onNavigatePath }: { onNavigatePath?: (path: string) => void }) {
  const [active, setActive] = React.useState(() => cachedPartnerProgram()?.active === true);
  React.useEffect(() => {
    void loadPartnerProgram().then((c) => setActive(c?.active === true));
  }, []);
  if (!active || /^\/partner/i.test(window.location.pathname)) return null;
  // Die neue Partnerseite ist eine eigene HTML-Datei: richtig laden statt in der App umschalten.
  const go = () => (onNavigatePath && !PARTNER_SEITE_NEU ? onNavigatePath('/partner') : window.location.assign('/partner'));
  return (
    <section className="relative overflow-hidden border-t border-[#F2C14E]/25" style={{ background: 'linear-gradient(100deg,#0d0b05 0%,#1c160a 45%,#0d0b05 100%)' }}>
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 w-1/3"
        style={{ background: 'linear-gradient(90deg, transparent, rgba(242,193,78,.16), transparent)' }}
        initial={{ left: '-35%' }}
        animate={{ left: '120%' }}
        transition={{ duration: 3.4, repeat: Infinity, repeatDelay: 4, ease: 'easeInOut' }}
      />
      <div className="relative max-w-[1320px] mx-auto px-4 sm:px-10 py-6 sm:py-7 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-8">
        <div className="flex items-center gap-4 min-w-0 flex-1">
          <span className="shrink-0 grid place-items-center w-12 h-12 rounded-2xl bg-[#F2C14E] text-black shadow-[0_10px_30px_-8px_rgba(242,193,78,.6)]">
            <Handshake className="w-6 h-6" />
          </span>
          <div className="min-w-0">
            <div className="font-display font-black uppercase text-white text-[22px] sm:text-[26px] leading-none tracking-tight">
              Partner <span className="text-[#F2C14E]">werden</span>
            </div>
          </div>
        </div>
        <button
          onClick={go}
          className="shrink-0 inline-flex items-center justify-center gap-2 rounded-2xl bg-[#F2C14E] px-6 py-3.5 font-display font-black uppercase tracking-wide text-[16px] text-black cursor-pointer transition-transform duration-150 hover:brightness-105 active:scale-[.98]"
        >
          Partner werden <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </section>
  );
}

interface FooterProps {
  onNavigate: (tab: ActiveTab) => void;
  // Navigation zu Nicht-Tab-Seiten (Impressum/Datenschutz) über den rohen Pfad.
  onNavigatePath?: (path: string) => void;
  barOnly?: boolean; // nur die Schlussleiste, ohne Partner (Gedenkseite)
}

export function Footer({ onNavigate, onNavigatePath, barOnly = false }: FooterProps) {
  // Dauerhafter „App installieren"-Zugang – auch wenn das Auto-Banner weggeklickt
  // wurde. Bei bereits installierter App (Standalone) ausgeblendet.
  const { isStandalone, openHelp } = useInstall();
  const links: { label: string; tab: ActiveTab }[] = [
    { label: 'SPIELPLAN', tab: 'spielplan' },
    { label: 'TABELLE', tab: 'tabelle' },
    { label: 'HERO ONE', tab: 'heroone' },
    { label: 'STATISTIKEN', tab: 'statistiken' },
  ];
  const legalLinks: { label: string; path: string }[] = [
    { label: 'IMPRESSUM', path: '/impressum' },
    { label: 'DATENSCHUTZ', path: '/datenschutz' },
  ];
  return (
    <>
      {!barOnly && <PartnerSection />}
      {!barOnly && <PartnerCta onNavigatePath={onNavigatePath} />}
      <footer className="border-t border-white/[.07] bg-[#080b09]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-10 py-7 flex items-center justify-between gap-6 flex-wrap">
        <div className="flex items-center gap-3">
          <img src="/assets/hero-league-logo.png" alt="Hero League" className="h-7 w-auto opacity-90" />
          <span className="font-sans font-semibold text-xs text-hl-faint">© 2026 HERO LEAGUE · ALLE RECHTE VORBEHALTEN</span>
        </div>
        <div className="flex gap-5 sm:gap-6 flex-wrap">
          {links.map((l) => (
            <button
              key={l.tab}
              onClick={() => onNavigate(l.tab)}
              className="font-sans font-semibold text-xs tracking-wider text-hl-dim hover:text-hl-text transition-[color,transform] duration-150 ease-out active:scale-[.97] cursor-pointer"
            >
              {l.label}
            </button>
          ))}
          {onNavigatePath && (
            <button
              onClick={() => onNavigatePath('/season2')}
              className="font-sans font-semibold text-xs tracking-wider text-brand-accent-light hover:text-white transition-[color,transform] duration-150 ease-out active:scale-[.97] cursor-pointer"
            >
              SEASON 2 ANMELDUNG
            </button>
          )}
          {onNavigatePath &&
            legalLinks.map((l) => (
              <button
                key={l.path}
                onClick={() => onNavigatePath(l.path)}
                className="font-sans font-semibold text-xs tracking-wider text-hl-faint hover:text-hl-text transition-[color,transform] duration-150 ease-out active:scale-[.97] cursor-pointer"
              >
                {l.label}
              </button>
            ))}
          {!isStandalone && (
            <button
              onClick={openHelp}
              className="inline-flex items-center gap-1.5 font-sans font-semibold text-xs tracking-wider text-brand-accent-light hover:text-white transition-[color,transform] duration-150 ease-out active:scale-[.97] cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5" />
              APP INSTALLIEREN
            </button>
          )}
        </div>
        </div>
      </footer>
    </>
  );
}

// Aktuelle Live-Minute aus dem Anstoß-Zeitstempel, tickt selbstständig weiter.
// Ohne Zeitstempel (0) blenden die Aufrufer die Minute einfach aus.
export function useLiveMinute(liveStartedAt?: string | null): number {
  const [minute, setMinute] = React.useState(0);

  React.useEffect(() => {
    if (!liveStartedAt) {
      setMinute(0);
      return;
    }
    const compute = () => {
      const elapsedMs = Date.now() - new Date(liveStartedAt).getTime();
      const elapsedMin = Math.floor(elapsedMs / 60000) + 1;
      setMinute(elapsedMin > 90 ? 90 : elapsedMin < 1 ? 1 : elapsedMin);
    };
    compute();
    const interval = setInterval(compute, 10000);
    return () => clearInterval(interval);
  }, [liveStartedAt]);

  return minute;
}

// Restsekunden eines Countdowns aus Anpfiff-Zeitstempel + Spieldauer. Gibt null
// zurück, wenn keine Dauer gesetzt ist (dann zählt die klassische Live-Minute).
// Tickt sekündlich, damit die mm:ss-Anzeige flüssig läuft.
// `allowNegative`: läuft der Countdown bei 0 weiter ins Minus (für den
// Schiedsrichtermodus und die Live-Anzeigen – kein Auto-Abpfiff, die
// Nachspielzeit läuft als +m:ss mit).
// Standard bleibt bei 0 gekappt (öffentliche Anzeige zeigt nie Minuszeit).
export function useCountdown(
  liveStartedAt?: string | null,
  durationMinutes?: number | null,
  pausedAt?: string | null,
  allowNegative = false
): number | null {
  const [remaining, setRemaining] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!liveStartedAt || !durationMinutes) {
      setRemaining(null);
      return;
    }
    const total = durationMinutes * 60;
    const startMs = new Date(liveStartedAt).getTime();
    const clamp = (v: number) => (allowNegative ? v : Math.max(0, v));
    // Pausiert: eingefrorener Reststand (Pausen-Zeitpunkt minus Anpfiff).
    if (pausedAt) {
      const elapsed = Math.floor((new Date(pausedAt).getTime() - startMs) / 1000);
      setRemaining(clamp(total - elapsed));
      return;
    }
    const compute = () => {
      const elapsed = Math.floor((Date.now() - startMs) / 1000);
      setRemaining(clamp(total - elapsed));
    };
    compute();
    const id = setInterval(compute, 1000);
    return () => clearInterval(id);
  }, [liveStartedAt, durationMinutes, pausedAt, allowNegative]);

  return remaining;
}

// Sekunden als m:ss darstellen (z. B. 8:00, 0:09). Negative Werte = Nachspielzeit
// nach Ablauf der Spielzeit – die läuft wieder hoch mit „+", z. B. +0:05.
export function formatClock(seconds: number): string {
  const over = seconds < 0;
  const abs = Math.abs(seconds);
  const m = Math.floor(abs / 60);
  const s = abs % 60;
  return `${over ? '+' : ''}${m}:${String(s).padStart(2, '0')}`;
}

// Live-Uhr eines Spiels: zählt von der Spieldauer (Standard 8:00) sekundengenau
// herunter – genau wie beim Schiedsrichter. Nach 0:00 läuft die Nachspielzeit
// als +0:01, +0:02 … weiter (`overtime` = true → andere Farbe).
export function useMatchClock(
  liveStartedAt?: string | null,
  durationMinutes?: number | null,
  pausedAt?: string | null
): { label: string; overtime: boolean; paused: boolean } | null {
  const remaining = useCountdown(liveStartedAt, durationMinutes || GAME_MINUTES, pausedAt, true);
  if (remaining === null) return null;
  return { label: formatClock(remaining), overtime: remaining < 0, paused: !!pausedAt };
}

// Live-Badge für Match-Karten (Startseite, Stream, Testspiel): Countdown m:ss,
// Nachspielzeit in Gold.
export function LiveBadge({
  liveStartedAt,
  durationMinutes,
  pausedAt,
}: {
  liveStartedAt?: string | null;
  durationMinutes?: number | null;
  pausedAt?: string | null;
}) {
  const clock = useMatchClock(liveStartedAt, durationMinutes, pausedAt);
  const text = clock ? `${clock.paused ? '⏸ ' : ''}${clock.label}` : undefined;
  return <MatchStatusBadge status="live" liveLabel={text} overtime={!!clock?.overtime} />;
}

// Kleines „Feld 1"/„Feld 2"-Schild für Spielkarten – damit Spieler & Zuschauer
// sehen, auf welchem Platz (und in welchem Stream) ein Spiel läuft. Ohne
// hinterlegtes Feld wird nichts angezeigt.
export function FieldTag({ field, className = '' }: { field?: number | null; className?: string }) {
  if (typeof field !== 'number' || field < 1) return null;
  return (
    <span
      className={`inline-flex items-center shrink-0 px-2 py-0.5 rounded-md border border-[rgba(34,223,201,.35)] bg-[rgba(34,223,201,.08)] font-sans font-extrabold text-[10px] tracking-[1px] uppercase text-brand-accent-light whitespace-nowrap ${className}`}
    >
      Feld {field}
    </span>
  );
}

// Status-Badge für Match-Karten
export function MatchStatusBadge({
  status,
  liveMinute,
  liveLabel,
  overtime,
}: {
  status: 'geplant' | 'live' | 'beendet';
  liveMinute?: number;
  liveLabel?: string;
  overtime?: boolean;
}) {
  if (status === 'live') {
    const text = liveLabel ?? (liveMinute ? `${liveMinute}'` : '');
    return (
      <span className="px-2.5 py-1 rounded-md font-sans font-extrabold text-[9.5px] tracking-[1.2px] bg-[rgba(255,84,66,.15)] text-hl-red-soft whitespace-nowrap">
        ● LIVE{text ? ' ' : ''}{text && <span className={`tabular-nums ${overtime ? 'text-[#FFC53D]' : ''}`}>{text}</span>}
      </span>
    );
  }
  if (status === 'beendet') {
    return (
      <span className="px-2.5 py-1 rounded-md font-sans font-extrabold text-[9.5px] tracking-[1.2px] bg-white/[.06] text-hl-mute">
        BEENDET
      </span>
    );
  }
  return (
    <span className="px-2.5 py-1 rounded-md font-sans font-extrabold text-[9.5px] tracking-[1.2px] bg-[rgba(34,223,201,.12)] text-brand-accent-light">
      ANSTOSS
    </span>
  );
}

// Kurzform des Datums: "14.08."
export function shortDate(dateStr: string): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
}

export function crestFromTeam(team: Team | undefined, size: CrestSize = 'md', onSelect?: () => void) {
  if (!team) return null;
  return (
    <TeamCrest
      name={team.name}
      shortName={team.shortName}
      color={team.logoColor}
      logoUrl={team.logoUrl}
      size={size}
      onSelect={onSelect}
    />
  );
}

// Bild, das per Klick als Lightbox vergrößert wird – gleiches Muster wie die Spieler-Portraits.
// Wird z.B. für das große Vereins-Logo auf der Team-Seite genutzt.
export function ImageZoom({
  src,
  alt,
  className,
  zoomClassName,
  style,
  logo = false,
}: {
  src: string;
  alt: string;
  className?: string; // Darstellung im normalen Fluss
  zoomClassName?: string; // Darstellung in der Lightbox
  style?: React.CSSProperties; // z.B. Team-Farbe am Rand
  logo?: boolean; // Vereinslogo: im Fluss auf den sichtbaren Inhalt zugeschnitten (TeamLogoImg)
}) {
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={`${alt} – vergrößern`}
        className="shrink-0 cursor-zoom-in transition-transform duration-150 hover:scale-105 focus:outline-none focus:ring-2 focus:ring-brand-accent-light rounded-2xl"
      >
        {logo ? (
          <TeamLogoImg url={src} alt={alt} className={className} style={style} />
        ) : (
          <img src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" className={className} style={style} />
        )}
      </button>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
              onClick={() => setOpen(false)}
              role="dialog"
              aria-modal="true"
              aria-label={alt}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              <motion.div
                className="relative flex flex-col items-center"
                onClick={(e) => e.stopPropagation()}
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Schließen"
                  className="absolute -top-3 -right-3 z-10 w-9 h-9 rounded-full bg-brand-deep border border-white/20 text-hl-soft hover:text-white flex items-center justify-center shadow-lg cursor-pointer active:scale-90 transition-transform"
                >
                  <X className="w-4 h-4" />
                </button>
                <img
                  src={src}
                  alt={alt}
                  referrerPolicy="no-referrer"
                  className={zoomClassName ?? 'w-64 sm:w-80 max-w-[80vw] max-h-[80vh] object-contain'}
                />
                <span className="mt-4 font-display font-black text-lg text-white uppercase tracking-tight text-center">
                  {alt}
                </span>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Akkordeon: aufgeräumte „dicke Tasten", von denen immer nur eine offen ist.
// Wird im Backoffice genutzt, damit man nicht endlos scrollen muss.
// ---------------------------------------------------------------------------

// Metadaten eines Abschnitts – dienen der Admin-Suche (selbst-registrierend).
interface AccordionSectionMeta {
  id: string;
  title: string;
  subtitle?: string;
  category?: string;
  order?: number; // Reihenfolge in der Seitenleiste (klein = oben), sonst Einbau-Reihenfolge
}
// Menüpunkte einer Rubrik in fester Reihenfolge (order, dann Registrierung).
const byOrder = (list: AccordionSectionMeta[]) =>
  list.map((s, i) => ({ s, i })).sort((a, b) => (a.s.order ?? 50) - (b.s.order ?? 50) || a.i - b.i).map((x) => x.s);

interface AccordionContextValue {
  openId: string | null;
  toggle: (id: string) => void;
  activeCategory: string | null;
  // Selbst-Registrierung der Abschnitte, damit die Admin-Suche immer alle
  // vorhandenen Menüpunkte kennt (auch neu hinzugefügte).
  register: (m: AccordionSectionMeta) => void;
  unregister: (id: string) => void;
  // Direkt zu einem Abschnitt springen: passende Rubrik aktivieren, aufklappen,
  // hinscrollen.
  openSection: (id: string, category?: string | null) => void;
  scrollTargetId: string | null;
  clearScrollTarget: () => void;
  // Aufgeräumte Ansicht: rechts wird NUR der links gewählte Abschnitt gezeigt
  // (kein Stapel von Aufklapp-Köpfen). Aktiv, sobald es Rubriken gibt (Backoffice).
  singleView: boolean;
}

const AccordionContext = React.createContext<AccordionContextValue | null>(null);

// Eine Rubrik (Reiter) im Backoffice, z. B. „Startseite" oder „Spiele & Liga".
export interface AccordionCategory {
  id: string;
  label: string;
}

// Gruppiert mehrere AccordionSection; sorgt dafür, dass immer nur eine offen ist.
// Standardmäßig ist alles zugeklappt (defaultOpenId = null). Werden `categories`
// übergeben, erscheint oben eine Reiter-Leiste und es sind nur die Abschnitte der
// aktiven Rubrik sichtbar – so bleibt das Backoffice übersichtlich.
// Interne Kennung der „Übersicht“ (Backend-Startseite). Bewusst ein Sonderwert,
// damit er nicht mit einer echten Rubrik kollidiert.
const DASH_ID = '__start__';

// Icon je Rubrik für das Handy-Dock (Team-App-Look). Fallback: Stern.
const CAT_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  [DASH_ID]: LayoutDashboard,
  team: Star,
  spieltag: CalendarDays,
  liga: Shield,
  auszeichnungen: Award,
  livestream: Radio,
  website: Globe,
  partner: Handshake,
  buchungen: ClipboardList,
  fans: Ticket,
  zugaenge: KeyRound,
  spiele: Trophy,
};
// Kurzlabel fürs Dock: „★ Intern“→„Intern“, „Spiele & Liga“→„Spiele“.
const shortCatLabel = (label: string) => label.replace(/^★\s*/, '').replace(/^Zuschauer-/, '').split(' & ')[0];

export function AccordionGroup({
  children,
  defaultOpenId = null,
  categories,
  searchable = false,
  searchPlaceholder = 'Was möchtest du tun? (z. B. „Tore eintragen“, „Kader“, „Highlights“)',
  dashboard,
  dashboardLabel = 'Übersicht',
}: {
  children: React.ReactNode;
  defaultOpenId?: string | null;
  categories?: AccordionCategory[];
  searchable?: boolean; // zeigt oben ein Suchfeld, das direkt zum Menüpunkt springt
  searchPlaceholder?: string;
  dashboard?: React.ReactNode; // Backend-Startseite (Übersicht) – erste Rubrik
  dashboardLabel?: string;
}) {
  const [openId, setOpenId] = React.useState<string | null>(defaultOpenId);
  const [activeCategory, setActiveCategory] = React.useState<string | null>(
    dashboard ? DASH_ID : categories?.[0]?.id ?? null
  );
  const [sections, setSections] = React.useState<AccordionSectionMeta[]>([]);
  const [scrollTargetId, setScrollTargetId] = React.useState<string | null>(null);

  const toggle = React.useCallback((id: string) => {
    setOpenId((current) => (current === id ? null : id));
  }, []);
  const register = React.useCallback((m: AccordionSectionMeta) => {
    setSections((prev) => [...prev.filter((s) => s.id !== m.id), m]);
  }, []);
  const unregister = React.useCallback((id: string) => {
    setSections((prev) => prev.filter((s) => s.id !== id));
  }, []);
  const openSection = React.useCallback((id: string, category?: string | null) => {
    if (category != null) setActiveCategory(category);
    setOpenId(id);
    setScrollTargetId(id);
  }, []);
  const clearScrollTarget = React.useCallback(() => setScrollTargetId(null), []);

  const selectCategory = React.useCallback((id: string) => {
    setActiveCategory(id);
    setOpenId(null); // Beim Reiter-Wechsel alles zuklappen – jeder Reiter startet frisch.
  }, []);

  // Handy-Zurück (iPhone/Android): Ist man NICHT auf der Übersicht, führt „zurück“
  // eine Ebene hoch – zurück auf die Backend-Startseite. Erst dort verlässt der
  // nächste Zurück-Schritt das Backoffice (über die normale Browser-History).
  useBackClose(!!dashboard && activeCategory !== DASH_ID, () => {
    setActiveCategory(DASH_ID);
    setOpenId(null);
  });

  // Rubriken ohne sichtbaren Menüpunkt (z. B. wegen fehlender Rechte) ausblenden.
  const filled = (categories ?? []).filter((c) => sections.some((s) => s.category === c.id));
  const allCategories: AccordionCategory[] = dashboard ? [{ id: DASH_ID, label: dashboardLabel }, ...filled] : filled;
  const categoryLabel = (id?: string) => allCategories.find((c) => c.id === id)?.label ?? '';
  const isDash = !!dashboard && activeCategory === DASH_ID;
  // Aufgeräumte Einzelansicht nur am PC (ab sm) – dort steuert die linke Sidebar,
  // welcher Bereich rechts steht. Am Handy bleiben die Aufklapp-Köpfe die Navigation.
  const [isDesktop, setIsDesktop] = React.useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 640px)').matches
  );
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 640px)');
    const on = () => setIsDesktop(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const singleView = isDesktop && allCategories.length > 0;

  // Aufgeräumte Ansicht: beim Wechsel in eine Rubrik automatisch ihren ersten
  // Menüpunkt öffnen, damit rechts sofort Inhalt steht (statt leerer Fläche).
  React.useEffect(() => {
    if (!singleView || isDash || activeCategory == null) return;
    const openBelongs = openId != null && sections.some((s) => s.id === openId && s.category === activeCategory);
    if (openBelongs) return;
    const first = byOrder(sections.filter((s) => s.category === activeCategory))[0];
    if (first) setOpenId(first.id);
  }, [singleView, isDash, activeCategory, sections, openId]);

  // Aktive „Pille" im Handy-Dock: eine dauerhafte Kachel, die NUR horizontal zur
  // aktiven Rubrik gleitet (Position gemessen). Bewusst kein layoutId – das
  // konnte beim Umschalten mal schräg „von unten" reinspringen, wenn zwischen
  // den Messungen gescrollt/umgebrochen wurde.
  const dockScrollRef = React.useRef<HTMLDivElement>(null);
  const [pill, setPill] = React.useState<{ x: number; width: number } | null>(null);
  const measurePill = React.useCallback(() => {
    const c = dockScrollRef.current;
    if (!c || activeCategory == null) return;
    const el = c.querySelector<HTMLElement>(`[data-cat="${activeCategory}"]`);
    if (el) setPill({ x: el.offsetLeft, width: el.offsetWidth });
  }, [activeCategory]);
  React.useLayoutEffect(() => {
    measurePill();
  }, [measurePill, allCategories.length]);
  React.useEffect(() => {
    window.addEventListener('resize', measurePill);
    return () => window.removeEventListener('resize', measurePill);
  }, [measurePill]);

  return (
    <AccordionContext.Provider
      value={{ openId, toggle, activeCategory, register, unregister, openSection, scrollTargetId, clearScrollTarget, singleView }}
    >
      {searchable && (
        <AdminSectionSearch
          sections={sections}
          categoryLabel={categoryLabel}
          onPick={openSection}
          placeholder={searchPlaceholder}
        />
      )}

      {allCategories.length > 0 && (
        <>
          {/* Handy: Dock unten im Team-App-Look – dicker, mit fliegender Pille.
              Per Portal direkt an <body>, damit es WIRKLICH bildschirm-fest ganz
              unten sitzt (kein Eltern-Element als Bezug) und voll deckend ist –
              beim Scrollen sieht man nichts mehr darunter. */}
          {typeof document !== 'undefined' &&
            createPortal(
              <nav
                className="sm:hidden fixed inset-x-0 bottom-0 z-40 bg-[#0A1210] border-t border-white/10 px-2 pt-2 shadow-[0_-8px_24px_rgba(0,0,0,.45)]"
                style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.5rem)' }}
                aria-label="Backoffice-Bereiche"
              >
                <div
                  ref={dockScrollRef}
                  className="relative flex gap-1 py-1.5 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,transparent,#000_14px,#000_calc(100%-14px),transparent)]"
                >
                  {/* Eine dauerhafte Pille, gleitet nur horizontal zur aktiven Kachel */}
                  {pill && (
                    <motion.div
                      className="absolute top-1.5 bottom-1.5 left-0 rounded-2xl bg-brand-accent-light/15 ring-1 ring-brand-accent-light/25 pointer-events-none"
                      initial={false}
                      animate={{ x: pill.x, width: pill.width }}
                      transition={{ type: 'spring', stiffness: 480, damping: 40 }}
                    />
                  )}
                  {allCategories.map((c) => {
                    const active = c.id === activeCategory;
                    const Icon = CAT_ICON[c.id] ?? Star;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        data-cat={c.id}
                        onClick={() => selectCategory(c.id)}
                        aria-pressed={active}
                        className="relative shrink-0 min-w-[76px] flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl cursor-pointer active:scale-90 transition-transform"
                      >
                        <motion.span
                          animate={{ scale: active ? 1.14 : 1, y: active ? -1 : 0 }}
                          transition={{ type: 'spring', stiffness: 500, damping: 26 }}
                          className={`relative z-10 transition-colors ${active ? 'text-brand-accent-light' : 'text-hl-mute'}`}
                        >
                          <Icon className="w-[22px] h-[22px]" />
                        </motion.span>
                        <span className={`relative z-10 text-[10px] font-sans font-bold uppercase tracking-wide transition-colors ${active ? 'text-brand-accent-light' : 'text-hl-mute'}`}>
                          {shortCatLabel(c.label)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </nav>,
              document.body
            )}
        </>
      )}

      {/* PC: seitliche Navigation (links) + Inhalt (rechts). Handy: nur Inhalt –
          die Bereiche stecken dort im Dock unten. So ist am PC „links alles
          aufgelistet, rechts öffnet sich der Bereich" statt langem Scrollen. */}
      <div className="sm:flex sm:gap-6 sm:items-start">
        {allCategories.length > 0 && (
          <aside
            className="hidden sm:block w-[264px] shrink-0 sticky top-4 self-start max-h-[calc(100vh-2rem)] overflow-y-auto pr-1 [scrollbar-width:thin]"
            aria-label="Backoffice-Bereiche"
          >
            <LayoutGroup id="admin-side">
              <nav className="space-y-1.5">
                {allCategories.map((c) => {
                  const active = c.id === activeCategory;
                  const Icon = CAT_ICON[c.id] ?? Star;
                  // Menüpunkte dieser Rubrik in fester Reihenfolge. Die Übersicht hat keine.
                  const catSections = c.id === DASH_ID ? [] : byOrder(sections.filter((s) => s.category === c.id));
                  return (
                    <div key={c.id}>
                      <button
                        type="button"
                        onClick={() => selectCategory(c.id)}
                        aria-pressed={active}
                        className={`group relative w-full flex items-center gap-3 pl-2 pr-3 py-2 rounded-2xl text-left cursor-pointer transition-colors duration-200 ${
                          active ? 'text-white' : 'text-hl-soft hover:text-white hover:bg-white/[.045]'
                        }`}
                      >
                        {/* Aktiver Hintergrund gleitet weich zur gewählten Rubrik */}
                        {active && (
                          <motion.span
                            layoutId="admin-side-active"
                            className="absolute inset-0 rounded-2xl bg-brand-accent-light/[.13] ring-1 ring-brand-accent-light/35"
                            transition={{ type: 'spring', stiffness: 420, damping: 38 }}
                          />
                        )}
                        <span
                          className={`relative grid place-items-center w-10 h-10 rounded-xl shrink-0 transition-colors duration-200 ${
                            active ? 'bg-brand-accent-light text-[#04120d]' : 'bg-white/[.06] text-hl-soft group-hover:text-white group-hover:bg-white/[.09]'
                          }`}
                        >
                          <Icon className="w-5 h-5" />
                        </span>
                        <span className="relative flex-1 min-w-0 truncate font-sans font-extrabold text-[15.5px] tracking-tight">{c.label}</span>
                        {catSections.length > 0 && (
                          <ChevronDown className={`relative w-4 h-4 shrink-0 transition-transform duration-300 ${active ? 'rotate-180 text-brand-accent-light' : 'text-hl-faint'}`} />
                        )}
                      </button>
                      {/* Menüpunkte der aktiven Rubrik – klappen weich auf und zu, nichts springt */}
                      <AnimatePresence initial={false}>
                        {active && catSections.length > 0 && (
                          <motion.div
                            key="sub"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                            style={{ overflow: 'hidden' }}
                          >
                            <div className="relative ml-[27px] mt-1.5 mb-2 pl-3 border-l-2 border-white/[.08] space-y-0.5">
                              {catSections.map((s) => {
                                const isOpen = openId === s.id;
                                return (
                                  <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => openSection(s.id, c.id)}
                                    className={`relative w-full text-left pl-3 pr-2.5 py-2.5 rounded-xl font-sans text-[14px] leading-snug cursor-pointer transition-colors duration-200 ${
                                      isOpen ? 'text-white font-bold bg-white/[.07]' : 'text-hl-mute font-semibold hover:text-white hover:bg-white/[.04]'
                                    }`}
                                  >
                                    {isOpen && (
                                      <motion.span
                                        layoutId="admin-side-sub"
                                        className="absolute -left-[15px] top-2 bottom-2 w-[3px] rounded-full bg-brand-accent-light"
                                        transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                                      />
                                    )}
                                    {s.title}
                                  </button>
                                );
                              })}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </nav>
            </LayoutGroup>
          </aside>
        )}

        {/* Inhalt. Unten am Handy Platz lassen, damit nichts hinter dem Dock verschwindet.
            Jeder Wechsel (Rubrik am PC/Handy, Menüpunkt am PC) wird sanft ein-/ausgeblendet
            statt hart zu springen – „geführtes" Gefühl beim Durchklicken. Am Handy hängt
            der Key nur an der Rubrik (Aufklappen animiert die Sektion selbst). */}
        {/* Höhe smooth mitanimieren (layout), damit größere/kleinere Inhalte weich
            wachsen/schrumpfen statt zu springen. Der Inhalt selbst blendet beim
            Wechsel nur sanft ein (kein Einklappen auf 0 → kein Ruck). */}
        <motion.div
          layout="size"
          transition={{ layout: { duration: 0.3, ease: [0.22, 1, 0.36, 1] } }}
          className="min-w-0 flex-1 pb-32 sm:pb-0"
        >
          <motion.div
            key={singleView ? `${activeCategory ?? 'none'}:${isDash ? 'dash' : openId ?? 'empty'}` : `${activeCategory ?? 'none'}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
            {isDash && dashboard}
            {children}
            {/* Aufgeräumte Ansicht: kurzer Hinweis, falls (noch) kein Menüpunkt offen ist. */}
            {singleView && !isDash && (openId == null || !sections.some((s) => s.id === openId && s.category === activeCategory)) && (
              <div className="hl-card p-8 text-center text-sm text-hl-mute font-sans">
                Wähle links einen Menüpunkt.
              </div>
            )}
          </motion.div>
        </motion.div>
      </div>
    </AccordionContext.Provider>
  );
}

// Navigation aus der Übersicht heraus: direkt zu einem Menüpunkt springen.
export function useAdminNav() {
  const ctx = React.useContext(AccordionContext);
  return {
    openSection: ctx?.openSection ?? (() => {}),
    activeCategory: ctx?.activeCategory ?? null,
  };
}

// Admin-Schnellsuche: tippen, was man tun will → passenden Menüpunkt finden und
// direkt dorthin springen (Rubrik aktivieren, aufklappen, hinscrollen). Die Liste
// kommt aus den selbst-registrierten Abschnitten, erweitert sich also von allein.
function AdminSectionSearch({
  sections,
  categoryLabel,
  onPick,
  placeholder,
}: {
  sections: AccordionSectionMeta[];
  categoryLabel: (id?: string) => string;
  onPick: (id: string, category?: string | null) => void;
  placeholder: string;
}) {
  const [q, setQ] = React.useState('');
  const [focused, setFocused] = React.useState(false);
  const norm = (s: string) => s.toLowerCase();
  const nq = norm(q.trim());

  const matches = React.useMemo(() => {
    if (nq.length < 1) return [];
    return sections
      .filter((s) => norm(`${s.title} ${s.subtitle ?? ''} ${categoryLabel(s.category)}`).includes(nq))
      .slice(0, 8);
  }, [sections, nq, categoryLabel]);

  return (
    <div className="relative mb-5">
      <div className="flex items-center gap-2 rounded-xl border border-white/12 bg-white/[.04] px-3 focus-within:border-brand-accent-light/50">
        <Search className="w-4 h-4 text-hl-mute shrink-0" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 120)}
          placeholder={placeholder}
          aria-label="Menüpunkt suchen"
          className="flex-1 min-w-0 bg-transparent h-11 text-sm text-white placeholder:text-hl-faint focus:outline-none font-sans"
        />
        {q && (
          <button
            type="button"
            onClick={() => setQ('')}
            aria-label="Leeren"
            className="shrink-0 p-1 text-hl-mute hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {focused && nq.length > 0 && (
        <div className="absolute z-30 left-0 right-0 mt-2 rounded-xl border border-white/12 bg-[#0c1413] shadow-2xl p-1.5 max-h-[60vh] overflow-y-auto">
          {matches.length === 0 ? (
            <div className="px-3 py-5 text-center text-sm text-hl-dim font-sans">Kein passender Menüpunkt.</div>
          ) : (
            matches.map((s) => (
              <button
                key={s.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onPick(s.id, s.category);
                  setQ('');
                }}
                className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-white/[.06] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="font-sans font-semibold text-sm text-white truncate">{s.title}</span>
                  {s.category && (
                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-brand-accent-light bg-[rgba(34,223,201,.1)] rounded px-1.5 py-0.5">
                      {categoryLabel(s.category)}
                    </span>
                  )}
                </div>
                {s.subtitle && <div className="text-[11px] text-hl-dim font-sans truncate mt-0.5">{s.subtitle}</div>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

// Eine „dicke Taste": Kopf mit Symbol + Titel + Pfeil; klappt den Inhalt sanft auf.
// Platzhalter, während ein erst bei Bedarf geladener Bereich nachlädt.
function SectionLoading() {
  return (
    <div className="py-8 grid place-items-center" aria-busy="true">
      <span className="w-5 h-5 rounded-full border-2 border-white/15 border-t-brand-accent-light animate-spin" />
    </div>
  );
}

export function AccordionSection({
  id,
  title,
  icon,
  subtitle,
  accent = '#22DFC9',
  category,
  order,
  show = true,
  children,
}: {
  id: string;
  title: string;
  icon?: React.ReactNode;
  subtitle?: string;
  accent?: string; // Farbe des Symbol-Kästchens
  category?: string; // Rubrik/Reiter – nur sichtbar, wenn dieser Reiter aktiv ist
  order?: number; // Reihenfolge in der Seitenleiste (klein = oben)
  show?: boolean; // false = Sektion für diese Rolle komplett ausblenden (auch aus der Suche)
  children: React.ReactNode;
}) {
  const ctx = React.useContext(AccordionContext);
  const ref = React.useRef<HTMLDivElement>(null);
  const open = ctx?.openId === id;

  // Selbst bei der Gruppe registrieren, damit die Admin-Suche diesen Menüpunkt
  // kennt (register/unregister sind stabil → kein erneutes Auslösen). Ausgeblendete
  // Sektionen (show=false) werden NICHT registriert – die Suche findet sie nicht.
  const register = ctx?.register;
  const unregister = ctx?.unregister;
  React.useEffect(() => {
    if (!show) return;
    register?.({ id, title, subtitle, category, order });
    return () => unregister?.(id);
  }, [id, title, subtitle, category, order, register, unregister, show]);

  // Wenn dieser Abschnitt per Suche geöffnet wurde: sanft dorthin scrollen.
  const scrollTargetId = ctx?.scrollTargetId;
  const clearScrollTarget = ctx?.clearScrollTarget;
  React.useEffect(() => {
    if (open && scrollTargetId === id) {
      // Am PC (Einzelansicht) NICHT scrollen – der Inhalt steht ohnehin oben rechts;
      // ein scrollIntoView würde die Seite unnötig ruckeln lassen. Nur am Handy scrollen.
      if (!ctx?.singleView) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      clearScrollTarget?.();
    }
  }, [open, scrollTargetId, id, clearScrollTarget, ctx?.singleView]);

  // Für diese Rolle ausgeblendet.
  if (!show) return null;
  // Bei aktiver Reiter-Leiste nur die Abschnitte der gewählten Rubrik zeigen.
  if (ctx?.activeCategory != null && category != null && category !== ctx.activeCategory) return null;
  const panelId = `acc-panel-${id}`;
  const singleView = !!ctx?.singleView;

  // Aufgeräumte Ansicht: rechts steht NUR der gewählte Abschnitt (offen, ohne
  // Aufklapp-Kopf). Die Navigation läuft komplett über die linke Sidebar.
  if (singleView) {
    if (!open) return null;
    return (
      <div ref={ref} className="hl-card overflow-hidden scroll-mt-4 border-brand-accent-light/25">
        <div className="flex items-center gap-3 sm:gap-4 p-4 sm:p-5">
          {icon && (
            <span
              className="grid place-items-center w-10 h-10 rounded-xl shrink-0 border"
              style={{ background: `${accent}1a`, borderColor: `${accent}40`, color: accent }}
            >
              {icon}
            </span>
          )}
          <span className="flex-1 min-w-0">
            <span className="block font-display font-black text-base sm:text-lg text-white uppercase tracking-tight leading-tight">
              {title}
            </span>
            {subtitle && <span className="block text-[11px] sm:text-xs text-hl-mute font-sans mt-0.5">{subtitle}</span>}
          </span>
        </div>
        <div id={panelId} className="px-4 sm:px-5 pb-5 pt-1 border-t border-white/[.06]"><React.Suspense fallback={<SectionLoading />}>{children}</React.Suspense></div>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className={`hl-card overflow-hidden transition-colors scroll-mt-4 ${
        open ? 'border-brand-accent-light/25' : ''
      }`}
    >
      <button
        type="button"
        onClick={() => ctx?.toggle(id)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-center gap-3 sm:gap-4 p-4 sm:p-5 text-left cursor-pointer hover:bg-white/[.03] transition-colors"
      >
        {icon && (
          <span
            className="grid place-items-center w-10 h-10 rounded-xl shrink-0 border"
            style={{ background: `${accent}1a`, borderColor: `${accent}40`, color: accent }}
          >
            {icon}
          </span>
        )}
        <span className="flex-1 min-w-0">
          <span className="block font-display font-black text-base sm:text-lg text-white uppercase tracking-tight leading-tight">
            {title}
          </span>
          {subtitle && <span className="block text-[11px] sm:text-xs text-hl-mute font-sans mt-0.5">{subtitle}</span>}
        </span>
        <ChevronDown
          className={`w-5 h-5 shrink-0 text-hl-mute transition-transform duration-300 ${open ? 'rotate-180 text-brand-accent-light' : ''}`}
        />
      </button>

      {/* Sanftes Auf-/Zuklappen ohne feste Höhe (grid-rows 0fr↔1fr) */}
      <div
        id={panelId}
        className={`grid transition-[grid-template-rows] duration-300 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
      >
        <div className="overflow-hidden min-h-0">
          <div className="px-4 sm:px-5 pb-5 pt-1 border-t border-white/[.06]"><React.Suspense fallback={<SectionLoading />}>{children}</React.Suspense></div>
        </div>
      </div>
    </div>
  );
}
