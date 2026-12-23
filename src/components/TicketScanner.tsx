import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import readerWasm from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { Check, Flashlight, Keyboard, Loader2, Minus, Plus, X } from 'lucide-react';
import { scanCheckin, scanInfo, scanLookup, type ScanInfo, type ScanTicket } from '../lib/register';
import { useBackClose } from '../lib/backStack';

// ===========================================================================
// Einlass-Scanner (/scanner#e=<Veranstaltung>&k=<Schlüssel>). Helfer öffnen den
// Link aus dem Backoffice, ohne Login. QR-Code ins Feld halten → Name → wie
// viele kommen rein → fertig. Geht die Kamera nicht, wird der Code getippt.
// Der Schlüssel steht hinter dem #, landet also in keinem Server-Protokoll.
// ===========================================================================

// Leser-Datei vom eigenen Server laden statt von einem fremden CDN.
prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? readerWasm : prefix + path) } });

const GREEN = '#22DFC9';
const RED = '#E5484D';
const CODE = /^(?:HL)?-?([A-HJ-NP-Z2-9]{6})$/;
const parseCode = (raw: string): string | null => {
  const m = CODE.exec(raw.toUpperCase().replace(/\s+/g, ''));
  return m ? `HL-${m[1]}` : null;
};

type Sheet =
  | { kind: 'type' }
  | { kind: 'ticket'; ticket: ScanTicket; changed?: boolean }
  | { kind: 'bad'; title: string; text: string; retry?: string };
type Done = { ticket: ScanTicket; added: number; before: number };

