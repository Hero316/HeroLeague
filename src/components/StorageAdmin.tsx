import { useMemo, useState } from 'react';
import { Check, ChevronDown, ExternalLink, HardDrive, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';

// ===========================================================================
// Speicher aufräumen (nur Super-Admins): zeigt zuerst nur eine Übersicht, was im
// Blob-Speicher liegt und nirgends mehr benutzt wird (z. B. Fotos gelöschter
// Galerie-Ordner). Gelöscht wird NUR, was man gezielt auswählt – pro Upload-Tag
// (nur Bilder; Audio/PDF & Co. werden nie mit ausgewählt) und einzeln abwählbar.
// Der Server prüft beim Löschen nochmal, ob jede Datei wirklich unbenutzt ist.
// ===========================================================================

interface Blob {
  url: string;
  pathname: string;
  size: number;
  uploadedAt: string;
}
interface Scan {
  total: { files: number; bytes: number };
  used: { files: number; bytes: number };
  orphans: Blob[];
  recent: { files: number; bytes: number };
  canDelete: boolean;
  env: string;
}
interface Day {
  key: string; // YYYY-MM-DD (lokale Zeit)
  label: string;
  images: Blob[];
  others: Blob[];
}

const mb = (b: number) =>
  b >= 1024 ** 3
    ? `${(b / 1024 ** 3).toLocaleString('de-DE', { maximumFractionDigits: 2 })} GB`
    : `${(b / 1024 ** 2).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
const count = (n: number, one: string, many: string) => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`;
const isImage = (p: string) => /\.(webp|jpe?g|png|gif|avif)$/i.test(p);
const localDay = (iso: string) => new Date(iso).toLocaleDateString('sv-SE'); // YYYY-MM-DD
const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const sumBytes = (l: Blob[]) => l.reduce((s, b) => s + b.size, 0);

export default function StorageAdmin() {
  const [scan, setScan] = useState<Scan | null>(null);
  const [busy, setBusy] = useState<'scan' | 'delete' | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const fetchScan = async () => {
    const s = await apiFetch<Scan>('/api/upload?resource=storage');
    setScan(s);
    setSelected(new Set());
    setShowAll(false);
  };
  const load = async () => {
    setBusy('scan');
    setError('');
    setDone('');
    try {
      await fetchScan();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Prüfung fehlgeschlagen');
    } finally {
      setBusy(null);
    }
  };

  // Unbenutzte Dateien nach Upload-Tag (lokale Zeit), Bilder getrennt vom Rest.
  const days = useMemo<Day[]>(() => {
    const m = new Map<string, Day>();
    for (const b of scan?.orphans ?? []) {
      const key = localDay(b.uploadedAt);
      const d = m.get(key) ?? { key, label: dayLabel(b.uploadedAt), images: [], others: [] };
      (isImage(b.pathname) ? d.images : d.others).push(b);
      m.set(key, d);
    }
    return [...m.values()].sort((a, b) => b.key.localeCompare(a.key));
  }, [scan]);

  const byUrl = useMemo(() => new Map((scan?.orphans ?? []).map((b) => [b.url, b])), [scan]);
  const chosen = [...selected].map((u) => byUrl.get(u)).filter((b): b is Blob => !!b);
  const chosenBytes = sumBytes(chosen);

  const toggle = (url: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(url)) n.delete(url);
      else n.add(url);
      return n;
    });
  // Tag anhaken = alle BILDER dieses Tages; nochmal = alle wieder abwählen.
  const dayState = (d: Day) => {
    const n = d.images.filter((b) => selected.has(b.url)).length;
    return n === 0 ? 'none' : n === d.images.length ? 'all' : 'some';
  };
  const toggleDay = (d: Day) =>
    setSelected((s) => {
      const n = new Set(s);
      const all = d.images.every((b) => n.has(b.url));
      for (const b of d.images) {
        if (all) n.delete(b.url);
        else n.add(b.url);
      }
      return n;
    });

  const remove = async () => {
    if (chosen.length === 0) return;
    const ok = confirm(
      `${count(chosen.length, 'ausgewähltes Bild', 'ausgewählte Bilder')} (${mb(chosenBytes)}) endgültig aus dem Speicher löschen?\n\nDas kann nicht rückgängig gemacht werden.`
    );
    if (!ok) return;
    setBusy('delete');
    setError('');
    try {
      const r = await apiFetch<{ files: number; bytes: number }>('/api/upload?resource=storage', {
        method: 'POST',
        body: JSON.stringify({ urls: chosen.map((b) => b.url) }),
      });
      await fetchScan();
      setDone(`${count(r.files, 'Datei', 'Dateien')} gelöscht · ${mb(r.bytes)} frei`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Löschen fehlgeschlagen');
    } finally {
      setBusy(null);
    }
  };

  const openDay = days.find((d) => d.key === open) ?? null;
  const preview = openDay ? (showAll ? openDay.images : openDay.images.slice(0, 60)) : [];

  return (
    <div className="space-y-4 min-w-0">
      <button
        type="button"
        onClick={load}
        disabled={busy !== null}
        className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 bg-brand-accent-light text-[#04201c] font-sans font-extrabold text-sm uppercase tracking-wider cursor-pointer disabled:opacity-60"
      >
        <RefreshCw className={`w-4 h-4 ${busy === 'scan' ? 'animate-spin' : ''}`} />
        {busy === 'scan' ? 'Speicher wird geprüft …' : scan ? 'Neu prüfen' : 'Speicher prüfen'}
      </button>

      {error && <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div>}
      {done && <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">{done}</div>}

      {scan && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {[
              { label: 'Belegt gesamt', v: scan.total, tone: 'text-white' },
              { label: 'Wird benutzt', v: scan.used, tone: 'text-emerald-300' },
              { label: 'Unbenutzt', v: { files: scan.orphans.length, bytes: sumBytes(scan.orphans) }, tone: 'text-[#E9C46A]' },
              { label: 'Neu (unter 24 h, bleibt)', v: scan.recent, tone: 'text-hl-mute' },
            ].map((t) => (
              <div key={t.label} className="rounded-2xl border border-white/10 bg-white/[.03] p-3.5 min-w-0">
                <div className={`font-display font-black text-2xl sm:text-3xl leading-none tabular-nums ${t.tone}`}>{mb(t.v.bytes)}</div>
                <div className="mt-1.5 text-[12px] font-sans font-semibold text-hl-soft leading-tight">{t.label}</div>
                <div className="text-[12px] font-sans text-hl-mute tabular-nums">{count(t.v.files, 'Datei', 'Dateien')}</div>
              </div>
            ))}
          </div>

          {days.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-white/[.03] px-4 py-3 text-sm text-hl-soft">Keine unbenutzten Dateien.</div>
          ) : (
            <>
              <div className="rounded-2xl border border-white/10 overflow-hidden">
                <div className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-hl-faint border-b border-white/[.08]">
                  Unbenutzt nach Upload-Tag
                </div>
                <ul className="divide-y divide-white/[.06]">
                  {days.map((d) => {
                    const st = dayState(d);
                    const isOpen = open === d.key;
                    return (
                      <li key={d.key}>
                        <div className="flex items-center gap-3 px-3 sm:px-4 py-2.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => toggleDay(d)}
                            disabled={d.images.length === 0}
                            aria-pressed={st === 'all'}
                            title={d.images.length ? 'Alle Bilder dieses Tages auswählen' : 'Keine Bilder an diesem Tag'}
                            className={`shrink-0 w-6 h-6 rounded-md border grid place-items-center cursor-pointer disabled:opacity-30 disabled:cursor-default ${
                              st === 'none' ? 'border-white/30' : 'border-[#E9C46A] bg-[#E9C46A] text-[#1a1406]'
                            }`}
                          >
                            {st === 'all' && <Check className="w-4 h-4" strokeWidth={3} />}
                            {st === 'some' && <span className="block w-2.5 h-0.5 bg-[#1a1406] rounded" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(isOpen ? null : d.key);
                              setShowAll(false);
                            }}
                            className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-semibold text-white">{d.label}</span>
                              <span className="block text-[12px] text-hl-mute tabular-nums">
                                {count(d.images.length, 'Bild', 'Bilder')} · {mb(sumBytes(d.images))}
                                {d.others.length > 0 && ` · dazu ${count(d.others.length, 'andere Datei', 'andere Dateien')} (werden nicht ausgewählt)`}
                              </span>
                            </span>
                            {d.images.length > 0 && <ChevronDown className={`w-5 h-5 shrink-0 text-hl-mute transition-transform ${isOpen ? 'rotate-180' : ''}`} />}
                          </button>
                        </div>
                        {isOpen && openDay && openDay.images.length > 0 && (
                          <div className="px-3 sm:px-4 pb-3">
                            <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-1.5">
                              {preview.map((b) => {
                                const on = selected.has(b.url);
                                return (
                                  <div key={b.url} className="relative aspect-square rounded-lg overflow-hidden bg-white/5">
                                    <button type="button" onClick={() => toggle(b.url)} title={b.pathname} className="block w-full h-full cursor-pointer">
                                      <img src={b.url} alt="" loading="lazy" decoding="async" className={`w-full h-full object-cover transition-opacity ${on ? 'opacity-100' : 'opacity-45'}`} />
                                      <span
                                        className={`absolute top-1 left-1 w-5 h-5 rounded-md border grid place-items-center ${
                                          on ? 'border-[#E9C46A] bg-[#E9C46A] text-[#1a1406]' : 'border-white/60 bg-black/40'
                                        }`}
                                      >
                                        {on && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                                      </span>
                                    </button>
                                    <a
                                      href={b.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      title="Groß ansehen"
                                      className="absolute top-1 right-1 w-5 h-5 rounded-md bg-black/50 grid place-items-center text-white/85"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  </div>
                                );
                              })}
                            </div>
                            {openDay.images.length > preview.length && (
                              <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-xs font-bold uppercase tracking-wider text-brand-accent-light cursor-pointer">
                                Alle {count(openDay.images.length, 'Bild', 'Bilder')} anzeigen
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>

              {scan.canDelete ? (
                // Klebt beim Scrollen unten (große Tage = viele Vorschaubilder).
                <div className="sticky z-10 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)]">
                <button
                  type="button"
                  onClick={remove}
                  disabled={busy !== null || chosen.length === 0}
                  className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 border border-rose-400/50 bg-[#2a1216] text-rose-100 font-sans font-extrabold text-sm cursor-pointer shadow-[0_10px_30px_-10px_rgba(0,0,0,.8)] disabled:opacity-60 disabled:cursor-default"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  {busy === 'delete'
                    ? 'Wird gelöscht …'
                    : chosen.length === 0
                      ? 'Tag oder Bilder auswählen'
                      : `${count(chosen.length, 'Bild', 'Bilder')} (${mb(chosenBytes)}) endgültig löschen`}
                </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm text-hl-mute">
                  <HardDrive className="w-4 h-4 shrink-0" />
                  Löschen geht nur auf der Live-Seite.
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
