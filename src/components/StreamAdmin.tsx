import { useEffect, useRef, useState } from 'react';
import { Loader2, Check, Twitch, Copy, ExternalLink, Minus, Plus } from 'lucide-react';
import type { StreamsConfig } from '../types';
import { fetchStreams, saveStreams, fetchLeagueStreams, saveLeagueStreams } from '../lib/streams';
import { apiFetch } from '../lib/api';

// Admin: die beiden Streams (Feld 1 / Feld 2) konfigurieren.
// variant='event'  → Testspieltag-Kanäle (Settings-Key 'streams')
// variant='league' → echte Liga-Kanäle   (Settings-Key 'leagueStreams')
export default function StreamAdmin({ variant = 'event' }: { variant?: 'event' | 'league' }) {
  const load = variant === 'league' ? fetchLeagueStreams : fetchStreams;
  const persist: (cfg: StreamsConfig) => Promise<StreamsConfig> = variant === 'league' ? saveLeagueStreams : saveStreams;
  const context = variant === 'league' ? 'die echte Liga' : 'den Testspieltag';

  const [active, setActive] = useState(false);
  const [field1, setField1] = useState('');
  const [field2, setField2] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    load()
      .then((c) => { setActive(!!c.active); setField1(c.field1 || ''); setField2(c.field2 || ''); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [variant]);

  const save = async (nextActive?: boolean) => {
    const a = nextActive ?? active;
    setSaving(true);
    setSaved(false);
    try {
      const c = await persist({ active: a, field1: field1.trim(), field2: field2.trim() });
      setActive(!!c.active); setField1(c.field1 || ''); setField2(c.field2 || '');
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="flex items-center justify-center py-6 text-hl-mute"><Loader2 className="w-5 h-5 animate-spin" /></div>;

  const inputCls = 'w-full bg-brand-dark border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white font-sans focus:outline-none focus:border-brand-accent-light placeholder:text-hl-faint';

  return (
    <div>
      <p className="text-[13px] text-hl-mute font-sans mb-4 leading-relaxed">
        Zwei parallele Twitch-Streams für {context} (Feld 1 &amp; Feld 2). Trage nur den <b>Kanalnamen</b> ein
        (nicht die ganze URL), z. B. <span className="font-mono text-hl-soft">heroleague1</span>. Scoreboard, Uhr und
        Tor-Einblendung kommen direkt aus OBS (siehe „OBS-Einblendung“) – auf der Website läuft nur der Stream selbst.
      </p>

      <div className="flex items-center justify-between gap-3 hl-surf-soft border border-white/10 rounded-xl px-4 py-3 mb-4">
        <div className="min-w-0">
          <div className="text-sm font-sans font-bold text-white">Streams anzeigen</div>
          <div className="text-[12px] text-hl-mute font-sans">Blendet den Live-Bereich auf der Startseite ein.</div>
        </div>
        <button
          onClick={() => save(!active)}
          disabled={saving}
          className={`shrink-0 relative w-12 h-7 rounded-full transition-colors cursor-pointer ${active ? 'bg-brand-accent-light' : 'bg-white/15'}`}
          aria-pressed={active}
        >
          <span className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white transition-transform ${active ? 'translate-x-5' : ''}`} />
        </button>
      </div>

      <div className="space-y-3">
        <div>
          <label className="flex items-center gap-1.5 text-[12px] font-sans font-bold uppercase tracking-wider text-hl-dim mb-1">
            <Twitch className="w-3.5 h-3.5" style={{ color: '#9147FF' }} /> Feld 1 – Twitch-Kanal
          </label>
          <input value={field1} onChange={(e) => setField1(e.target.value)} placeholder="z. B. heroleague1" className={inputCls} />
        </div>
        <div>
          <label className="flex items-center gap-1.5 text-[12px] font-sans font-bold uppercase tracking-wider text-hl-dim mb-1">
            <Twitch className="w-3.5 h-3.5" style={{ color: '#9147FF' }} /> Feld 2 – Twitch-Kanal
          </label>
          <input value={field2} onChange={(e) => setField2(e.target.value)} placeholder="z. B. heroleague2" className={inputCls} />
        </div>
      </div>

      <button
        onClick={() => save()}
        disabled={saving}
        className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-brand-accent-light px-4 py-2.5 text-sm font-sans font-black uppercase tracking-wider text-[#04120d] cursor-pointer active:scale-[0.98] transition-transform disabled:opacity-60"
      >
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : saved ? <Check className="w-4 h-4" /> : null}
        {saved ? 'Gespeichert' : 'Kanäle speichern'}
      </button>
    </div>
  );
}

// OBS-Einblendungen: fertige Links für die „Browser"-Quellen in OBS (1920×1080),
// je Feld beschriftet, wohin sie gehören – plus Vorschauen, Auto-Replay-
// Notschalter und Kurz-Anleitung für den Szenen-Aufbau.
type ObsLink = { title: string; where: string; url: string; note?: string };

function CopyRow({ link, copied, onCopy, previews }: { link: ObsLink; copied: boolean; onCopy: () => void; previews: { label: string; url: string }[] }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/20 p-3 min-w-0">
      <div className="text-sm font-sans font-black text-white">{link.title}</div>
      <div className="text-[12px] font-sans text-hl-mute">{link.where}</div>
      <div className="mt-2 truncate font-mono text-[12px] text-hl-soft bg-black/30 border border-white/10 rounded-lg px-2 py-1.5">{link.url}</div>
      {link.note && <div className="mt-1 text-[11px] font-sans text-hl-dim">{link.note}</div>}
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          onClick={onCopy}
          className="inline-flex items-center gap-1 rounded-lg bg-brand-accent-light px-3 py-1.5 text-[11px] font-sans font-black uppercase tracking-wider text-[#04120d] cursor-pointer active:scale-95 transition-transform"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Kopiert' : 'Link kopieren'}
        </button>
        {previews.map((p) => (
          <a
            key={p.url}
            href={p.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-1.5 text-[11px] font-sans font-bold uppercase tracking-wider text-white hover:border-white/30"
          >
            <ExternalLink className="w-3.5 h-3.5" /> {p.label}
          </a>
        ))}
      </div>
    </div>
  );
}

export function ObsLinks() {
  const [copied, setCopied] = useState<string | null>(null);
  const [replayOn, setReplayOn] = useState<boolean | null>(null);
  const [savingReplay, setSavingReplay] = useState(false);
  // Wie viele Sekunden vor dem Tor das Replay zeigt (wird live an OBS übertragen).
  const [replaySec, setReplaySec] = useState<number | null>(null);
  const [secState, setSecState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const secTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const base = typeof window !== 'undefined' ? window.location.origin : '';
  // Schlüssel fürs Handy-Stream-Deck (nur Super-Admins bekommen ihn).
  const [deckKey, setDeckKey] = useState('');
  useEffect(() => {
    apiFetch<{ key?: string }>('/api/obs-deck')
      .then((d) => setDeckKey(d?.key ?? ''))
      .catch(() => setDeckKey(''));
  }, []);

  useEffect(() => {
    apiFetch<{ enabled?: boolean; seconds?: number }>('/api/twitch?resource=replay')
      .then((d) => {
        setReplayOn(d?.enabled !== false);
        setReplaySec(Number(d?.seconds) || 8);
      })
      .catch(() => {
        setReplayOn(true);
        setReplaySec(8);
      });
    return () => clearTimeout(secTimer.current);
  }, []);

  const toggleReplay = async () => {
    if (replayOn === null) return;
    setSavingReplay(true);
    try {
      const d = await apiFetch<{ enabled: boolean }>('/api/twitch?resource=replay', {
        method: 'POST',
        body: JSON.stringify({ enabled: !replayOn, seconds: replaySec ?? 8 }),
      });
      setReplayOn(d.enabled);
    } finally {
      setSavingReplay(false);
    }
  };

  const changeSec = (v: number) => {
    const next = Math.min(15, Math.max(3, Math.round(v * 2) / 2));
    setReplaySec(next);
    setSecState('saving');
    clearTimeout(secTimer.current);
    secTimer.current = setTimeout(async () => {
      try {
        await apiFetch('/api/twitch?resource=replay', {
          method: 'POST',
          body: JSON.stringify({ enabled: replayOn !== false, seconds: next }),
        });
        setSecState('saved');
      } catch {
        setSecState('error');
      }
    }, 500);
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      window.prompt('Link kopieren:', url);
    }
  };

  const fields = [1, 2].map((f) => {
    const port = 4454 + f;
    const pv = `${base}/overlay?feld=${f}&bg=1&test=1`;
    return {
      field: f,
      links: [
        {
          link: {
            title: 'Spielfeld-Overlay (mit Auto-Replay)',
            where: `Szenen „Spielfeld", „Live-Cam", „Replay 1" und „Replay 2" – überall DIESELBE Quelle (Kopie als Verweis)`,
            url: `${base}/overlay?feld=${f}&replay=1&obs=${port}${deckKey ? `&key=${deckKey}` : ''}`,
            note: `obs-websocket dieses OBS: Port ${port}. Mit Passwort in OBS hinten anhängen: &pw=…`,
          },
          previews: [
            { label: 'Vorschau', url: pv },
            { label: 'Tor + Replay', url: `${pv}&replay=1&gap=14` },
            { label: 'Nächstes Spiel', url: `${pv}&idle=1` },
            { label: 'Nächster Spieltag', url: `${pv}&idle=1&nextday=1` },
            { label: 'Feldwechsel', url: `${pv}&idle=1&moved=1` },
          ],
        },
        {
          link: {
            title: 'Schiri-Cam',
            where: 'Szene „Schiri-Cam"',
            url: `${base}/overlay?feld=${f}&cam=schiri`,
          },
          previews: [{ label: 'Vorschau', url: `${base}/overlay?feld=${f}&cam=schiri&bg=1&test=1` }],
        },
      ],
    };
  });

  return (
    <div>
      {deckKey && (
        <a
          href="/deck"
          className="flex items-center justify-between gap-3 rounded-xl px-4 py-3 mb-4 border border-[rgba(34,223,201,.35)] bg-[rgba(34,223,201,.08)] hover:bg-[rgba(34,223,201,.14)] transition-colors"
        >
          <div className="min-w-0">
            <div className="text-sm font-sans font-bold text-white">Handy-Stream-Deck öffnen</div>
            <div className="text-[12px] text-hl-mute font-sans truncate">{base.replace(/^https?:\/\//, '')}/deck · Szenen & Ton beider OBS vom Handy</div>
          </div>
          <ExternalLink className="w-4 h-4 text-brand-accent-light shrink-0" />
        </a>
      )}
      <div className="flex items-center justify-between gap-3 hl-surf-soft border border-white/10 rounded-xl px-4 py-3 mb-4">
        <div className="min-w-0">
          <div className="text-sm font-sans font-bold text-white">Auto-Replay bei Toren</div>
          <div className="text-[12px] text-hl-mute font-sans">Notschalter für beide Felder – wirkt in wenigen Sekunden.</div>
        </div>
        <button
          onClick={toggleReplay}
          disabled={savingReplay || replayOn === null}
          className={`shrink-0 relative w-12 h-7 rounded-full transition-colors cursor-pointer disabled:opacity-60 ${replayOn ? 'bg-brand-accent-light' : 'bg-white/15'}`}
          aria-pressed={!!replayOn}
          aria-label="Auto-Replay an/aus"
        >
          <span className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white transition-transform ${replayOn ? 'translate-x-5' : ''}`} />
        </button>
      </div>

      {replaySec !== null && (
        <div className="hl-surf-soft border border-white/10 rounded-xl px-4 py-3 mb-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="text-sm font-sans font-bold text-white">Replay-Länge: Sekunden vor dem Tor</div>
              <div className="text-[12px] text-hl-mute font-sans">
                Beide Felder · gilt ab dem nächsten Tor
                {secState === 'saving' ? ' · speichert …' : secState === 'saved' ? ' · gespeichert' : secState === 'error' ? ' · Fehler beim Speichern' : ''}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => changeSec(replaySec - 0.5)}
                disabled={replaySec <= 3}
                aria-label="Weniger Sekunden"
                className="w-10 h-10 rounded-lg bg-white/[.06] border border-white/10 text-white flex items-center justify-center disabled:opacity-40 active:scale-95 cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-16 text-center font-display font-black text-2xl text-white tabular-nums">{String(replaySec).replace('.', ',')} s</span>
              <button
                type="button"
                onClick={() => changeSec(replaySec + 0.5)}
                disabled={replaySec >= 15}
                aria-label="Mehr Sekunden"
                className="w-10 h-10 rounded-lg bg-white/[.06] border border-white/10 text-white flex items-center justify-center disabled:opacity-40 active:scale-95 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>
          <input
            type="range"
            min={3}
            max={15}
            step={0.5}
            value={replaySec}
            onChange={(e) => changeSec(Number(e.target.value))}
            className="mt-3 w-full accent-[#22DFC9] cursor-pointer"
            aria-label="Sekunden vor dem Tor"
          />
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {fields.map((f) => (
          <div key={f.field} className="rounded-2xl border border-white/10 bg-white/[.02] p-3 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-2 px-1">
              <span className="font-display font-black uppercase tracking-tight text-white text-lg">Feld {f.field}</span>
              <span className="text-[11px] font-sans font-bold uppercase tracking-wider text-hl-dim">OBS „Feld {f.field}"</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5">
              {f.links.map((l) => (
                <CopyRow key={l.link.url} link={l.link} copied={copied === l.link.url} onCopy={() => copy(l.link.url)} previews={l.previews} />
              ))}
            </div>
          </div>
        ))}
      </div>

      <details className="mt-4 rounded-xl border border-white/10 bg-black/20 px-4 py-3 group">
        <summary className="cursor-pointer text-sm font-sans font-bold text-white">Anleitung: OBS-Szenen je Feld</summary>
        <div className="mt-3 space-y-3 text-[13px] text-hl-soft font-sans leading-relaxed">
          <p>Zwei getrennte OBS (je eins pro Feld), jedes nur mit seiner eigenen Capture-Karte. Browser-Quelle immer <b>1920 × 1080</b>, ganz oben in der Szene.</p>
          <ol className="list-decimal pl-5 space-y-1.5">
            <li><b>Spielfeld</b>: Capture-Karte (GoPro, Bild + Ton) · Spielfeld-Overlay · optional DJI-Mikros.</li>
            <li><b>Live-Cam</b>: Handykamera · DJI-Mikro · Spielfeld-Overlay.</li>
            <li><b>Schiri-Cam</b>: Schiri-Kamera · DJI-Ton vom Schiri · Schiri-Cam-Overlay.</li>
            <li><b>Replay 1</b> / <b>Replay 2</b>: Capture-Karte (ganz unten, für den Live-Ton) · „Replay-Quelle 1" bzw. „2" · Spielfeld-Overlay. Übergang: Schnitt.</li>
          </ol>
          <p>
            Auto-Replay braucht das Plugin „Replay Source": Replay-Filter auf der Capture-Karte (Puffer direkt an der Kamera), zwei Replay-Quellen (Dauer setzt das Overlay
            aus dem Regler oben, Tempo 75 %, beim Einblenden neu starten, am Ende pausieren) und obs-websocket (Werkzeuge → WebSocket-Server, Port {4455} bzw. {4456}).
            Das Overlay schaltet dann selbst auf „Replay 1/2" und zurück.
          </p>
          <p>Die Links bleiben für jeden Spieltag gleich. Welches Spiel wo läuft, kommt aus dem Spielplan – der Schiri kann ein Spiel in der Schiri-App auf das andere Feld verlegen.</p>
        </div>
      </details>
    </div>
  );
}