export default function TicketScanner() {
  const [access] = useState(() => {
    const p = new URLSearchParams(window.location.hash.slice(1));
    return { eventKey: p.get('e') || '', key: p.get('k') || '' };
  });
  const [info, setInfo] = useState<ScanInfo | null>(null);
  const [blocked, setBlocked] = useState('');
  const [camera, setCamera] = useState<'start' | 'on' | 'off' | 'broken'>('start');
  const [torch, setTorch] = useState<boolean | null>(null); // null = kann das Gerät nicht
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [typed, setTyped] = useState('');
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);

  const video = useRef<HTMLVideoElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const working = useRef(false); // eine Abfrage läuft → nichts Neues lesen
  const last = useRef({ code: '', until: 0 }); // denselben Code nicht sofort nochmal

  const close = useCallback(() => {
    last.current.until = Date.now() + 2500;
    setSheet(null);
  }, []);
  useBackClose(sheet !== null, close);

  useEffect(() => {
    scanInfo(access).then(setInfo).catch((e) => setBlocked(e instanceof Error ? e.message : 'Scanner nicht erreichbar.'));
  }, [access]);

  // Kurzer Ton: hoch = drin, tief = Problem. Handys erlauben Ton erst nach dem
  // ersten Tippen, bis dahin bleibt er stumm.
  const beep = useCallback((ok: boolean) => {
    navigator.vibrate?.(ok ? 60 : [90, 60, 90]);
    const ctx = audio.current;
    if (!ctx || ctx.state !== 'running') return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 1046 : 220;
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
  }, []);
  const unlockAudio = () => {
    try {
      audio.current ??= new AudioContext();
      void audio.current.resume();
    } catch { /* ohne Ton weiter */ }
  };

  const lookup = useCallback(async (code: string) => {
    if (working.current) return;
    working.current = true;
    last.current = { code, until: Date.now() + 2500 };
    setBusy(true);
    try {
      const r = await scanLookup(access, code);
      if (r.stats) setInfo((i) => (i ? { ...i, ...r.stats } : i));
      if (r.ticket) {
        const left = r.ticket.quantity - r.ticket.arrived;
        setCount(Math.max(1, left));
        setSheet({ kind: 'ticket', ticket: r.ticket });
        if (left <= 0) beep(false);
        else navigator.vibrate?.(30);
      } else {
        setSheet({
          kind: 'bad',
          title: r.otherEvent ? 'Falsche Veranstaltung' : 'Ungültiges Ticket',
          text: r.otherEvent ? `${code} gehört zu „${r.otherEvent}".` : `${code} gibt es nicht.`,
        });
        beep(false);
      }
    } catch (e) {
      setSheet({ kind: 'bad', title: 'Nicht geprüft', text: e instanceof Error ? e.message : 'Keine Verbindung.', retry: code });
      beep(false);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }, [access, beep]);

  // --- Kamera ---------------------------------------------------------------
  useEffect(() => {
    if (blocked) return;
    let gone = false;
    let stream: MediaStream | null = null;
    let lock: WakeLockSentinel | null = null;
    const stop = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; track.current = null; };
    const start = async () => {
      stop();
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (gone) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        track.current = s.getVideoTracks()[0] ?? null;
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}); }
        const caps = track.current?.getCapabilities?.() as { torch?: boolean } | undefined;
        setTorch(caps?.torch ? false : null);
        setCamera('on');
      } catch {
        if (!gone) setCamera('off');
      }
      // Bildschirm soll am Eingang nicht ausgehen.
      try { lock = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* nicht unterstützt */ }
      if (gone) void lock?.release();
    };
    // Nach dem Sperren/App-Wechsel ist das Kamerabild am iPhone oft eingefroren.
    const wake = () => { if (document.visibilityState === 'visible') void start(); else stop(); };
    void start();
    document.addEventListener('visibilitychange', wake);
    return () => { gone = true; document.removeEventListener('visibilitychange', wake); stop(); void lock?.release(); };
  }, [blocked]);

  const reading = camera === 'on' && sheet === null && !!info;
  useEffect(() => {
    if (!reading) return;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let timer = 0;
    let stopped = false;
    let round = 0;
    const tick = async () => {
      const v = video.current;
      const w = windowRef.current;
      if (ctx && v && w && v.videoWidth && !working.current) {
        // Nur das helle Feld (plus etwas Rand) auswerten: Bildschirm → Kamerabild.
        const vb = v.getBoundingClientRect();
        const wb = w.getBoundingClientRect();
        const scale = Math.max(vb.width / v.videoWidth, vb.height / v.videoHeight);
        const side = Math.min((wb.width * 1.2) / scale, v.videoWidth, v.videoHeight);
        const cx = v.videoWidth / 2 + (wb.left + wb.width / 2 - vb.left - vb.width / 2) / scale;
        const cy = v.videoHeight / 2 + (wb.top + wb.height / 2 - vb.top - vb.height / 2) / scale;
        const sx = Math.min(Math.max(0, cx - side / 2), v.videoWidth - side);
        const sy = Math.min(Math.max(0, cy - side / 2), v.videoHeight - side);
        // Abwechselnd groß (weit weg) und klein (glättet Rauschen bei wenig Licht).
        const px = Math.min(round++ % 2 ? 260 : 560, Math.round(side));
        canvas.width = px;
        canvas.height = px;
        ctx.drawImage(v, sx, sy, side, side, 0, 0, px, px);
        let text = '';
        try {
          text = (await readBarcodes(ctx.getImageData(0, 0, px, px), { formats: ['QRCode'], maxNumberOfSymbols: 1 }))[0]?.text ?? '';
        } catch {
          if (!stopped) setCamera('broken'); // Leser konnte nicht laden → Code tippen
          return;
        }
        if (stopped) return;
        if (text) {
          const code = parseCode(text);
          const again = last.current.code === (code ?? text) && Date.now() < last.current.until;
          if (!again) {
            if (code) void lookup(code);
            else {
              last.current = { code: text, until: Date.now() + 2500 };
              setSheet({ kind: 'bad', title: 'Kein Ticket', text: 'Dieser QR-Code ist nicht von der Hero League.' });
              beep(false);
            }
          }
        }
      }
      timer = window.setTimeout(tick, 90);
    };
    void tick();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [reading, lookup, beep]);

  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(null), 6000);
    return () => window.clearTimeout(t);
  }, [done]);

  const toggleTorch = async () => {
    try {
      await track.current?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch { setTorch(null); }
  };

  const save = async (ticket: ScanTicket, total: number, undo = false) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await scanCheckin(access, ticket.code, total, ticket.arrived);
      setInfo((i) => (i ? { ...i, ...r.stats } : i));
      if (!r.ok) {
        // Ein zweiter Scanner war schneller → neuen Stand zeigen statt doppelt zählen.
        setDone(null);
        setCount(Math.max(1, r.ticket.quantity - r.ticket.arrived));
        setSheet({ kind: 'ticket', ticket: r.ticket, changed: true });
        beep(false);
        return;
      }
      if (undo) { setDone(null); return; }
      beep(true);
      last.current = { code: ticket.code, until: Date.now() + 5000 };
      setDone({ ticket: r.ticket, added: total - ticket.arrived, before: ticket.arrived });
      setSheet(null);
    } catch (e) {
      setDone(null);
      setSheet({ kind: 'bad', title: 'Nicht gespeichert', text: e instanceof Error ? e.message : 'Keine Verbindung.', retry: ticket.code });
      beep(false);
    } finally {
      setBusy(false);
    }
  };

  const typedCode = parseCode(typed);
  const openTyping = () => { setTyped(''); setSheet({ kind: 'type' }); };

  if (blocked) {
    return (
      <div className="min-h-[100svh] grid place-items-center bg-brand-dark px-6 text-center">
        <div>
          <h1 className="font-display font-black uppercase text-4xl text-white">Kein Zugang</h1>
          <p className="mt-3 text-[16px] text-hl-soft">{blocked}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 overflow-hidden bg-black text-white select-none" onPointerDown={unlockAudio}>
      <video ref={video} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />

      <div className="absolute inset-0 flex flex-col items-center" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 1rem)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.25rem)' }}>
        <div className="relative z-10 w-full px-5 text-center">
          <h1 className="font-display font-black uppercase leading-none tracking-tight text-[30px] truncate">{info?.title ?? 'Scanner'}</h1>
          <div className="mt-1.5 h-6 text-[16px] font-semibold tabular-nums">{info && `${info.inside} von ${info.sold} drin`}</div>
        </div>

        <div className="flex flex-1 items-center">
          {/* Das helle Feld: der riesige Schatten macht alles drumherum grau. */}
          <div ref={windowRef} className="relative rounded-[28px] border-[5px] transition-colors duration-200"
            style={{ width: 'min(76vw, 44svh, 380px)', aspectRatio: '1', borderColor: done ? GREEN : '#fff', boxShadow: '0 0 0 200vmax rgba(38,44,46,.8)' }}>
            {(camera === 'off' || camera === 'broken') && (
              <p className="absolute inset-0 grid place-items-center p-6 text-center text-[16px] font-semibold">
                {camera === 'off' ? 'Kamera nicht erlaubt. Erlaube sie in den Browser-Einstellungen oder tippe den Code ein.' : 'Der Scanner lädt nicht. Lade die Seite neu oder tippe den Code ein.'}
              </p>
            )}
            {(camera === 'start' || busy) && <Loader2 className="absolute inset-0 m-auto h-10 w-10 animate-spin" />}
          </div>
        </div>

        <div className="relative z-10 flex w-full max-w-md gap-3 px-5">
          <button type="button" onClick={openTyping} className="flex h-14 flex-1 items-center justify-center gap-2.5 rounded-2xl bg-white text-[17px] font-bold text-black cursor-pointer active:scale-[.98]">
            <Keyboard className="h-5 w-5" /> Code eintippen
          </button>
          {torch !== null && (
            <button type="button" aria-label="Licht" aria-pressed={torch} onClick={toggleTorch}
              className={`grid h-14 w-14 place-items-center rounded-2xl cursor-pointer ${torch ? 'bg-hl-gold text-black' : 'bg-white/20 text-white'}`}>
              <Flashlight className="h-6 w-6" />
            </button>
          )}
        </div>
      </div>

      {/* Zuletzt eingelassen */}
      <AnimatePresence>
        {done && !sheet && (
          <motion.div key={done.ticket.code + done.ticket.arrived} role="status" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-x-5 z-20 mx-auto flex max-w-md items-center gap-3 rounded-2xl p-4 text-[#06201d]"
            style={{ background: GREEN, bottom: 'calc(env(safe-area-inset-bottom) + 6rem)' }}>
            <Check className="h-8 w-8 shrink-0" strokeWidth={3} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[18px] font-bold leading-tight">{done.ticket.name}</div>
              <div className="text-[15px] font-semibold">{done.added} {done.added === 1 ? 'Person' : 'Personen'} drin</div>
            </div>
            <button type="button" disabled={busy} onClick={() => save(done.ticket, done.before, true)} className="shrink-0 px-2 py-3 text-[15px] font-bold underline cursor-pointer">Rückgängig</button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {sheet && (
          <motion.div key="sheet" role="dialog" aria-modal="true" initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-x-0 bottom-0 z-30 max-h-full overflow-y-auto rounded-t-[28px] bg-[#0E1A1B]"
            style={{ borderTop: `6px solid ${sheet.kind === 'type' ? '#fff' : sheet.kind === 'bad' || sheet.ticket.arrived >= sheet.ticket.quantity ? RED : GREEN}`, paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.25rem)' }}>
            <div className="relative mx-auto max-w-md px-5 pt-6">
              <button type="button" aria-label="Schließen" onClick={close} className="absolute right-3 top-3 grid h-11 w-11 place-items-center text-hl-mute cursor-pointer"><X className="h-6 w-6" /></button>

              {sheet.kind === 'type' && (
                <form onSubmit={(e) => { e.preventDefault(); if (typedCode) void lookup(typedCode); }}>
                  <label className="block pr-10 text-[17px] font-bold" htmlFor="scan-code">Ticket-Code</label>
                  <div className="mt-3 flex items-center gap-2 rounded-2xl bg-white px-4 text-black">
                    <span className="font-mono text-[28px] font-bold text-black/60">HL-</span>
                    <input id="scan-code" autoFocus value={typed} autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="go" placeholder="ABC234"
                      onChange={(e) => {
                        const v = e.target.value.toUpperCase().replace(/\s+/g, '').replace(/^HL(-|(?=.{6}))/, '').replace(/[^A-Z0-9]/g, '').slice(0, 6);
                        setTyped(v);
                        const c = parseCode(v);
                        if (c) void lookup(c); // 6 Zeichen = fertig, kein Extra-Tipp nötig
                      }}
                      style={{ fontSize: 28, outline: 'none', boxShadow: 'none' }}
                      className="h-16 w-full min-w-0 bg-transparent font-mono font-bold tracking-[.12em] placeholder:text-black/25 focus:outline-none" />
                  </div>
                  <p className="mt-3 min-h-6 text-[15px] text-hl-soft">{typed.length === 6 && !typedCode ? 'Die Zeichen 0, 1, I und O gibt es in unseren Codes nicht.' : ''}</p>
                  <button type="submit" disabled={!typedCode || busy} className="mt-1 h-14 w-full rounded-2xl text-[17px] font-bold text-[#06201d] cursor-pointer disabled:opacity-40" style={{ background: GREEN }}>Prüfen</button>
                </form>
              )}

              {sheet.kind === 'bad' && (
                <div>
                  <h2 className="pr-10 font-display font-black uppercase leading-[.95] text-[38px]" style={{ color: '#FF7C80' }}>{sheet.title}</h2>
                  <p className="mt-2 text-[17px] text-hl-text">{sheet.text}</p>
                  <div className="mt-6 flex gap-3">
                    <button type="button" onClick={openTyping} className="h-14 flex-1 rounded-2xl bg-white/10 text-[16px] font-bold cursor-pointer">Code eintippen</button>
                    <button type="button" disabled={busy} onClick={() => (sheet.retry ? void lookup(sheet.retry) : close())} className="h-14 flex-1 rounded-2xl bg-white text-[16px] font-bold text-black cursor-pointer">{sheet.retry ? 'Nochmal' : 'Weiter'}</button>
                  </div>
                </div>
              )}

              {sheet.kind === 'ticket' && <TicketSheet ticket={sheet.ticket} changed={sheet.changed} count={count} setCount={setCount} busy={busy} onClose={close} onSave={(n) => save(sheet.ticket, sheet.ticket.arrived + n)} />}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function TicketSheet({ ticket, changed, count, setCount, busy, onClose, onSave }: {
  ticket: ScanTicket; changed?: boolean; count: number; setCount: (n: number) => void; busy: boolean; onClose: () => void; onSave: (n: number) => void;
}) {
  const left = ticket.quantity - ticket.arrived;
  const used = left <= 0;
  const step = 'grid h-16 w-16 place-items-center rounded-2xl bg-white/10 cursor-pointer disabled:opacity-30';
  return (
    <div>
      {used && <div className="pr-10 font-display font-black uppercase leading-none text-[30px]" style={{ color: '#FF7C80' }}>Schon eingelöst</div>}
      <h2 className={`pr-10 font-display font-black uppercase leading-[.95] tracking-tight text-[40px] break-words ${used ? 'mt-3' : ''}`}>{ticket.name}{used ? '' : '?'}</h2>
      <div className="mt-2 text-[17px] text-hl-text">
        Ticket für {ticket.quantity} {ticket.quantity === 1 ? 'Person' : 'Personen'}
        {ticket.blockLabel && <> · {ticket.blockLabel}</>}
        <span className="ml-2 font-mono text-[15px] text-hl-mute">{ticket.code}</span>
      </div>
      {ticket.arrived > 0 && (
        <p className="mt-2 text-[17px] font-bold text-hl-gold">{ticket.arrived} von {ticket.quantity} schon drin{ticket.lastAt ? `, zuletzt ${new Date(ticket.lastAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : ''}</p>
      )}
      {changed && <p className="mt-2 text-[15px] text-hl-soft">Wurde gerade an einem anderen Scanner geändert.</p>}

      {used ? (
        <button type="button" onClick={onClose} className="mt-6 h-16 w-full rounded-2xl bg-white text-[18px] font-bold text-black cursor-pointer">Weiter</button>
      ) : (
        <>
          {left > 1 && (
            <div className="mt-6 flex items-center justify-between">
              <button type="button" aria-label="Eine Person weniger" className={step} disabled={count <= 1} onClick={() => setCount(count - 1)}><Minus className="h-7 w-7" /></button>
              <div className="text-center">
                <div className="font-display font-black leading-none tabular-nums text-[64px]">{count}</div>
                <div className="text-[15px] font-semibold text-hl-soft">{count === 1 ? 'Person ist da' : 'Personen sind da'}</div>
              </div>
              <button type="button" aria-label="Eine Person mehr" className={step} disabled={count >= left} onClick={() => setCount(count + 1)}><Plus className="h-7 w-7" /></button>
            </div>
          )}
          <button type="button" disabled={busy} onClick={() => onSave(Math.min(count, left))}
            className="mt-6 flex h-16 w-full items-center justify-center gap-2 rounded-2xl text-[19px] font-bold text-[#06201d] cursor-pointer active:scale-[.99] disabled:opacity-60" style={{ background: GREEN }}>
            {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <><Check className="h-6 w-6" strokeWidth={3} /> {count === 1 ? (left > 1 ? 'Nur 1 reinlassen' : 'Reinlassen') : count === left ? `Alle ${count} reinlassen` : `${count} reinlassen`}</>}
          </button>
          <button type="button" onClick={onClose} className="mt-2 h-12 w-full text-[16px] font-semibold text-hl-soft cursor-pointer">Abbrechen</button>
        </>
      )}
    </div>
  );
}
