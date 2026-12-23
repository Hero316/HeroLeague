import { useMemo } from 'react';
import { encode } from 'uqr';

/** QR-Code als SVG, immer schwarz auf weiß mit Rand – so liest ihn jede Kamera. */
export function QrCode({ text, className = '' }: { text: string; className?: string }) {
  const { path, size } = useMemo(() => {
    const qr = encode(text, { ecc: 'M', border: 2 });
    let d = '';
    qr.data.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x} ${y}h1v1h-1z`; }));
    return { path: d, size: qr.size };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`QR-Code ${text}`} shapeRendering="crispEdges" className={`rounded-2xl bg-white ${className}`}>
      <path d={path} fill="#000" />
    </svg>
  );
}
