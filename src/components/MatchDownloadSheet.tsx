import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, Download, X } from 'lucide-react';
import { useBackClose } from '../lib/backStack';
import { useBackdropDismiss, ModalPortal } from './ui';

// ===========================================================================
// Download-Auswahl im Spielbericht: ganzes Spiel (vorausgewählt), alle Tore
// oder einzelne Tore/Aktionen. Gibt es zusätzlich eine Roh-Fassung, wählt man
// beim ganzen Spiel zwischen Stream-Bild (mit Einblendungen, vorausgewählt) und
// Roh (ohne Einblendungen) – oder lädt beide. Jeder Clip ist ein eigenes kurzes Bunny-Video.
// Mehrere Dateien werden nacheinander geladen: Die erste startet sofort, jede
// weitere mit einem Tipp – Browser (vor allem Safari am iPhone) blockieren
// sonst alle Downloads außer dem ersten.
// ===========================================================================

export type MatchClip = {
  id: string;
  kind: 'goal' | 'action';
  videoId: string;
  label: string;
  minute?: number;
  team?: 'home' | 'away';
};

type Item = { key: string; label: string; url: string };

interface Props {
  open: boolean;
  onClose: () => void;
  cdnHost: string;
  videoId: string;
  quality?: string | null;
  rawVideoId?: string | null;
  rawQuality?: string | null;
  clips: MatchClip[];
  goalsVideoId?: string | null;
}

const fileUrl = (cdnHost: string, videoId: string) => `https://${cdnHost}/${encodeURIComponent(videoId)}/original`;

