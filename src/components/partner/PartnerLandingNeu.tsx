import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate, useInView } from 'motion/react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Loader2 } from 'lucide-react';
import type { HighlightsConfig, Partner } from '../../types';
import { loadPartners, TrimmedLogo, useLogoBox } from '../ui';
import { trackSponsorClick } from '../../lib/sponsors';
import { PartnerBar, BrandCorner } from '../ObsOverlay';
import { useTurnstile } from '../../lib/register';
import { applyPartner, loadPartnerProgram, type PartnerProgramPublic, type PartnerType } from '../../lib/partners';

// ===========================================================================
// /partner-neu – zweite Partnerseite zum Vergleich mit /partner (Maik 11.12.2026).
// /partner bleibt unverändert. Gebaut nach dem Taste-Skill (Leonxlnx/taste-skill)
// mit den Details aus Emil Kowalskis Skill (emil-design-eng):
//  - helle Seite, echte Fotos, eine dunkle Zahlen-Fläche
//  - Bewegung dezent, aber lebendig (Maik 11.12., 00:35: „tote Webseite, 0 Animation“):
//    Fotos oben wechseln langsam mit leichtem Zoom, Logo-Laufband, Zahlen zählen
//    einmal hoch, Abschnitte gleiten beim Scrollen sanft herein (nur CSS, wo der
//    Browser es kann – sonst steht alles sofort da, nichts bleibt leer), Fotos
//    zoomen beim Drüberfahren leicht, Knöpfe geben beim Drücken nach
//  - bei „Bewegung reduzieren“ im Handy steht alles still
// Gleiche Inhalte, Zahlen (Backoffice), Partner und das gleiche Formular wie
// /partner; gleicher Schalter: ausgeschaltet sehen nur Admins die Seite.
//
// HERO-Designsystem (für diese Seite festgehalten):
//  Farben  Papier #FAF9F6 · Fläche #F1EEE7 · Schrift #0A0C0B · grau #5C605D
//          Gold #F2C14E (nur Knöpfe und kleine Marken) · Gold als Schrift #8A6A12
//          Nacht #050706 (eine dunkle Fläche pro Seite)
//  Schrift Überschriften Saira Condensed, extrafett, Großbuchstaben
//          Text Saira 16–19 px, Zeilenhöhe 1,6
//  Radius  12 px Knöpfe und Felder · 20 px Karten und Fotos
//  Breite  1200 px Inhalt, links und rechts gleiche Kante
// ===========================================================================

const D = {
  paper: '#FAF9F6',
  surface: '#F1EEE7',
  ink: '#0A0C0B',
  muted: '#5C605D',
  line: 'rgba(10,12,11,.10)',
  gold: '#F2C14E',
  goldInk: '#8A6A12',
  night: '#050706',
} as const;

const CSS = `
.pn{--ease-out:cubic-bezier(0.23,1,0.32,1)}
.pn-enter{opacity:0;transform:translateY(18px);animation:pnEnter 800ms var(--ease-out) forwards}
@keyframes pnEnter{to{opacity:1;transform:none}}
.pn-btn{transition:transform 160ms var(--ease-out),background-color 160ms ease,border-color 160ms ease}
.pn-btn:active{transform:scale(.97)}
.pn-arrow{transition:transform 200ms var(--ease-out)}
.pn-lift{transition:transform 220ms var(--ease-out),box-shadow 220ms var(--ease-out)}
.pn-slide{transition:opacity 1200ms ease}
.pn-ken{animation:pnKen 7s ease-out forwards}
@keyframes pnKen{from{transform:scale(1.08)}to{transform:scale(1)}}
.pn-marquee{animation:pnMarquee 38s linear infinite}
@keyframes pnMarquee{from{transform:translateX(0)}to{transform:translateX(-50%)}}
.pn-live{animation:pnLive 1.6s ease-in-out infinite}
@keyframes pnLive{50%{opacity:.25}}
.pn-zoom img{transition:transform 700ms var(--ease-out)}
@supports (animation-timeline: view()){
  .pn-reveal{animation:pnReveal linear both;animation-timeline:view();animation-range:entry 5% entry 40%}
  @keyframes pnReveal{from{opacity:0;transform:translateY(28px)}to{opacity:1;transform:none}}
}
@media (hover:hover) and (pointer:fine){
  .pn-gold:hover{background-color:#E5AF2E}
  .pn-line:hover{background-color:rgba(10,12,11,.06)}
  .pn-btn:hover .pn-arrow{transform:translateX(4px)}
  .pn-lift:hover{transform:translateY(-3px);box-shadow:0 18px 36px -22px rgba(10,12,11,.5)}
  .pn-zoom:hover img{transform:scale(1.035)}
  .pn-marquee:hover{animation-play-state:paused}
}
@media (prefers-reduced-motion:reduce){
  .pn-enter,.pn-ken,.pn-marquee,.pn-live,.pn-reveal{animation:none!important;opacity:1;transform:none}
  .pn-btn:active,.pn-lift:hover,.pn-zoom:hover img{transform:none}
}
`;

