import { useEffect, useId, useRef } from 'react';

// ===========================================================================
// Winter-Deko der Startseite (nur wenn isWinter()): Schneefall, Lichterkette,
// Schneehauben und Schneewehe. Reine Zierde: nicht klickbar, für Vorleser
// unsichtbar. Bei „Bewegung reduzieren" fällt kein Schnee.
// ===========================================================================

interface Flake { x: number; y: number; r: number; v: number; w: number; a: number }

export function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let flakes: Flake[] = [];
    let raf = 0;
    let last = 0;
    let width = 0;
    let height = 0;
    const size = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      // Am Handy ändert die Adressleiste ständig die Höhe – dann nicht neu streuen.
      const keep = flakes.length > 0 && w === width;
      width = w;
      height = h;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#fff';
      if (keep) return;
      flakes = Array.from({ length: w < 760 ? 36 : 90 }, () => {
        const near = Math.random() ** 2;
        return { x: Math.random() * w, y: Math.random() * h, r: 1 + near * 2.6, v: 20 + near * 52, w: Math.random() * 6.3, a: 0.25 + near * 0.4 };
      });
    };
    const draw = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        f.w += dt * 0.9;
        f.y += f.v * dt;
        f.x += Math.sin(f.w) * f.r * 7 * dt + 6 * dt;
        if (f.y > height + 6) { f.y = -6; f.x = Math.random() * width; }
        if (f.x > width + 6) f.x = -6;
        ctx.globalAlpha = f.a;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, 6.3);
        ctx.fill();
      }
      // Vor einem Video schneit es nicht (freie Sicht, YouTube erlaubt nichts davor).
      const clear = document.querySelector('[data-no-snow]')?.getBoundingClientRect();
      if (clear && clear.bottom > 0 && clear.top < height) ctx.clearRect(clear.left, clear.top, clear.width, clear.height);
      raf = requestAnimationFrame(draw);
    };
    const run = () => {
      cancelAnimationFrame(raf);
      if (document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(draw);
    };
    size();
    run();
    window.addEventListener('resize', size);
    document.addEventListener('visibilitychange', run);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', size);
      document.removeEventListener('visibilitychange', run);
    };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className="fixed inset-0 w-full h-full pointer-events-none z-30" />;
}

// Schneehaube auf Tasten und Karten (Elternteil braucht `relative`).
export function SnowCap({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 600 30" preserveAspectRatio="none" aria-hidden="true" className={`absolute pointer-events-none overflow-visible ${className}`}>
      <path fill="#F2F8FA" d="M4 17C2 6 26 5 60 6 130 1 210 7 300 4s190 3 236 1c34-1 62 1 60 12-1 8-14 9-22 5-9 9-26 8-34 0-20 4-32 11-52 3-30-5-46 1-70 0-20 8-38 6-52-1-34-2-50 6-84 1-24 7-44 4-60-2-26 0-36 9-62 3-22 5-46 5-62-3-24 4-50 6-94-6z" />
    </svg>
  );
}

// Lichterkette am oberen Rand des Startbilds. Als wiederholtes Muster, damit
// sie auf jeder Breite passt.
export function LightString() {
  const id = useId().replace(/:/g, '');
  const bulbs = [1, 2, 3, 4, 5, 6].map((k) => {
    const t = k / 7;
    return { x: 320 * t, y: (1 - t) ** 2 * 2 + 2 * t * (1 - t) * 58 + t * t * 2 + 5 };
  });
  return (
    <svg aria-hidden="true" className="absolute inset-x-0 top-0 w-full h-[50px] pointer-events-none z-[3]">
      <defs>
        <pattern id={id} width="320" height="50" patternUnits="userSpaceOnUse">
          <path d="M0 2Q160 58 320 2" fill="none" stroke="#24403f" strokeWidth="2" />
          {bulbs.map((b) => (
            <g key={b.x}>
              <circle cx={b.x} cy={b.y} r="8" fill="#FFE2A0" opacity=".18" />
              <circle cx={b.x} cy={b.y} r="3.4" fill="#FFEBC0" />
            </g>
          ))}
        </pattern>
      </defs>
      <rect width="100%" height="50" fill={`url(#${id})`} />
    </svg>
  );
}

// Schneewehe als Abschluss unter dem Startbild.
export function SnowDrift() {
  return (
    <svg viewBox="0 0 1440 74" preserveAspectRatio="none" aria-hidden="true" className="relative z-[2] block w-full h-[clamp(44px,6vw,92px)] pointer-events-none [mask-image:linear-gradient(to_bottom,#000_45%,transparent)] [-webkit-mask-image:linear-gradient(to_bottom,#000_45%,transparent)]">
      <path fill="#BFD6DC" d="M0 40C180 8 340 52 560 34S960 4 1160 26s210 22 280 6v42H0z" />
      <path fill="#F2F8FA" d="M0 54C220 24 420 64 660 46s360-20 520-4 200 8 260-6v38H0z" />
    </svg>
  );
}