// Download per Link-Klick: neuer Tab, MIT Referer (Bunny liefert ohne Referer 403/401).
function startDownload(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.referrerPolicy = 'strict-origin-when-cross-origin';
  a.setAttribute('download', '');
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export default function MatchDownloadSheet({ open, onClose, cdnHost, videoId, quality, rawVideoId, rawQuality, clips, goalsVideoId }: Props) {
  useBackClose(open, onClose);
  const backdrop = useBackdropDismiss(onClose);

  const goals = useMemo(() => clips.filter((c) => c.kind === 'goal'), [clips]);
  const [game, setGame] = useState(true);
  const [raw, setRaw] = useState(false);
  const [reel, setReel] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [queue, setQueue] = useState<Item[]>([]);
  const [done, setDone] = useState(0);

  // Beim Öffnen immer: nur „Ganzes Spiel" ausgewählt.
  useEffect(() => {
    if (!open) return;
    setGame(true);
    setRaw(false);
    setReel(false);
    setPicked(new Set());
    setQueue([]);
    setDone(0);
  }, [open]);

  if (!open) return null;

  // „Alle Tore": eigene Datei, wenn es eine gibt – sonst alle Tor-Clips anhaken.
  const allGoalsPicked = goals.length > 0 && goals.every((g) => picked.has(g.id));
  const allGoalsOn = goalsVideoId ? reel : allGoalsPicked;
  const toggleAllGoals = () => {
    if (goalsVideoId) return setReel((v) => !v);
    setPicked((prev) => {
      const next = new Set(prev);
      if (allGoalsPicked) goals.forEach((g) => next.delete(g.id));
      else goals.forEach((g) => next.add(g.id));
      return next;
    });
  };
  const toggleClip = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selection: Item[] = [
    ...(game ? [{ key: 'spiel', label: rawVideoId ? 'Ganzes Spiel · Stream-Bild' : 'Ganzes Spiel', url: fileUrl(cdnHost, videoId) }] : []),
    ...(rawVideoId && raw ? [{ key: 'roh', label: 'Ganzes Spiel · Roh', url: fileUrl(cdnHost, rawVideoId) }] : []),
    ...(goalsVideoId && reel ? [{ key: 'tore', label: 'Alle Tore', url: fileUrl(cdnHost, goalsVideoId) }] : []),
    ...clips.filter((c) => picked.has(c.id)).map((c) => ({ key: c.id, label: c.label, url: fileUrl(cdnHost, c.videoId) })),
  ];

  const start = () => {
    if (!selection.length) return;
    startDownload(selection[0].url);
    if (selection.length === 1) return onClose();
    setQueue(selection);
    setDone(1);
  };
  const next = () => {
    const item = queue[done];
    if (!item) return;
    startDownload(item.url);
    if (done + 1 >= queue.length) return onClose();
    setDone(done + 1);
  };

  const showAllGoals = goals.length > 0 || !!goalsVideoId;
  const inQueue = queue.length > 0;

  return (
    <ModalPortal>
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center"
          {...backdrop}
        >
          <motion.div
            initial={{ y: 32, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 32, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-[28px] sm:rounded-[28px] border border-white/10 overflow-hidden"
            style={{ background: 'linear-gradient(180deg, #0f1a18 0%, #070d0c 100%)', boxShadow: '0 30px 80px -20px rgba(0,0,0,.8)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 px-5 pt-4 pb-3 border-b border-white/[.07] flex items-center gap-3">
              <h2 className="min-w-0 flex-1 truncate font-display font-black text-xl uppercase tracking-tight text-white">Herunterladen</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Schließen"
                className="shrink-0 w-9 h-9 -mr-1 rounded-xl grid place-items-center bg-white/5 border border-white/10 text-hl-mute hover:text-white cursor-pointer active:scale-95 transition-transform"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {inQueue ? (
              <div className="px-5 py-5 space-y-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.25rem)' }}>
                <div className="font-mono text-[11px] uppercase tracking-[0.05em] text-hl-mute">
                  {done} von {queue.length}
                </div>
                <ul className="space-y-1.5">
                  {queue.map((q, i) => (
                    <li key={q.key} className="flex min-w-0 items-center gap-2 text-sm">
                      <span
                        className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border ${
                          i < done ? 'border-brand-accent-light bg-brand-accent-light text-brand-dark' : 'border-white/20'
                        }`}
                      >
                        {i < done && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <span className={`min-w-0 truncate ${i < done ? 'text-hl-mute' : 'text-white'}`}>{q.label}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={next}
                  className="mt-2 w-full inline-flex items-center justify-center gap-2 rounded-[11px] bg-brand-accent-light px-5 py-3 text-sm font-bold text-brand-dark active:scale-[0.98] transition-transform"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 truncate">{queue[done]?.label}</span>
                </button>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto px-3 py-2">
                  {rawVideoId ? (
                    <>
                      <Row checked={game} onClick={() => setGame((v) => !v)} label="Stream-Bild (mit Einblendungen)" hint={quality ?? undefined} />
                      <Row checked={raw} onClick={() => setRaw((v) => !v)} label="Roh (ohne Einblendungen)" hint={rawQuality ?? undefined} />
                    </>
                  ) : (
                    <Row checked={game} onClick={() => setGame((v) => !v)} label="Ganzes Spiel" hint={quality ?? undefined} />
                  )}
                  {showAllGoals && <Row checked={allGoalsOn} onClick={toggleAllGoals} label="Alle Tore" />}
                  {clips.length > 0 && <div className="mx-2 my-1.5 border-t border-white/[.07]" />}
                  {clips.map((c) => (
                    <Row key={c.id} checked={picked.has(c.id)} onClick={() => toggleClip(c.id)} label={c.label} />
                  ))}
                </div>
                <div className="shrink-0 px-5 pt-3 border-t border-white/[.07]" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}>
                  <button
                    type="button"
                    onClick={start}
                    disabled={!selection.length}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-[11px] bg-brand-accent-light px-5 py-3 text-sm font-bold text-brand-dark active:scale-[0.98] transition-transform disabled:opacity-40 disabled:active:scale-100"
                  >
                    <Download className="h-4 w-4" />
                    {selection.length > 1 ? `${selection.length} Dateien herunterladen` : 'Herunterladen'}
                  </button>
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      </AnimatePresence>
    </ModalPortal>
  );
}

function Row({ checked, onClick, label, hint }: { checked: boolean; onClick: () => void; label: string; hint?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onClick}
      className="flex w-full min-w-0 items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-white/[.04] active:bg-white/[.06]"
    >
      <span
        className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border transition-colors ${
          checked ? 'border-brand-accent-light bg-brand-accent-light text-brand-dark' : 'border-white/25'
        }`}
      >
        {checked && <Check className="h-3.5 w-3.5" />}
      </span>
      <span className="min-w-0 flex-1 truncate text-[15px] text-white">{label}</span>
      {hint && <span className="shrink-0 font-mono text-[11px] text-hl-mute">{hint}</span>}
    </button>
  );
}