interface Props {
  highlights?: HighlightsConfig;
  onNavigate: (path: string) => void;
}

// --- Inhalte (wie /partner, Stand 10.12.2026) ---------------------------------

const TYPES: { id: PartnerType; title: string; tag: string; text: string; points: string[]; featured?: boolean }[] = [
  {
    id: 'main',
    title: 'Hauptpartnerschaft',
    tag: 'Premium',
    featured: true,
    text: 'Der Name, den man mit der HERO League verbindet.',
    points: [
      'Logo dauerhaft im Livestream – auf jedem Feld, in jedem Spiel',
      'Ganz oben im Partnerbereich auf jeder Seite der Website',
      'Nennung in Posts, Reels und im Livestream',
      'Awards und Highlights „präsentiert von“ euch',
      'Eigenes Event mit Teams und Community',
      'Exklusiv in eurer Branche',
    ],
  },
  {
    id: 'partner',
    title: 'Partnerschaft',
    tag: 'Flexibel',
    text: 'Stark sichtbar – und nach euren Wünschen anpassbar.',
    points: ['Logo im Livestream (im Wechsel)', 'Eigene Rubrik im Partnerbereich der Website', 'Erwähnung auf Instagram', 'Aktionen und Vorteile für Spieler möglich'],
  },
  {
    id: 'team',
    title: 'Teampartner',
    tag: 'Direkt am Team',
    text: 'Ihr unterstützt ein Team – und steht auf seiner Brust.',
    points: ['Logo auf dem Trikot eines Teams', 'Sichtbar auf der Teamseite der Website', 'In jedem Foto, Clip und Stream des Teams', 'Ideal für lokale Unternehmen'],
  },
  {
    id: 'other',
    title: 'Weitere',
    tag: 'Individuell',
    text: 'Gewinnspiel, Event, Catering, Sachpreise – oder eure eigene Idee.',
    points: ['Gewinnspiele im Livestream (z. B. PS5-Verlosung)', 'Präsenz bei Spieltagen und Events', 'Produkte vor Ort, Sampling, Aktionen', 'Einmalig oder für eine ganze Season'],
  },
];

const FAQ = [
  { q: 'Was kostet eine Partnerschaft?', a: 'Das hängt vom Paket und der Laufzeit ab. Nach dem ersten Gespräch bekommt ihr ein konkretes Angebot mit allen Leistungen.' },
  { q: 'Wie lange läuft eine Partnerschaft?', a: 'Das legen wir gemeinsam fest. Üblich ist eine Season; einzelne Aktionen wie ein Gewinnspiel gehen auch einmalig.' },
  { q: 'Geht mehr als ein Logo?', a: 'Ja. Gewinnspiele im Stream, Vorteile für Spieler, Auftritte bei Events, Produkte vor Ort – je mehr ihr Teil der Liga seid, desto stärker wirkt es.' },
  { q: 'Wie sehen wir, ob es sich lohnt?', a: 'Klicks auf euer Logo zählt die Website automatisch mit. Dazu kommen die Zahlen aus Instagram und dem Livestream – die teilen wir mit euch.' },
];

// Fotos: aus den Highlights im Backoffice (nach Dateiname), sonst ein Foto aus dem Projekt.
// pos = Bildausschnitt (die meisten Spieltag-Fotos sind Hochformat).
const PHOTO = {
  hero: { key: '1785699604714-DSC08157', fallback: '/assets/home-hero.webp', pos: 'center 62%', alt: 'Spieler der HERO League beim Schuss' },
  fans: { key: '1791212803304-DSC01081', fallback: '/assets/season2-hero.webp', pos: 'center 55%', alt: 'Volle Halle beim Spieltag' },
  hero2: { key: '1791212839752-DSC01194', fallback: '/assets/season2-hero.webp', pos: 'center 68%', alt: 'Zweikampf in der HERO League' },
  hero3: { key: '1791212778937-DSC00977', fallback: '/assets/home-hero.webp', pos: 'center 40%', alt: 'Spieler der HERO League' },
  stream: { key: '1791212817246-DSC01123', fallback: '/assets/home-hero.webp', pos: 'center 62%', alt: '' },
  social: { key: '1791212744491-DSC00894', fallback: '/assets/season2-hero.webp', pos: 'center 42%', alt: 'Spieler im HERO-Shirt nach dem Spiel' },
  events: { key: '1790722857598-ManagerGrillfestDVAG', fallback: '/assets/season2-hero.webp', pos: 'center', alt: 'Grillabend der Manager bei DVAG Florian Hinterheller' },
  trikots: { key: '1791212785048-DSC01002', fallback: '/assets/home-hero.webp', pos: 'center 65%', alt: 'Ein Team der HERO League im Trikot' },
} as const;
type PhotoKey = keyof typeof PHOTO;

