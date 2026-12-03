import { useMemo, useState } from 'react';
import { HardDrive, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';

// ===========================================================================
// Speicher aufräumen (nur Super-Admins): zeigt zuerst nur eine Übersicht, was im
// Blob-Speicher liegt und nirgends mehr benutzt wird (z. B. Fotos gelöschter
// Galerie-Ordner). Gelöscht wird erst nach ausdrücklicher Bestätigung – und der
// Server prüft dabei nochmal, ob jede Datei wirklich noch unbenutzt ist.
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

const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toLocaleString('de-DE', { maximumFractionDigits: 2 })} GB` : `${(b / 1024 ** 2).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`);
const files = (n: number) => `${n.toLocaleString('de-DE')} ${n === 1 ? 'Datei' : 'Dateien'}`;
const isImage = (p: string) => /\.(webp|jpe?g|png|gif|avif)$/i.test(p);
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

export default function StorageAdmin() {
  const [scan, setScan] = useState<Scan | null>(null);
  const [busy, setBusy] = useState<'scan' | 'delete' | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [showAll, setShowAll] = useState(false);

  const load = async () => {
    setBusy('scan');
    setError('');
    try {
      setScan(await apiFetch<Scan>('/api/upload?resource=storage'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Prüfung fehlgeschlagen');
    } finally {
      setBusy(null);
    }
  };

  // Unbenutzte Dateien nach Upload-Tag gruppiert – so erkennt man z. B. einen
  // gelöschten Spieltag-Ordner auf einen Blick.
  const byDay = useMemo(() => {
    const m = new Map<string, { files: number; bytes: number; first: string }>();
    for (const b of scan?.orphans ?? []) {
      const k = b.uploadedAt.slice(0, 10);
      const e = m.get(k) ?? { files: 0, bytes: 0, first: b.uploadedAt };
      e.files += 1;
      e.bytes += b.size;
      m.set(k, e);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [scan]);

  const orphanBytes = scan?.orphans.reduce((s, b) => s + b.size, 0) ?? 0;
  const images = (scan?.orphans ?? []).filter((b) => isImage(b.pathname));
  const shown = showAll ? images : images.slice(0, 48);

  const remove = async () => {
    if (!scan || scan.orphans.length === 0) return;
    const ok = confirm(
      `${files(scan.orphans.length)} (${mb(orphanBytes)}) endgültig aus dem Speicher löschen?\n\nDas kann nicht rückgängig gemacht werden.`
    );
    if (!ok) return;
    setBusy('delete');
    setError('');
    try {
      const r = await apiFetch<{ files: number; bytes: number }>('/api/upload?resource=storage', {
        method: 'POST',
        body: JSON.stringify({ urls: scan.orphans.map((b) => b.url) }),
      });
      setDone(`${r.files} Dateien gelöscht · ${mb(r.bytes)} frei`);
      setScan(await apiFetch<Scan>('/api/upload?resource=storage'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Löschen fehlgeschlagen');
    } finally {
      setBusy(null);
    }
  };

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
              { label: 'Unbenutzt', v: { files: scan.orphans.length, bytes: orphanBytes }, tone: 'text-[#E9C46A]' },
              { label: 'Neu (unter 24 h, bleibt)', v: scan.recent, tone: 'text-hl-mute' },
            ].map((t) => (
              <div key={t.label} className="rounded-2xl border border-white/10 bg-white/[.03] p-3.5 min-w-0">
                <div className={`font-display font-black text-2xl sm:text-3xl leading-none tabular-nums ${t.tone}`}>{mb(t.v.bytes)}</div>
                <div className="mt-1.5 text-[12px] font-sans font-semibold text-hl-soft leading-tight">{t.label}</div>
                <div className="text-[12px] font-sans text-hl-mute tabular-nums">{files(t.v.files)}</div>
              </div>
            ))}
          </div>

          {scan.orphans.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-white/[.03] px-4 py-3 text-sm text-hl-soft">Keine unbenutzten Dateien.</div>
          ) : (
            <>
              <div className="rounded-2xl border border-white/10 overflow-hidden">
                <div className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-hl-faint border-b border-white/[.08]">Unbenutzt nach Upload-Tag</div>
                <ul className="divide-y divide-white/[.06]">
                  {byDay.map(([day, e]) => (
                    <li key={day} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                      <span className="text-white font-semibold">{dayLabel(e.first)}</span>
                      <span className="text-hl-soft tabular-nums">
                        {files(e.files)} · {mb(e.bytes)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {scan.canDelete ? (
                <button
                  type="button"
                  onClick={remove}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 border border-rose-400/50 bg-rose-500/15 text-rose-100 font-sans font-extrabold text-sm cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4" />
                  {busy === 'delete' ? 'Wird gelöscht …' : `${files(scan.orphans.length)} (${mb(orphanBytes)}) endgültig löschen`}
                </button>
              ) : (
                <div className="flex items-center gap-2 text-sm text-hl-mute">
                  <HardDrive className="w-4 h-4 shrink-0" />
                  Löschen geht nur auf der Live-Seite.
                </div>
              )}

              {images.length > 0 && (
                <div>
                  <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-1.5">
                    {shown.map((b) => (
                      <a key={b.url} href={b.url} target="_blank" rel="noreferrer" className="block aspect-square rounded-lg overflow-hidden bg-white/5" title={b.pathname}>
                        <img src={b.url} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                      </a>
                    ))}
                  </div>
                  {images.length > shown.length && (
                    <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-xs font-bold uppercase tracking-wider text-brand-accent-light cursor-pointer">
                      Alle {images.length.toLocaleString('de-DE')} Bilder anzeigen
                    </button>
                  )}
                </div>
              )}

            </>
          )}
        </>
      )}
    </div>
  );
}
