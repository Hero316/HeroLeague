import { useEffect, useMemo, useState } from 'react';
import { motion, type Variants } from 'motion/react';
import { ArrowLeft, ChevronRight, Clapperboard, Clock, Eye, Loader2, Timer } from 'lucide-react';
import { ModalPortal } from './ui';
import { useBackClose } from '../lib/backStack';
import { connectBunny, fetchVideoStats, type VideoGameStat, type VideoStats } from '../lib/collab';

// Aufrufe und Wiedergabezeit der Spiel-Videos (Zahlen aus Bunny Stream):
// Karte auf „Start" der Team-App und die volle Ansicht mit allen Spielen.

const RANGES = [7, 30, 90];
const fmt = (n: number) => n.toLocaleString('de-DE');

// Sekunden → „4:07" (Spielzeit) bzw. „34 Min." / „28,9 Std." (Summen)
function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function total(sec: number): string {
  if (sec < 3600) return `${Math.round(sec / 60)} Min.`;
  const h = sec / 3600;
  return `${h >= 100 ? fmt(Math.round(h)) : h.toFixed(1).replace('.', ',')} Std.`;
}
const average = (sec: number, views: number) => (views > 0 ? clock(sec / views) : '–');
function dayLabel(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${Number(d)}.${Number(m)}.`;
}
const score = (g: VideoGameStat) => (g.homeScore != null && g.awayScore != null ? `${g.homeScore}:${g.awayScore}` : '');

const CARD_HEAD = 'text-xs font-mono uppercase tracking-wider text-hl-dim flex items-center gap-1.5';

export function VideoStatsCard({ variants }: { variants: Variants }) {
  const [data, setData] = useState<VideoStats | null>(null);
  const [open, setOpen] = useState(false);
  const load = () => fetchVideoStats(30).then(setData).catch(() => {});
  useEffect(() => { load(); }, []);

  // Noch nicht verbunden: nur Super-Admins sehen das Feld, alle anderen nichts.
  if (!data || (!data.configured && !data.canConnect)) return null;

  const last = data.daily.slice(-14);
  const max = Math.max(1, ...last.map((d) => d.views));
  const top = data.games[0];

  return (
    <motion.div variants={variants} className="hl-card rounded-3xl p-4 overflow-hidden">
      <div className="flex items-center justify-between mb-3">
        <span className={CARD_HEAD}><Clapperboard className="w-3.5 h-3.5 text-brand-accent-light" /> Spiel-Videos</span>
        {data.configured && !data.error && (
          <button onClick={() => setOpen(true)} className="text-[11px] font-bold uppercase tracking-wider text-brand-accent-light hover:opacity-80 cursor-pointer flex items-center gap-0.5">
            Mehr <ChevronRight className="w-3 h-3" />
          </button>
        )}
      </div>

      {data.error && <p className="text-[13px] text-hl-mute mb-3">{data.error}</p>}

      {!data.configured ? (
        <ConnectForm onDone={load} />
      ) : !data.error && (
        <>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: 'Aufrufe · 30 T.', value: fmt(data.views) },
              { label: 'Geschaut · 30 T.', value: total(data.watchSeconds) },
              { label: 'Ø je Aufruf', value: average(data.watchSeconds, data.views) },
            ].map((s) => (
              <div key={s.label} className="rounded-2xl px-1.5 py-2.5 text-center hl-surf-0 min-w-0">
                <div className="font-display font-black text-xl tabular-nums text-hl-text leading-none whitespace-nowrap">{s.value}</div>
                <div className="text-[10px] font-sans font-bold uppercase tracking-wide text-hl-dim mt-1">{s.label}</div>
              </div>
            ))}
          </div>

          <div className="flex items-end gap-1 mt-3">
            {last.map((d) => (
              <div key={d.day} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={`${dayLabel(d.day)}: ${d.views}`}>
                <div className="w-full flex items-end h-10">
                  <div className="w-full rounded-t-sm min-h-[2px]" style={{ height: `${Math.max(6, (d.views / max) * 100)}%`, background: 'linear-gradient(180deg, var(--section), color-mix(in srgb, var(--section) 55%, transparent))' }} />
                </div>
                <span className="text-[8px] font-mono text-hl-faint tabular-nums leading-none">{d.views}</span>
              </div>
            ))}
          </div>

          {top && top.views > 0 && (
            <button onClick={() => setOpen(true)} className="mt-3 w-full text-left flex items-center gap-3 rounded-2xl px-3 py-2.5 hl-surf-0 active:scale-[.99] transition-transform cursor-pointer">
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-mono uppercase tracking-wider text-brand-accent-light mb-0.5">Meistgesehen</div>
                <div className="text-[13px] font-sans font-semibold text-hl-text truncate">{top.home} – {top.away}</div>
              </div>
              <span className="flex items-center gap-1.5 shrink-0 font-display font-black text-lg tabular-nums text-hl-text"><Eye className="w-4 h-4 text-hl-dim" /> {fmt(top.views)}</span>
            </button>
          )}
        </>
      )}

      {open && <VideoStatsPanel initial={data} onClose={() => setOpen(false)} />}
    </motion.div>
  );
}

function ConnectForm({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await connectBunny(key.trim());
      setKey('');
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Das hat nicht geklappt.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-2.5">
      <p className="text-[13px] text-hl-soft leading-snug">
        In <a href="https://dash.bunny.net/stream" target="_blank" rel="noopener noreferrer" className="font-bold text-brand-accent-light">Bunny</a> unter HERO League › API den „Read-only API Key“ kopieren und hier einfügen.
      </p>
      <div className="flex gap-2">
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="Read-only API Key"
          aria-label="Read-only API Key"
          autoComplete="off"
          data-1p-ignore
          spellCheck={false}
          className="flex-1 min-w-0 rounded-xl px-3 py-2.5 text-base sm:text-sm text-hl-text hl-surf-0 border border-white/10 outline-none focus:border-brand-accent-light/60 placeholder:text-hl-faint"
        />
        <button type="submit" disabled={busy || !key.trim()} className="shrink-0 rounded-xl px-4 text-[13px] font-sans font-bold cursor-pointer active:scale-[.98] transition-transform disabled:opacity-40 bg-brand-accent-light text-[#062018]">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Verbinden'}
        </button>
      </div>
      {error && <p className="text-[12px]" style={{ color: '#FF8578' }}>{error}</p>}
    </form>
  );
}

function DayBars({ daily }: { daily: VideoStats['daily'] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map((d) => d.views));
  const shown = active != null ? daily[active] : null;
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - r.left) / r.width) * daily.length);
    setActive(Math.min(daily.length - 1, Math.max(0, i)));
  };
  return (
    <div className="hl-card rounded-2xl p-4">
      <div className="flex items-baseline justify-between gap-3 mb-3 text-[11px] font-mono">
        <span className="uppercase tracking-wider text-hl-dim">Aufrufe je Tag</span>
        <span className="tabular-nums text-hl-soft h-4 truncate">{shown ? `${dayLabel(shown.day)} · ${fmt(shown.views)} · ${total(shown.watchSeconds)}` : ''}</span>
      </div>
      <div className="flex items-end gap-[2px] h-28 touch-pan-y cursor-pointer" onPointerDown={pick} onPointerMove={pick} onPointerLeave={() => setActive(null)}>
        {daily.map((d, i) => (
          <div key={d.day} className="flex-1 min-w-0 rounded-t-sm min-h-[2px]" style={{ height: `${Math.max(1.5, (d.views / max) * 100)}%`, background: 'var(--section)', opacity: active == null || active === i ? 1 : 0.4 }} />
        ))}
      </div>
      <div className="flex justify-between text-[10px] font-mono text-hl-faint mt-1.5">
        <span>{dayLabel(daily[0].day)}</span>
        <span>{dayLabel(daily[daily.length - 1].day)}</span>
      </div>
    </div>
  );
}

type Sort = 'views' | 'watch' | 'day';

function VideoStatsPanel({ initial, onClose }: { initial: VideoStats; onClose: () => void }) {
  const [data, setData] = useState(initial);
  const [days, setDays] = useState(initial.days);
  const [loading, setLoading] = useState(false);
  const [sort, setSort] = useState<Sort>('views');
  useBackClose(true, onClose);

  const load = (d: number) => {
    setLoading(true);
    fetchVideoStats(d, true)
      .then((next) => { if (next.configured && !next.error) { setData(next); setDays(d); } })
      .catch(() => {})
      .finally(() => setLoading(false));
  };
  // Die Karte kennt nur die Aufrufe; die Wiedergabezeit je Spiel kommt erst hier dazu.
  useEffect(() => { load(initial.days); }, []);
  const changeRange = (d: number) => { if (d !== days && !loading) load(d); };

  const games = useMemo(() => {
    const by: Record<Sort, (a: VideoGameStat, b: VideoGameStat) => number> = {
      views: (a, b) => b.views - a.views || (b.watchSeconds ?? 0) - (a.watchSeconds ?? 0),
      watch: (a, b) => (b.watchSeconds ?? -1) - (a.watchSeconds ?? -1) || b.views - a.views,
      day: (a, b) => b.matchday - a.matchday || b.views - a.views,
    };
    return [...data.games].sort(by[sort]);
  }, [data.games, sort]);
  const value = (g: VideoGameStat) => (sort === 'watch' ? g.watchSeconds ?? 0 : g.views);
  const max = Math.max(1, ...games.map(value));

  const chip = (on: boolean) => `px-3 py-2 rounded-full text-[12px] font-sans font-bold cursor-pointer active:scale-[.97] transition-transform ${on ? 'bg-brand-accent-light text-[#062018]' : 'hl-surf-0 text-hl-mute'}`;

  return (
    <ModalPortal>
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 320, damping: 32 }} className="fixed inset-0 z-[80] flex flex-col hl-app-bg text-hl-text">
        <header className="flex items-center gap-2 px-2 pb-2 border-b border-white/10 hl-app-bar backdrop-blur-xl shrink-0" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 0.5rem)' }}>
          <button onClick={onClose} aria-label="Zurück" className="flex items-center px-2.5 py-2 rounded-lg text-hl-soft hover:text-white active:bg-white/10 cursor-pointer shrink-0"><ArrowLeft className="w-5 h-5" /></button>
          <span className="font-display font-black text-white uppercase tracking-tight text-base">Spiel-Videos</span>
          {loading && <Loader2 className="w-4 h-4 animate-spin text-hl-mute ml-auto mr-2" />}
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}>
          <div className="max-w-3xl mx-auto space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {RANGES.map((d) => <button key={d} onClick={() => changeRange(d)} className={chip(d === days)}>{d} Tage</button>)}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {([
                { icon: Eye, label: 'Aufrufe', value: fmt(data.views) },
                { icon: Clock, label: 'Geschaut', value: total(data.watchSeconds) },
                { icon: Timer, label: 'Ø je Aufruf', value: average(data.watchSeconds, data.views) },
              ] as const).map((s) => (
                <div key={s.label} className="hl-card rounded-2xl p-3 min-w-0">
                  <div className="flex items-center gap-1 text-hl-dim mb-1.5 min-w-0">
                    <s.icon className="hidden sm:block w-3.5 h-3.5 shrink-0" />
                    <span className="text-[10px] font-sans font-bold uppercase tracking-wide truncate">{s.label}</span>
                  </div>
                  <div className="font-display font-black text-xl sm:text-2xl tabular-nums text-hl-text leading-none whitespace-nowrap">{s.value}</div>
                </div>
              ))}
            </div>

            {data.daily.length > 1 && <DayBars daily={data.daily} />}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-hl-dim px-1">Alle Spiele · seit Start</span>
              <div className="flex flex-wrap gap-1.5">
                {([['views', 'Aufrufe'], ['watch', 'Geschaut'], ['day', 'Spieltag']] as const).map(([id, label]) => (
                  <button key={id} onClick={() => setSort(id)} className={chip(sort === id)}>{label}</button>
                ))}
              </div>
            </div>

            <div className="hl-card rounded-2xl divide-y divide-white/5">
              {games.map((g) => (
                <div key={g.matchId} className="px-3.5 py-3">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-sans font-semibold text-hl-text truncate">{g.home} – {g.away}</div>
                      <div className="text-[11px] font-sans text-hl-mute tabular-nums truncate mt-0.5">
                        {['Spieltag ' + g.matchday, score(g), g.views > 0 && g.watchSeconds != null ? `Ø ${average(g.watchSeconds, g.views)} von ${clock(g.length)}` : ''].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <span className="shrink-0 font-display font-black text-xl tabular-nums text-hl-text whitespace-nowrap">{sort !== 'watch' ? fmt(g.views) : g.watchSeconds == null ? '–' : total(g.watchSeconds)}</span>
                  </div>
                  <div className="h-1 rounded-full overflow-hidden bg-white/5 mt-2">
                    <div className="h-full rounded-full" style={{ width: `${(value(g) / max) * 100}%`, background: 'var(--section)' }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </motion.div>
    </ModalPortal>
  );
}