function usePhotos(highlights?: HighlightsConfig) {
  return useMemo(() => {
    const all = [...(highlights?.items ?? []), ...(highlights?.albums ?? []).flatMap((a) => a.items ?? [])].filter((m) => m?.type === 'image' && m.url);
    const out = {} as Record<PhotoKey, { src: string; alt: string; pos: string }>;
    (Object.keys(PHOTO) as PhotoKey[]).forEach((k) => {
      const p = PHOTO[k];
      const hit = all.find((m) => m.url.includes(p.key))?.url;
      out[k] = { src: hit || p.fallback, alt: p.alt, pos: hit ? p.pos : 'center' };
    });
    return out;
  }, [highlights]);
}

// --- Bausteine -----------------------------------------------------------------

const wrap = 'relative w-full max-w-[1200px] mx-auto px-5 sm:px-8';
const h2 = 'font-display font-extrabold uppercase tracking-[-0.005em] leading-[.92] text-[40px] sm:text-[56px]';
const btnBase = 'pn-btn inline-flex items-center justify-center gap-2 rounded-xl px-6 h-[52px] text-[16px] font-bold cursor-pointer select-none';

function Photo({ src, alt, pos = 'center', eager = false, className = '' }: { src: string; alt: string; pos?: string; eager?: boolean; className?: string }) {
  const [ok, setOk] = useState(true);
  return (
    <div className={`pn-zoom relative overflow-hidden rounded-[20px] ${className}`} style={{ background: D.surface }}>
      {ok && (
        <img
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setOk(false)}
          className="absolute inset-0 w-full h-full object-cover"
          style={{ objectPosition: pos }}
        />
      )}
    </div>
  );
}

