import { useEffect, useRef } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react';
import { CalendarDays, DoorOpen, MapPin } from 'lucide-react';
import type { TicketConfig } from '../lib/register';
import { QrCode } from './QrCode';

// ===========================================================================
// Besondere Ticketseite (im Backend: „Besondere Ticketseite", z. B. Final Night).
// EIN Ding trägt die ganze Seite: das goldene Ticket. Beim Ausfüllen erscheint
// der eigene Name darauf, bei der Bestätigung gehen die Scheinwerfer an, das
// Ticket dreht sich um, wird gestempelt und zeigt den Code.
// Farben kommen über --tk (Akzent) aus dem Backend.
// ===========================================================================

const EASE = [0.22, 1, 0.36, 1] as const;
const INK = '#0A1415';
const STAMP_AT = 1.75; // Sekunde, in der der Stempel aufschlägt

/** Zwei Scheinwerfer von oben. `burst` = bleiben kurz aus und flackern dann an (Bestätigung). */
export function StageLights({ burst = false }: { burst?: boolean }) {
  return (
    <div aria-hidden="true" className={`hl-stage pointer-events-none absolute inset-x-0 top-0 h-[820px] overflow-hidden ${burst ? 'hl-stage-burst' : ''}`}>
      <i className="hl-beam hl-beam-l" />
      <i className="hl-beam hl-beam-r" />
      <i className="hl-stage-glow" />
    </div>
  );
}

export function ShowHeader({ cfg }: { cfg: TicketConfig }) {
  const facts = [
    cfg.dateLabel && { Icon: CalendarDays, text: cfg.dateLabel },
    cfg.admission && { Icon: DoorOpen, text: `Einlass ab ${cfg.admission} Uhr` },
    cfg.locationLabel && { Icon: MapPin, text: cfg.locationLabel },
  ].filter(Boolean) as { Icon: typeof MapPin; text: string }[];
  const rise = (delay: number) => ({
    initial: { opacity: 0, y: 26 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.8, delay, ease: EASE },
  });
  return (
    <div className="text-center">
      <motion.h1 {...rise(0.05)} className="font-display font-black uppercase leading-[.84] tracking-tight text-white text-[clamp(3.6rem,21vw,7rem)] text-balance">
        {cfg.title}
      </motion.h1>
      {cfg.highlight && (
        <motion.div {...rise(0.18)} className="mt-2 font-display font-black uppercase leading-[.9] tracking-tight text-[clamp(2.3rem,12.5vw,4.2rem)]" style={{ color: 'var(--tk)' }}>
          {cfg.highlight}
        </motion.div>
      )}
      <motion.div {...rise(0.3)} className="mt-5 flex flex-wrap justify-center gap-x-5 gap-y-2 text-[15px] font-semibold text-hl-text">
        {facts.map(({ Icon, text }) => (
          <span key={text} className="inline-flex items-center gap-1.5"><Icon className="w-4 h-4 shrink-0" style={{ color: 'var(--tk)' }} /> {text}</span>
        ))}
      </motion.div>
      {cfg.note && <motion.p {...rise(0.36)} className="mt-3 text-[15px] text-hl-soft leading-relaxed">{cfg.note}</motion.p>}
      {cfg.hideSeats && cfg.open && cfg.remaining > 0 && (
        <motion.div {...rise(0.4)} className="mt-4 font-display font-black uppercase tracking-wide text-[19px] text-white">Begrenzte Plätze</motion.div>
      )}
    </div>
  );
}

type TicketFace = { cfg: TicketConfig; name: string; quantity: number; code?: string };

