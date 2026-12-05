import { useState } from 'react';
import { Info, X } from 'lucide-react';
import { useBackClose, goBackLayer } from '../lib/backStack';
import { fiveExplain } from '../lib/startingFive';

// „i" bei First/Second Team: klappt darunter die Erklärung auf, wie die Teams
// zustande kommen (Text: lib/startingFive.ts → fiveExplain). Handy-Zurück schließt.
export default function FiveExplain({ byGlove, season = false }: { byGlove: boolean; season?: boolean }) {
  const [open, setOpen] = useState(false);
  useBackClose(open, () => setOpen(false));
  return (
    <div className="flex flex-col items-center w-full">
      <button
        type="button"
        onClick={() => (open ? goBackLayer() : setOpen(true))}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[.04] hover:bg-white/[.08] px-3 py-1.5 font-sans font-bold uppercase tracking-[1.5px] text-[10px] sm:text-[11px] text-white/70 cursor-pointer transition-colors"
      >
        <Info className="w-3.5 h-3.5 shrink-0" />
        So wird gewertet
      </button>
      {open && (
        <div className="relative mt-3 w-full max-w-[720px] rounded-2xl border border-white/12 bg-[#0b1718]/95 px-4 sm:px-6 py-4 sm:py-5 text-left">
          <button
            type="button"
            onClick={() => goBackLayer()}
            aria-label="Erklärung schließen"
            className="absolute top-2.5 right-2.5 w-8 h-8 grid place-items-center rounded-full text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
          <ul className="flex flex-col gap-2.5 pr-6 font-sans text-[13px] sm:text-sm leading-relaxed text-white/80 list-disc pl-4">
            {fiveExplain(byGlove, season).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