// Fotos oben: wechseln alle 5 s weich, das aktive zoomt langsam heraus.
function HeroSlides({ slides }: { slides: { src: string; alt: string; pos: string }[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (slides.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setInterval(() => setI((x) => (x + 1) % slides.length), 5000);
    return () => window.clearInterval(t);
  }, [slides.length]);
  return (
    <div className="pn-enter relative overflow-hidden rounded-[20px] aspect-[4/3] lg:aspect-square w-full" style={{ background: D.surface, animationDelay: '120ms' }}>
      {slides.map((sl, n) => (
        <img
          key={sl.src + n}
          src={sl.src}
          alt={n === i ? sl.alt : ''}
          aria-hidden={n !== i || undefined}
          loading={n === 0 ? 'eager' : 'lazy'}
          decoding="async"
          className={`pn-slide absolute inset-0 w-full h-full object-cover ${n === i ? 'pn-ken' : ''}`}
          style={{ objectPosition: sl.pos, opacity: n === i ? 1 : 0 }}
        />
      ))}
    </div>
  );
}

// Zahl zählt einmal hoch, sobald sie zu sehen ist.
function CountUp({ value, suffix = '' }: { value: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const inView = useInView(ref, { once: true, margin: '-60px' });
  const [n, setN] = useState(value);
  useEffect(() => {
    if (!inView || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const c = animate(0, value, { duration: 1.6, ease: [0.23, 1, 0.32, 1], onUpdate: setN });
    return () => c.stop();
  }, [inView, value]);
  return (
    <span ref={ref} className="tabular-nums">
      {Math.round(n).toLocaleString('de-DE')}
      {suffix}
    </span>
  );
}

// Logo im Laufband: optisch gleich schwer (Maß DVAG), wie auf /partner.
function BandLogo({ url, alt }: { url: string; alt: string }) {
  const box = useLogoBox(url);
  const ratio = box?.ratio ?? 1.8;
  const h = Math.min(52, Math.round(52 * Math.pow(ratio / 1.8, -0.4)));
  return <TrimmedLogo url={url} alt={alt} maxH={h} maxW={360} />;
}

// Feste 1920×1080-Bühne, in die Breite skaliert (Livestream-Vorschau mit dem echten Overlay).
function StreamPreview({ bg, pos }: { bg: string; pos: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [s, setS] = useState(0.3);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => setS(el.clientWidth / 1920);
    on();
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="relative w-full aspect-[3/2] overflow-hidden rounded-[20px]" style={{ background: D.night }}>
      <img src={bg} alt="" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" style={{ objectPosition: pos }} />
      <span className="absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-md bg-[#E5262F] px-2 py-1 text-[11px] font-bold tracking-wider text-white">
        <span className="pn-live w-1.5 h-1.5 rounded-full bg-white" /> LIVE
      </span>
      <div className="absolute left-0 top-1/2 w-[1920px] h-[1080px] origin-top-left" style={{ transform: `scale(${s}) translateY(-50%)` }}>
        <div className="absolute top-10 right-10">
          <BrandCorner instagram="" />
        </div>
        <div className="absolute bottom-10 right-10">
          <PartnerBar />
        </div>
      </div>
    </div>
  );
}

// --- Formular --------------------------------------------------------------------

function ApplyForm({ cfg, type, setType }: { cfg: PartnerProgramPublic; type: PartnerType | null; setType: (t: PartnerType) => void }) {
  const [f, setF] = useState({ company: '', contact: '', email: '', phone: '', website: '', message: '', hp: '' });
  const [privacy, setPrivacy] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const turnstile = useTurnstile(cfg.turnstileSiteKey || undefined);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!f.company.trim() || !f.contact.trim() || !f.email.trim()) return setErr('Bitte Unternehmen, Ansprechperson und E-Mail ausfüllen.');
    if (!type) return setErr('Bitte auswählen, welche Partnerschaft euch interessiert.');
    if (f.message.trim().length < 10) return setErr('Erzählt uns kurz, wer ihr seid und was ihr euch vorstellt.');
    if (!privacy || !terms) return setErr('Bitte beide Häkchen setzen.');
    if (!turnstile.ready) return setErr('Bitte kurz die Bot-Prüfung abwarten.');
    setBusy(true);
    try {
      await applyPartner({
        company: f.company, contact: f.contact, email: f.email, phone: f.phone, website: f.website, type, budget: '', message: f.message,
        acceptPrivacy: privacy, acceptTerms: terms, website2: f.hp, turnstileToken: turnstile.token,
      });
      setDone(true);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Senden hat nicht geklappt. Bitte noch einmal versuchen.');
      turnstile.reset();
    } finally {
      setBusy(false);
    }
  };

  const inp = 'w-full rounded-xl bg-white border px-4 h-[50px] text-[16px] outline-none transition-colors focus:border-[#0A0C0B]';
  const lbl = 'block text-[14px] font-semibold mb-1.5';

  if (done) {
    return (
      <div className="py-10 text-center">
        <span className="mx-auto w-14 h-14 rounded-full grid place-items-center" style={{ background: D.gold }}>
          <Check className="w-7 h-7 text-black" strokeWidth={3} />
        </span>
        <h3 className="mt-6 font-display font-extrabold uppercase text-[34px] leading-[.95]">Danke, {f.contact.split(' ')[0] || 'ihr'}.</h3>
        <p className="mt-3 text-[16px] leading-relaxed max-w-sm mx-auto" style={{ color: D.muted }}>
          Eure Anfrage ist bei uns. Wir melden uns persönlich, die Bestätigung ist unterwegs an <strong className="text-[#0A0C0B] [overflow-wrap:anywhere]">{f.email}</strong>.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <fieldset>
        <legend className={lbl}>Was interessiert euch? *</legend>
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
          {TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setType(t.id)}
              aria-pressed={type === t.id}
              className="pn-btn rounded-xl border px-4 min-h-[48px] text-left text-[15px] font-semibold cursor-pointer min-w-0"
              style={type === t.id ? { borderColor: D.ink, background: D.ink, color: '#fff' } : { borderColor: D.line, background: '#fff', color: D.ink }}
            >
              {t.title}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="block">
          <span className={lbl}>Unternehmen *</span>
          <input value={f.company} onChange={set('company')} className={inp} style={{ borderColor: D.line }} autoComplete="organization" maxLength={120} />
        </label>
        <label className="block">
          <span className={lbl}>Ansprechperson *</span>
          <input value={f.contact} onChange={set('contact')} className={inp} style={{ borderColor: D.line }} autoComplete="name" maxLength={120} />
        </label>
        <label className="block">
          <span className={lbl}>E-Mail *</span>
          <input value={f.email} onChange={set('email')} type="email" className={inp} style={{ borderColor: D.line }} autoComplete="email" maxLength={200} />
        </label>
        <label className="block">
          <span className={lbl}>Telefon</span>
          <input value={f.phone} onChange={set('phone')} type="tel" className={inp} style={{ borderColor: D.line }} autoComplete="tel" maxLength={40} />
        </label>
        <label className="block sm:col-span-2">
          <span className={lbl}>Website</span>
          <input value={f.website} onChange={set('website')} className={inp} style={{ borderColor: D.line }} autoComplete="url" maxLength={200} />
        </label>
      </div>
      {/* Honeypot – für Menschen unsichtbar */}
      <input value={f.hp} onChange={set('hp')} tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] w-px h-px opacity-0" name="website2" />
      <label className="block">
        <span className={lbl}>Über euch *</span>
        <textarea
          value={f.message}
          onChange={set('message')}
          rows={5}
          maxLength={3000}
          className={`${inp} h-auto py-3 resize-y min-h-[130px]`}
          style={{ borderColor: D.line }}
          placeholder={type === 'other' ? 'Eure Idee – Gewinnspiel, Event, Aktion – und wer ihr seid.' : 'Wer ihr seid und was ihr euch mit der HERO League vorstellt.'}
        />
      </label>
      <div className="space-y-3">
        {[
          {
            on: privacy,
            set: setPrivacy,
            text: (
              <>
                Ich bin einverstanden, dass die HERO League meine Angaben speichert, um die Anfrage zu bearbeiten und mich zu kontaktieren. Mehr dazu in der{' '}
                <a href="/datenschutz" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                  Datenschutzerklärung
                </a>
                . *
              </>
            ),
          },
          {
            on: terms,
            set: setTerms,
            text: <>Mir ist bewusst, dass die Anfrage unverbindlich ist. Eine Partnerschaft entsteht erst mit einer schriftlichen Vereinbarung über Leistungen, Laufzeit und Preis. *</>,
          },
        ].map((c, i) => (
          <label key={i} className="flex items-start gap-3 cursor-pointer select-none">
            <input type="checkbox" checked={c.on} onChange={(e) => c.set(e.target.checked)} className="peer sr-only" />
            <span
              className="mt-0.5 shrink-0 w-5 h-5 rounded-md border grid place-items-center transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#0A0C0B]/30"
              style={c.on ? { borderColor: D.ink, background: D.ink } : { borderColor: 'rgba(10,12,11,.3)', background: '#fff' }}
            >
              {c.on && <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />}
            </span>
            <span className="text-[14px] leading-snug" style={{ color: D.muted }}>
              {c.text}
            </span>
          </label>
        ))}
      </div>
      {cfg.turnstileSiteKey && <div ref={turnstile.ref} className="flex justify-center" />}
      {err && (
        <p className="text-[15px] font-semibold" style={{ color: '#B42318' }}>
          {err}
        </p>
      )}
      <button type="submit" disabled={busy} className={`${btnBase} pn-gold w-full text-black disabled:opacity-60`} style={{ background: D.gold }}>
        {busy && <Loader2 className="w-5 h-5 animate-spin" />}
        Anfrage senden
      </button>
    </form>
  );
}

// --- Seite ---------------------------------------------------------------------------

export default function PartnerLandingNeu({ highlights, onNavigate }: Props) {
  const [cfg, setCfg] = useState<PartnerProgramPublic | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [type, setType] = useState<PartnerType | null>(null);
  const photos = usePhotos(highlights);

  useEffect(() => {
    loadPartnerProgram().then((c) => {
      setCfg(c);
      setLoaded(true);
    });
    void loadPartners().then(setPartners);
    document.title = 'Partner werden · HERO League';
    // Testseite: nicht in Suchmaschinen.
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow';
    document.head.appendChild(robots);
    return () => robots.remove();
  }, []);

  const withLogo = partners.filter((p) => p.logoUrl);
  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const pick = (t: PartnerType) => (e: React.MouseEvent) => {
    setType(t);
    go('anfrage')(e);
  };

  const header = (
    <header className="absolute inset-x-0 top-0 z-20" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <div className={`${wrap} h-16 sm:h-20 flex items-center justify-between gap-4`}>
        <a href="/" onClick={(e) => { e.preventDefault(); onNavigate('/'); }} aria-label="HERO League – zur Website" className="shrink-0 flex items-center min-h-[44px]">
          <img src="/assets/hero-league-logo.png" alt="HERO League" className="h-8 sm:h-9 w-auto" style={{ filter: 'brightness(0)' }} />
        </a>
        <a
          href="/"
          onClick={(e) => { e.preventDefault(); onNavigate('/'); }}
          className="inline-flex items-center gap-1.5 min-h-[44px] text-[15px] font-semibold"
          style={{ color: D.muted }}
        >
          <ArrowLeft className="w-4 h-4" /> Zur Website
        </a>
      </div>
    </header>
  );

  // --- Ausgeschaltet / Laden ---------------------------------------------------
  if (!loaded || !cfg || (!cfg.active && !cfg.preview)) {
    return (
      <div className="pn relative min-h-[100svh] flex flex-col font-sans" style={{ background: D.paper, color: D.ink }}>
        <style>{CSS}</style>
        {header}
        <main className={`${wrap} flex-1 flex items-center py-32`}>
          {!loaded ? (
            <Loader2 className="w-7 h-7 animate-spin mx-auto" style={{ color: D.muted }} />
          ) : (
            <div className="max-w-xl">
              <h1 className="font-display font-extrabold uppercase leading-[.9] text-[clamp(2.75rem,9vw,5rem)]">Partnerschaften in der HERO League</h1>
              <p className="mt-5 text-[17px] leading-relaxed" style={{ color: D.muted }}>
                Das Partnerprogramm ist gerade nicht geöffnet. Schreibt uns über Instagram oder per E-Mail, wir melden uns.
              </p>
            </div>
          )}
        </main>
      </div>
    );
  }

  const [big, ...more] = cfg.stats;

  return (
    <div className="pn relative font-sans overflow-x-hidden" style={{ background: D.paper, color: D.ink }}>
      <style>{CSS}</style>
      {header}

      {/* 1 · EINSTIEG – Text links, Foto rechts */}
      <section className="pt-[calc(env(safe-area-inset-top)+6.5rem)] sm:pt-32 pb-12">
        <div className={`${wrap} grid grid-cols-1 lg:grid-cols-[1.05fr_1fr] gap-10 lg:gap-16 items-center`}>
          <div className="min-w-0">
            <h1 lang="de" className="pn-enter font-display font-extrabold uppercase leading-[.88] tracking-[-0.01em] text-[clamp(3rem,6.2vw,5.25rem)]">
              Partnerschaften in der HERO League
            </h1>
            <p className="pn-enter mt-6 max-w-[34rem] text-[17px] sm:text-[19px] leading-relaxed" style={{ color: D.muted, animationDelay: '70ms' }}>
              Kleinfeldfußball im Soccer Center VS in Königsfeld. Euer Logo läuft im Livestream, steht auf der Website und auf Instagram. Drei Spieltage, dreimal ausverkauft.
            </p>
            <div className="pn-enter mt-9 flex flex-col min-[480px]:flex-row gap-3" style={{ animationDelay: '140ms' }}>
              <a href="#anfrage" onClick={go('anfrage')} className={`${btnBase} pn-gold text-black`} style={{ background: D.gold }}>
                Partnerschaft anfragen <ArrowRight className="pn-arrow w-4 h-4" />
              </a>
              <a href="#pakete" onClick={go('pakete')} className={`${btnBase} pn-line border`} style={{ borderColor: 'rgba(10,12,11,.18)' }}>
                Pakete ansehen
              </a>
            </div>
          </div>
          <HeroSlides slides={[photos.hero, photos.hero2, photos.hero3]} />
        </div>
      </section>

      {/* 2 · PARTNER – randloses Laufband mit den echten Logos (Maik 10.12.: „das Stärkste“) */}
      {withLogo.length > 0 && (
        <section aria-label="Unsere Partner" className="mb-20 sm:mb-28 bg-white border-y py-6 sm:py-7 overflow-hidden" style={{ borderColor: D.line }}>
          <div className="pn-marquee flex w-max">
            {[0, 1].map((half) => (
              <div key={half} className="flex shrink-0" aria-hidden={half === 1 || undefined}>
                {Array.from({ length: 4 }, () => withLogo).flat().map((p, i) => (
                  <a
                    key={`${p.id}-${i}`}
                    href={p.linkUrl || undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    tabIndex={half === 1 || i >= withLogo.length ? -1 : undefined}
                    onClick={() => trackSponsorClick(p.id, p.name, 'partner-band')}
                    className="shrink-0 flex items-center justify-center px-7 sm:px-12 min-h-[56px]"
                    title={p.name}
                  >
                    <BandLogo url={p.logoUrl} alt={p.name} />
                  </a>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3 · ZAHLEN – die eine dunkle Fläche */}
      {cfg.stats.length > 0 && (
        <section className="py-20 sm:py-28" style={{ background: D.night, color: '#fff' }}>
          <div className={`${wrap} grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-center`}>
            <div className="min-w-0">
              <h2 className={`${h2} pn-reveal`}>Reichweite in 90 Tagen</h2>
              {big && (
                <div className="mt-10">
                  <div className="font-display font-extrabold leading-[.85] tabular-nums text-[clamp(4.5rem,13vw,8.5rem)]" style={{ color: D.gold }}>
                    <CountUp value={big.value} suffix={big.suffix} />
                  </div>
                  <div className="mt-3 text-[18px] sm:text-[20px] font-semibold">{big.label}</div>
                </div>
              )}
              {more.length > 0 && (
                <dl className="mt-10 grid grid-cols-2 gap-6 border-t pt-8" style={{ borderColor: 'rgba(255,255,255,.14)' }}>
                  {more.map((s) => (
                    <div key={s.label} className="min-w-0">
                      <dt className="sr-only">{s.label}</dt>
                      <dd className="font-display font-extrabold text-[44px] sm:text-[56px] leading-none tabular-nums">
                        <CountUp value={s.value} suffix={s.suffix} />
                      </dd>
                      <dd className="mt-2 text-[15px] font-semibold">{s.label}</dd>
                      <dd className="text-[14px] text-white/55">{s.sub}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
            <Photo src={photos.fans.src} alt={photos.fans.alt} pos={photos.fans.pos} className="pn-reveal aspect-[4/3] w-full" />
          </div>
        </section>
      )}

      {/* 4 · SICHTBARKEIT – vier Stellen, je ein echtes Bild */}
      <section className="py-20 sm:py-28">
        <div className={wrap}>
          <h2 className={`${h2} pn-reveal`}>Wo man euch sieht</h2>
          <div className="mt-10 sm:mt-12 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-12">
            <article className="pn-reveal min-w-0">
              <StreamPreview bg={photos.stream.src} pos={photos.stream.pos} />
              <h3 className="mt-5 font-display font-extrabold uppercase text-[26px] leading-none">Livestream</h3>
              <p className="mt-2 text-[16px] leading-relaxed max-w-[32rem]" style={{ color: D.muted }}>
                Euer Logo steht dauerhaft im Bild, Spiel für Spiel. Familie, Freunde und Fans schauen live zu.
              </p>
            </article>
            <article className="pn-reveal min-w-0">
              <Photo src={photos.social.src} alt={photos.social.alt} pos={photos.social.pos} className="aspect-[3/2] w-full" />
              <h3 className="mt-5 font-display font-extrabold uppercase text-[26px] leading-none">Website und Instagram</h3>
              <p className="mt-2 text-[16px] leading-relaxed max-w-[32rem]" style={{ color: D.muted }}>
                Euer Logo im Partnerbereich jeder Seite, verlinkt zu euch. Dazu Nennungen in Reels, Spieltag-Posts und Awards wie Starting Five.
              </p>
            </article>
            <article className="pn-reveal min-w-0">
              <Photo src={photos.events.src} alt={photos.events.alt} pos={photos.events.pos} className="aspect-[3/2] w-full" />
              <h3 className="mt-5 font-display font-extrabold uppercase text-[26px] leading-none">Events</h3>
              <p className="mt-2 text-[16px] leading-relaxed max-w-[32rem]" style={{ color: D.muted }}>
                Teams und Partner an einem Tisch, wie beim Grillabend mit Florian Hinterheller (DVAG).
              </p>
            </article>
            <article className="pn-reveal min-w-0">
              <Photo src={photos.trikots.src} alt={photos.trikots.alt} pos={photos.trikots.pos} className="aspect-[3/2] w-full" />
              <h3 className="mt-5 font-display font-extrabold uppercase text-[26px] leading-none">Trikots</h3>
              <p className="mt-2 text-[16px] leading-relaxed max-w-[32rem]" style={{ color: D.muted }}>
                Als Teampartner steht ihr auf dem Trikot eines Teams, auf dem Platz, in jedem Foto und jedem Highlight.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* 5 · PAKETE */}
      <section id="pakete" className="py-20 sm:py-28 scroll-mt-4" style={{ background: D.surface }}>
        <div className={wrap}>
          <h2 className={`${h2} pn-reveal`}>Pakete</h2>
          <p className="mt-4 max-w-[36rem] text-[17px] leading-relaxed" style={{ color: D.muted }}>
            Jedes Paket stellen wir mit euch zusammen. Die Punkte sind der Rahmen, nicht die Grenze.
          </p>
          <div className="mt-10 sm:mt-12 grid grid-cols-1 md:grid-cols-2 gap-4">
            {TYPES.map((t) => (
              <div
                key={t.id}
                className="pn-reveal flex flex-col rounded-[20px] border p-6 sm:p-7 min-w-0"
                style={t.featured ? { background: D.night, borderColor: D.night, color: '#fff' } : { background: '#fff', borderColor: D.line }}
              >
                <span className="text-[14px] font-semibold" style={{ color: t.featured ? D.gold : D.goldInk }}>
                  {t.tag}
                </span>
                <h3 lang="de" className="mt-2 font-display font-extrabold uppercase text-[28px] leading-[.95] hyphens-auto [overflow-wrap:anywhere]">
                  {t.title}
                </h3>
                <p className="mt-3 text-[15px] leading-relaxed" style={{ color: t.featured ? 'rgba(255,255,255,.7)' : D.muted }}>
                  {t.text}
                </p>
                <ul className="mt-6 space-y-2.5 flex-1">
                  {t.points.map((pt) => (
                    <li key={pt} className="flex items-start gap-2.5 text-[15px] leading-snug">
                      <Check className="w-4 h-4 shrink-0 mt-0.5" style={{ color: t.featured ? D.gold : D.goldInk }} strokeWidth={3} /> {pt}
                    </li>
                  ))}
                </ul>
                <a
                  href="#anfrage"
                  onClick={pick(t.id)}
                  className={`${btnBase} mt-8 w-full ${t.featured ? 'pn-gold text-black' : 'pn-line border'}`}
                  style={t.featured ? { background: D.gold } : { borderColor: 'rgba(10,12,11,.18)' }}
                >
                  Paket anfragen
                </a>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6 · ANFRAGE */}
      <section id="anfrage" className="py-20 sm:py-28 scroll-mt-4">
        <div className={`${wrap} grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] gap-10 lg:gap-16 items-start`}>
          <div className="min-w-0 lg:sticky lg:top-10">
            <h2 className={`${h2} pn-reveal`}>Eure Marke. Mitten im Spiel.</h2>
            <p className="mt-5 max-w-[30rem] text-[17px] leading-relaxed" style={{ color: D.muted }}>
              Erzählt uns kurz, wer ihr seid. Wir melden uns persönlich und schauen gemeinsam, welche Partnerschaft zu euch passt.
            </p>
            <ul className="mt-8 space-y-3 text-[16px]">
              {['Unverbindlich – eine Anfrage verpflichtet zu nichts', 'Persönlich – ihr sprecht direkt mit uns', 'Konkret – ein klares Angebot mit allen Leistungen'].map((x) => (
                <li key={x} className="flex items-start gap-3">
                  <Check className="w-5 h-5 shrink-0 mt-0.5" style={{ color: D.goldInk }} strokeWidth={3} /> {x}
                </li>
              ))}
            </ul>
          </div>
          <div className="pn-reveal rounded-[20px] border bg-white p-5 sm:p-8 min-w-0" style={{ borderColor: D.line }}>
            <ApplyForm cfg={cfg} type={type} setType={setType} />
          </div>
        </div>
      </section>

      {/* 7 · FRAGEN */}
      <section className="pb-20 sm:pb-28">
        <div className={wrap}>
          <h2 className={`${h2} pn-reveal`}>Häufige Fragen</h2>
          <div className="mt-8 sm:mt-10 max-w-[52rem] border-t" style={{ borderColor: D.line }}>
            {FAQ.map((f, i) => (
              <details key={f.q} className="group border-b" style={{ borderColor: D.line }} open={i === 0}>
                <summary className="flex items-center justify-between gap-4 min-h-[60px] py-4 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                  <span className="text-[17px] font-semibold">{f.q}</span>
                  <ChevronDown className="w-5 h-5 shrink-0 transition-transform duration-200 group-open:rotate-180" style={{ color: D.muted }} />
                </summary>
                <p className="pb-5 -mt-1 text-[16px] leading-relaxed max-w-[44rem]" style={{ color: D.muted }}>
                  {f.a}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