// Vorderseite: links die Angaben, rechts der Abriss mit der Personenzahl.
function Front({ cfg, name, quantity, code, stamped }: TicketFace & { stamped?: boolean }) {
  return (
    <div className="hl-gt-paper absolute inset-0 flex text-left" style={{ color: INK }}>
      <div className="relative flex min-w-0 flex-col justify-between py-[5.5%] pl-[6%] pr-[4%]" style={{ width: '74%' }}>
        <div className="min-w-0">
          <div className="font-display font-black uppercase leading-[.84] tracking-tight text-[clamp(1.9rem,10vw,3.3rem)] truncate pr-1">{cfg.title}</div>
          {cfg.highlight && (
            <div className="mt-[3%] flex items-center gap-2 font-display font-black uppercase leading-none text-[clamp(.95rem,4.6vw,1.4rem)]">
              {cfg.highlight}
              {/* Name geschwärzt – wer kommt, verrät das Ticket nicht. */}
              <span aria-hidden="true" className="hl-gt-secret h-[1em] flex-1 max-w-[46%]" />
            </div>
          )}
        </div>
        <div className="min-w-0">
          <div className={`truncate font-sans font-bold leading-tight ${name.length > 20 ? 'text-[clamp(.82rem,3.7vw,1.1rem)]' : 'text-[clamp(1rem,4.6vw,1.35rem)]'} ${name ? '' : 'opacity-45'}`}>{name || 'Dein Name'}</div>
          <div className="mt-0.5 truncate font-sans font-semibold leading-tight text-[clamp(.7rem,3vw,.85rem)]">
            {code ? <span className="font-mono font-bold tracking-[.08em]">{code}</span> : cfg.dateLabel}
          </div>
        </div>
      </div>
      <div className="relative flex flex-1 flex-col items-center justify-center border-l-2 border-dashed" style={{ borderColor: 'rgba(10,20,21,.38)' }}>
        <motion.span key={quantity} initial={{ y: -14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.45, ease: EASE }}
          className="font-display font-black leading-[.8] tabular-nums text-[clamp(3rem,16vw,5.2rem)]">{quantity}</motion.span>
        <span className="mt-2 font-sans font-bold leading-none text-[clamp(.62rem,2.7vw,.8rem)]">{quantity === 1 ? 'Person' : 'Personen'}</span>
      </div>
      {stamped && (
        <motion.div initial={{ scale: 3.1, opacity: 0, rotate: -24 }} animate={{ scale: 1, opacity: 1, rotate: -8 }}
          transition={{ delay: STAMP_AT - 0.2, duration: 0.2, ease: [0.6, 0, 0.9, 0.5] }}
          className="absolute right-[27.5%] top-[41%] rounded-lg border-[3px] px-2.5 pb-1 pt-1.5 font-display font-black uppercase leading-none tracking-wide text-[clamp(1.05rem,5.6vw,1.75rem)]"
          style={{ borderColor: '#0B5F56', color: '#0B5F56', background: 'rgba(255,244,214,.72)' }}>
          Bestätigt
        </motion.div>
      )}
    </div>
  );
}

/** Ticket, das beim Ausfüllen mitschreibt. Neigt sich leicht zum Zeiger. */
export function LiveTicket(face: TicketFace) {
  const reduce = useReducedMotion();
  const spring = { stiffness: 160, damping: 18 };
  const rx = useSpring(0, spring);
  const ry = useSpring(0, spring);
  return (
    <motion.div initial={{ opacity: 0, y: 40, rotate: -3 }} animate={{ opacity: 1, y: 0, rotate: -1.5 }} transition={{ duration: 1, delay: 0.42, ease: EASE }}
      className="hl-gt-shadow" style={{ perspective: 1000 }}
      onPointerMove={(e) => {
        if (reduce || e.pointerType === 'touch') return;
        const b = e.currentTarget.getBoundingClientRect();
        ry.set(((e.clientX - b.left) / b.width - 0.5) * 14);
        rx.set((0.5 - (e.clientY - b.top) / b.height) * 12);
      }}
      onPointerLeave={() => { rx.set(0); ry.set(0); }}>
      <motion.div className="relative w-full aspect-[1.92]" style={{ rotateX: rx, rotateY: ry }}>
        <Front {...face} />
      </motion.div>
    </motion.div>
  );
}

// Goldfolien-Schnipsel aus dem Stempel-Aufschlag. Einmalig, räumt sich selbst weg.
function FoilBurst({ from, delay }: { from: React.RefObject<HTMLElement | null>; delay: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let raf = 0;
    const timer = setTimeout(() => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.scale(dpr, dpr);
      const box = from.current?.getBoundingClientRect();
      const ox = box ? box.left + box.width * 0.62 : w / 2;
      const oy = box ? box.top + box.height * 0.7 : h / 3;
      const accent = getComputedStyle(canvas).getPropertyValue('--tk').trim() || '#E9C46A';
      const colors = [accent, accent, '#FFF1C9', '#C9982F', '#22DFC9'];
      const bits = Array.from({ length: w < 760 ? 90 : 150 }, () => {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.5;
        const v = 420 + Math.random() * 880;
        return {
          x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 4 + Math.random() * 6, l: 8 + Math.random() * 13,
          r: Math.random() * 6.3, vr: (Math.random() - 0.5) * 9, f: Math.random() * 6.3, vf: 6 + Math.random() * 9,
          c: colors[(Math.random() * colors.length) | 0],
        };
      });
      let last = performance.now();
      const draw = (t: number) => {
        const dt = Math.min((t - last) / 1000, 0.034);
        last = t;
        ctx.clearRect(0, 0, w, h);
        let alive = false;
        for (const p of bits) {
          const drag = Math.exp(-2.1 * dt);
          p.vx = p.vx * drag + Math.sin(p.f) * 26 * dt * 10;
          p.vy = p.vy * drag + 620 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.r += p.vr * dt;
          p.f += p.vf * dt;
          if (p.y > h + 30) continue;
          alive = true;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.r);
          ctx.scale(1, Math.cos(p.f)); // Flattern: der Streifen dreht sich um seine Achse
          ctx.fillStyle = p.c;
          ctx.fillRect(-p.l / 2, -p.w / 2, p.l, p.w);
          ctx.restore();
        }
        if (alive) raf = requestAnimationFrame(draw);
        else ctx.clearRect(0, 0, w, h);
      };
      raf = requestAnimationFrame(draw);
    }, delay * 1000);
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [from, delay]);
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 h-full w-full" />;
}

/** Bestätigung: Ticket steigt aus dem Dunkeln, dreht sich, Licht an, Stempel, Goldregen. */
export function ShowDone({ cfg, name, quantity, code, blockLabel, children }: TicketFace & { code: string; blockLabel?: string; children?: React.ReactNode }) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const turn = useMotionValue(reduce ? 0 : -540);
  const hit = useMotionValue(0);
  useEffect(() => {
    if (reduce) return;
    const spin = animate(turn, 0, { duration: 1.65, ease: [0.16, 0.9, 0.28, 1] });
    // Der Stempel drückt das Ticket kurz nach unten, danach federt es aus.
    const punch = setTimeout(() => animate(hit, [0, 1, 0], { duration: 0.5, times: [0, 0.16, 1], ease: 'easeOut' }), STAMP_AT * 1000);
    return () => { spin.stop(); clearTimeout(punch); };
  }, [reduce, turn, hit]);
  const scale = useMotionValue(1);
  useEffect(() => hit.on('change', (v) => scale.set(1 - v * 0.055)), [hit, scale]);
  const at = (delay: number) => ({
    initial: reduce ? false as const : { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.75, delay, ease: EASE },
  });
  const first = name.trim().split(/\s+/)[0];
  return (
    <div className="pt-4 pb-6 text-center">
      {!reduce && <FoilBurst from={box} delay={STAMP_AT} />}
      <motion.div ref={box} className="hl-gt-shadow" style={{ perspective: 1100, scale }}
        initial={reduce ? false : { y: 190, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 1.3, ease: EASE }}>
        <motion.div className="relative w-full aspect-[1.92]" style={{ rotateY: turn, transformStyle: 'preserve-3d' }}>
          <div className={`absolute inset-0 ${reduce ? '' : 'hl-gt-sweep'}`} style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}>
            <Front cfg={cfg} name={name} quantity={quantity} code={code} stamped />
          </div>
          <div className="hl-gt-paper hl-gt-back absolute inset-0 grid place-items-center" style={{ transform: 'rotateY(180deg)', backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}>
            <img src="/assets/hero-league-logo.png" alt="" className="w-[38%]" />
          </div>
        </motion.div>
      </motion.div>

      <motion.h2 {...at(1.95)} className="mt-9 font-display font-black uppercase leading-[.86] tracking-tight text-white text-[clamp(3rem,16.5vw,5.4rem)]">Du bist dabei!</motion.h2>
      <motion.p {...at(2.1)} className="mt-3 text-[16px] text-hl-soft">
        {first ? `Bis bald, ${first}. ` : ''}Dein Ticket ist auch per E-Mail unterwegs.
      </motion.p>
      <motion.div {...at(2.25)} className="mt-6 hl-card rounded-2xl p-5">
        <QrCode text={code} className="mx-auto w-[210px]" />
        <div className="mt-3 font-mono font-bold text-[18px] tracking-[.14em]" style={{ color: 'var(--tk)' }}>{code}</div>
        <div className="mt-2 text-[14px] text-hl-text leading-relaxed">
          {cfg.dateLabel}
          {blockLabel ? <><br />{blockLabel}</> : null}
          {cfg.admission && <><br />Einlass ab {cfg.admission} Uhr</>}
          {cfg.ticketCheck && <><br />Ticketkontrolle am Eingang: QR-Code bereithalten.</>}
        </div>
      </motion.div>
      <motion.div {...at(2.4)} className="mt-5 space-y-5">{children}</motion.div>
    </div>
  );
}
