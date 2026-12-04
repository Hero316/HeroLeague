import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic, Pause, Play, Square, X, Loader2, Check, Keyboard, Settings2, Trash2, AlertTriangle, Sparkles } from 'lucide-react';
import type { ActionKey } from '../types';
import { ACTION_META } from '../lib/scoring';
import { uploadFile } from '../lib/api';
import { useBackClose } from '../lib/backStack';
import {
  blobToWav16kMono,
  parseVoice,
  fetchTrackingRules,
  saveTrackingRules,
  type VoiceEvent,
  type VoiceRosterPlayer,
} from '../lib/voice';

// ===========================================================================
// Voice-Tracking-Panel: Spiel einreden → Gemini wertet aus → Ereignisse prüfen
// und mit einem Klick ins Raster übernehmen. Alternativ Transkript einfügen.
// ===========================================================================

export interface VoicePlayer {
  side: 'home' | 'away';
  teamId: string;
  teamName: string;
  name: string;
  role: 'field' | 'keeper';
  number?: number;
}

interface ApplyItem {
  teamId: string;
  player: string;
  action: ActionKey;
  delta: number;
}

interface Props {
  matchId: string;
  homeName: string;
  awayName: string;
  homeTeamId: string;
  awayTeamId: string;
  players: VoicePlayer[];
  onApply: (items: ApplyItem[]) => void;
  onClose: () => void;
  // Fehlt ein erkannter Spieler im Kader: hier neu anlegen (kommt auch in den Kader).
  onCreatePlayer?: (teamId: string, name: string) => void;
}

const ACTION_BY_KEY: Record<string, { label: string; icon: string }> = Object.fromEntries(
  ACTION_META.map((a) => [a.key, { label: a.label, icon: a.icon }])
);

const normName = (s: string) => (s || '').toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();

// Eine geprüfte Zeile in der Review-Liste (Ereignis + aktuelle Zuordnung).
interface ReviewRow {
  id: number;
  ev: VoiceEvent;
  sel: string; // "teamId::playerName" oder '' (nicht zugeordnet)
  include: boolean;
  delta: number;
}

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function VoiceTrackingPanel({ matchId, homeName, awayName, homeTeamId, awayTeamId, players, onApply, onClose, onCreatePlayer }: Props) {
  useBackClose(true, onClose);

  // Erkanntes Ergebnis pro Spiel zwischenspeichern, damit versehentliches
  // Schließen (oder ein Neuladen) die Liste NICHT vernichtet.
  const storeKey = `hl-voice-review-${matchId}`;
  const audioKey = `hl-voice-audio-${matchId}`;
  const restoredRef = useRef(false);
  // Die zuletzt hochgeladene Aufnahme – damit man nach einem Fehler ERNEUT
  // auswerten kann, ohne alles noch mal einzusprechen.
  const [retryAudio, setRetryAudio] = useState<{ url: string; mimeType: string } | null>(null);

  const [tab, setTab] = useState<'record' | 'text'>('record');
  const [phase, setPhase] = useState<'input' | 'processing' | 'review'>('input');
  const [error, setError] = useState<string>('');
  const [progress, setProgress] = useState<string>('');

  // --- Regeln (saisonweit) --------------------------------------------------
  const [rules, setRules] = useState('');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesSaved, setRulesSaved] = useState(false);
  const rulesLoaded = useRef(false);
  useEffect(() => {
    fetchTrackingRules()
      .then((r) => {
        setRules(r.text || '');
        rulesLoaded.current = true;
      })
      .catch(() => {});
  }, []);
  const doSaveRules = useCallback(async () => {
    try {
      await saveTrackingRules(rules);
      setRulesSaved(true);
      setTimeout(() => setRulesSaved(false), 1500);
    } catch {
      /* still */
    }
  }, [rules]);

  // --- Aufnahme -------------------------------------------------------------
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTick = () => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  };
  const startTick = () => {
    stopTick();
    tickRef.current = setInterval(() => setElapsed((e) => e + 1), 1000);
  };

  const cleanupStream = useCallback(() => {
    stopTick();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => () => cleanupStream(), [cleanupStream]);

  const pickMime = (): string => {
    const cands = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', ''];
    for (const c of cands) {
      if (!c || (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c))) return c;
    }
    return '';
  };

  const [textValue, setTextValue] = useState('');

  const startRecording = useCallback(async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      const mime = pickMime();
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 }) : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      recRef.current = rec;
      rec.start(1000); // alle 1s ein Chunk – robust gegen Abbrüche
      setElapsed(0);
      setRecState('recording');
      startTick();
    } catch {
      setError('Kein Mikrofon-Zugriff. Bitte im Browser erlauben.');
    }
  }, []);

  const pauseRecording = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.state === 'recording') {
      rec.pause();
      stopTick();
      setRecState('paused');
    }
  }, []);

  const resumeRecording = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.state === 'paused') {
      rec.resume();
      startTick();
      setRecState('recording');
    }
  }, []);

  // Kontext für Gemini aus dem Kader bauen.
  const voicePlayers = useMemo<VoiceRosterPlayer[]>(
    () =>
      players.map((p) => ({
        team: p.side,
        teamName: p.teamName,
        name: p.name,
        role: p.role,
        ...(typeof p.number === 'number' ? { number: p.number } : {}),
      })),
    [players]
  );

  const runEvaluate = useCallback(
    async (opts: { audioUrl?: string; mimeType?: string; transcript?: string }) => {
      setPhase('processing');
      setError('');
      try {
        const result = await parseVoice({
          ...opts,
          context: { homeTeam: homeName, awayTeam: awayName, players: voicePlayers, rules },
        });
        const rows: ReviewRow[] = result.events.map((ev, i) => {
          const sel = resolveSelection(ev, players);
          return { id: i, ev, sel, include: sel !== '', delta: ev.delta || 1 };
        });
        setReview(rows);
        setTranscript(result.transcript || '');
        setPhase('review');
        // Erfolgreich ausgewertet → Roh-Audio wird nicht mehr für einen Retry gebraucht.
        setRetryAudio(null);
        try {
          sessionStorage.removeItem(audioKey);
        } catch {
          /* egal */
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Auswertung fehlgeschlagen.');
        setPhase('input');
      }
    },
    [homeName, awayName, voicePlayers, rules, players, audioKey]
  );

  const stopAndEvaluate = useCallback(async () => {
    const rec = recRef.current;
    if (!rec) return;
    const done = new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' }));
    });
    try {
      rec.stop();
    } catch {
      /* egal */
    }
    setRecState('idle');
    cleanupStream();
    setPhase('processing');
    setProgress('Audio wird aufbereitet …');
    try {
      const raw = await done;
      if (raw.size === 0) {
        setError('Keine Aufnahme erkannt.');
        setPhase('input');
        return;
      }
      setProgress('Audio wird umgewandelt …');
      const wav = await blobToWav16kMono(raw);
      const file = new File([wav], 'tracking.wav', { type: 'audio/wav' });
      setProgress('Audio wird hochgeladen …');
      const up = await uploadFile(file);
      // Aufnahme merken, damit man sie nach einem Fehler ERNEUT auswerten kann,
      // ohne alles noch mal einzusprechen (überlebt auch versehentliches Schließen).
      const audio = { url: up.url, mimeType: 'audio/wav' };
      setRetryAudio(audio);
      try {
        sessionStorage.setItem(audioKey, JSON.stringify(audio));
      } catch {
        /* egal */
      }
      setProgress('Gemini wertet aus … (kann bei langen Aufnahmen etwas dauern)');
      await runEvaluate({ audioUrl: audio.url, mimeType: audio.mimeType });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verarbeitung fehlgeschlagen.');
      setPhase('input');
    } finally {
      setProgress('');
    }
  }, [cleanupStream, runEvaluate, audioKey]);

  const evaluateText = useCallback(() => {
    const t = textValue.trim();
    if (t.length < 4) {
      setError('Bitte zuerst ein Transkript einfügen.');
      return;
    }
    runEvaluate({ transcript: t });
  }, [textValue, runEvaluate]);

  // --- Review ---------------------------------------------------------------
  const [review, setReview] = useState<ReviewRow[]>([]);
  const [transcript, setTranscript] = useState('');
  const [showTranscript, setShowTranscript] = useState(false);

  // Beim Öffnen: zuletzt erkanntes (noch nicht übernommenes) Ergebnis wiederherstellen.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storeKey);
      if (raw) {
        const saved = JSON.parse(raw) as { review?: ReviewRow[]; transcript?: string };
        if (saved?.review?.length) {
          setReview(saved.review);
          setTranscript(saved.transcript || '');
          setPhase('review');
        }
      }
      const rawAudio = sessionStorage.getItem(audioKey);
      if (rawAudio) {
        const a = JSON.parse(rawAudio) as { url?: string; mimeType?: string };
        if (a?.url) setRetryAudio({ url: a.url, mimeType: a.mimeType || 'audio/wav' });
      }
    } catch {
      /* egal */
    }
    restoredRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeKey]);

  // Solange ein Ergebnis in der Kontroll-Liste steht, laufend sichern (überlebt
  // versehentliches Schließen). Nur schreiben, nie beim ersten Lauf löschen.
  useEffect(() => {
    if (!restoredRef.current) return;
    try {
      if (phase === 'review' && review.length) {
        sessionStorage.setItem(storeKey, JSON.stringify({ review, transcript }));
      }
    } catch {
      /* egal */
    }
  }, [review, transcript, phase, storeKey]);

  const clearSaved = useCallback(() => {
    try {
      sessionStorage.removeItem(storeKey);
      sessionStorage.removeItem(audioKey);
    } catch {
      /* egal */
    }
    setRetryAudio(null);
  }, [storeKey, audioKey]);

  const selectOptions = useMemo(() => {
    const home = players.filter((p) => p.side === 'home');
    const away = players.filter((p) => p.side === 'away');
    return { home, away };
  }, [players]);

  const includedCount = review.filter((r) => r.include && r.sel).length;

  // Tore & Vorlagen getrennt oben: jedes Tor mit seiner Vorlage (die Vorlage
  // steht in der Reihenfolge direkt vor dem Tor). Elfmeter kommt als
  // penalty_goal + goal – wird hier nur einmal gezeigt. Dazu: Vorlagen ohne Tor.
  const goalSummary = useMemo(() => {
    const GOALS = new Set(['goal', 'goal_header', 'penalty_goal', 'own_goal']);
    const items: { goal: ReviewRow; assist: ReviewRow | null; penalty: boolean }[] = [];
    const used = new Set<number>();
    let pending: ReviewRow | null = null;
    review.forEach((r, i) => {
      const a = r.ev.action;
      if (a === 'assist') {
        pending = r;
        return;
      }
      if (!GOALS.has(a)) return;
      // Elfmeter: penalty_goal und goal gehören zusammen – nur das goal zeigen.
      const nb = [review[i - 1], review[i + 1]].find(
        (x) => x && (x.ev.action === 'penalty_goal' || x.ev.action === 'goal') && x.ev.action !== a && x.ev.player === r.ev.player && (a === 'goal' || a === 'penalty_goal')
      );
      if (a === 'penalty_goal' && nb) return;
      const penalty = a === 'penalty_goal' || !!nb;
      let assist: ReviewRow | null = a === 'own_goal' || penalty ? null : pending;
      // Falls die Vorlage erst NACH dem Tor gelistet wurde.
      const next = review[i + 1];
      if (!assist && !penalty && a !== 'own_goal' && next?.ev.action === 'assist' && !GOALS.has(review[i + 2]?.ev.action ?? '')) assist = next;
      if (assist) used.add(assist.id);
      pending = null;
      items.push({ goal: r, assist, penalty });
    });
    const orphanAssists = review.filter((r) => r.ev.action === 'assist' && !used.has(r.id));
    // Spielstand aus den übernommenen Toren (Eigentor zählt für den Gegner).
    let home = 0;
    let away = 0;
    for (const it of items) {
      const r = it.goal;
      if (!r.include || !r.sel) continue;
      const isHome = r.sel.split('::')[0] === homeTeamId;
      const forHome = r.ev.action === 'own_goal' ? !isHome : isHome;
      if (forHome) home += 1;
      else away += 1;
    }
    return { items, orphanAssists, home, away };
  }, [review, homeTeamId]);

  const applyAll = useCallback(() => {
    const items: ApplyItem[] = [];
    for (const r of review) {
      if (!r.include || !r.sel) continue;
      const [teamId, ...rest] = r.sel.split('::');
      const player = rest.join('::');
      items.push({ teamId, player, action: r.ev.action, delta: r.delta });
    }
    clearSaved();
    onApply(items);
    onClose();
  }, [review, onApply, onClose, clearSaved]);

  const patchRow = (id: number, patch: Partial<ReviewRow>) =>
    setReview((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  // Spieler-Auswahl einer Zeile (in der Liste und im Block „Tore & Vorlagen“).
  const playerSelect = (r: ReviewRow) => (
    <select
      value={r.sel}
      onChange={(e) => {
        const v = e.target.value;
        // Spieler fehlt im Kader → neu anlegen (kommt auch in den Kader).
        if (v === '__new_home__' || v === '__new_away__') {
          const teamId = v === '__new_home__' ? homeTeamId : awayTeamId;
          const suggested = (r.ev.player || '').trim();
          const name = (window.prompt('Name des neuen Spielers:', suggested) || '').trim();
          if (!name || !teamId) return;
          onCreatePlayer?.(teamId, name);
          patchRow(r.id, { sel: `${teamId}::${name}`, include: true });
          return;
        }
        patchRow(r.id, { sel: v, include: v !== '' });
      }}
      className={`hl-input rounded-lg px-2 py-1.5 text-[12px] font-semibold flex-1 min-w-[140px] ${
        !r.sel ? 'border-hl-gold/50' : ''
      }`}
    >
      <option value="">— Spieler wählen —</option>
      <optgroup label={homeName}>
        {selectOptions.home.map((p) => (
          <option key={`${p.teamId}::${p.name}`} value={`${p.teamId}::${p.name}`}>
            {typeof p.number === 'number' ? `#${p.number} ` : ''}
            {p.name}
            {p.role === 'keeper' ? ' (TW)' : ''}
          </option>
        ))}
        {onCreatePlayer && <option value="__new_home__">＋ Neuer Spieler …</option>}
      </optgroup>
      <optgroup label={awayName}>
        {selectOptions.away.map((p) => (
          <option key={`${p.teamId}::${p.name}`} value={`${p.teamId}::${p.name}`}>
            {typeof p.number === 'number' ? `#${p.number} ` : ''}
            {p.name}
            {p.role === 'keeper' ? ' (TW)' : ''}
          </option>
        ))}
        {onCreatePlayer && <option value="__new_away__">＋ Neuer Spieler …</option>}
      </optgroup>
    </select>
  );

  // BEWUSST kein Overlay mehr: Das Panel sitzt IN der Seite und schiebt die
  // Mannschaften nach unten, statt sie zu verdecken. So bleiben Fotos, Nummern
  // und Aktions-Tasten sichtbar, man kann während der Aufnahme weiterscrollen
  // und die Aufnahme läuft ununterbrochen weiter (die Komponente bleibt montiert).
  // Dadurch entfällt auch das frühere Portal – ohne position:fixed kann es nicht
  // mehr in einem transformierten Vorfahren (.hl-fade) hängenbleiben.
  return (
    <div className="hl-voice-dock mb-4">
      <div className="relative w-full max-h-[68vh] flex flex-col bg-hl-card border border-white/12 rounded-2xl overflow-hidden shadow-2xl">
        {/* Kopf */}
        <div className="flex items-center gap-3 px-4 sm:px-5 py-3.5 border-b border-white/10 shrink-0">
          <div className="w-8 h-8 rounded-xl grid place-items-center shrink-0" style={{ background: 'rgba(230,35,142,.16)', border: '1px solid rgba(230,35,142,.35)' }}>
            <Mic className="w-4 h-4" style={{ color: '#E6238E' }} />
          </div>
          <div className="min-w-0">
            <div className="font-display font-black uppercase tracking-tight text-[15px] leading-none">Audio-Tracking</div>
            <div className="text-[10px] uppercase tracking-[2px] text-hl-dim mt-0.5 truncate">
              {homeName} <span className="text-hl-faint">vs</span> {awayName}
            </div>
          </div>
          <button
            onClick={onClose}
            className="ml-auto w-8 h-8 grid place-items-center rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4">
          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-hl-red/40 bg-hl-red/10 px-3 py-2.5 text-[13px] text-hl-red">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span className="min-w-0">{error}</span>
            </div>
          )}

          {phase === 'input' && (
            <>
              {retryAudio && (
                <button
                  onClick={() => runEvaluate({ audioUrl: retryAudio.url, mimeType: retryAudio.mimeType })}
                  className="w-full mb-4 py-3 rounded-xl font-bold text-white flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition"
                  style={{ background: 'linear-gradient(135deg,#2F5BFF,#16277A)' }}
                >
                  <Sparkles className="w-4 h-4" /> Letzte Aufnahme erneut auswerten
                </button>
              )}
              {/* Umschalter Aufnehmen / Text */}
              <div className="flex gap-1 p-1 rounded-xl bg-white/5 border border-white/10 mb-4">
                <TabBtn active={tab === 'record'} onClick={() => setTab('record')} icon={<Mic className="w-3.5 h-3.5" />} label="Einreden" />
                <TabBtn active={tab === 'text'} onClick={() => setTab('text')} icon={<Keyboard className="w-3.5 h-3.5" />} label="Text einfügen" />
              </div>

              {tab === 'record' ? (
                <div className="text-center py-4">
                  <div className="font-display font-black tabular-nums text-5xl mb-1" style={{ color: recState === 'recording' ? '#E6238E' : undefined }}>
                    {fmtTime(elapsed)}
                  </div>
                  <div className="text-[11px] uppercase tracking-wider text-hl-dim mb-6 h-4">
                    {recState === 'recording' ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-hl-red animate-pulse" /> Aufnahme läuft
                      </span>
                    ) : recState === 'paused' ? (
                      'Pausiert'
                    ) : (
                      'Bereit'
                    )}
                  </div>

                  <div className="flex items-center justify-center gap-3 flex-wrap">
                    {recState === 'idle' ? (
                      <button
                        onClick={startRecording}
                        className="px-6 py-3 rounded-2xl font-bold text-white flex items-center gap-2 cursor-pointer active:scale-95 transition"
                        style={{ background: 'linear-gradient(135deg,#E6238E,#b81570)' }}
                      >
                        <Mic className="w-5 h-5" /> Aufnahme starten
                      </button>
                    ) : (
                      <>
                        {recState === 'recording' ? (
                          <button
                            onClick={pauseRecording}
                            className="px-5 py-3 rounded-2xl font-bold flex items-center gap-2 border border-white/15 bg-white/5 hover:bg-white/10 cursor-pointer active:scale-95 transition"
                          >
                            <Pause className="w-5 h-5" /> Pause
                          </button>
                        ) : (
                          <button
                            onClick={resumeRecording}
                            className="px-5 py-3 rounded-2xl font-bold flex items-center gap-2 border border-white/15 bg-white/5 hover:bg-white/10 cursor-pointer active:scale-95 transition"
                          >
                            <Play className="w-5 h-5" /> Weiter
                          </button>
                        )}
                        <button
                          onClick={stopAndEvaluate}
                          className="px-6 py-3 rounded-2xl font-bold text-white flex items-center gap-2 cursor-pointer active:scale-95 transition"
                          style={{ background: 'linear-gradient(135deg,#22c55e,#16a34a)' }}
                        >
                          <Square className="w-5 h-5" /> Beenden & Auswerten
                        </button>
                      </>
                    )}
                  </div>
                  <p className="text-[11px] text-hl-dim mt-6 max-w-md mx-auto leading-relaxed">
                    Erzähle das Spiel ganz normal: „Nummer 5, Süß, passt zu Mike … verliert den Ball …". Namen und Umgangssprache versteht die KI.
                    Du kannst jederzeit pausieren und weitermachen.
                  </p>
                </div>
              ) : (
                <div>
                  <textarea
                    value={textValue}
                    onChange={(e) => setTextValue(e.target.value)}
                    rows={8}
                    placeholder="Transkript oder Notizen hier einfügen …"
                    className="w-full hl-input rounded-xl px-3 py-2.5 text-sm resize-y"
                  />
                  <button
                    onClick={evaluateText}
                    className="mt-3 w-full py-3 rounded-xl font-bold text-white flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition"
                    style={{ background: 'linear-gradient(135deg,#E6238E,#b81570)' }}
                  >
                    <Sparkles className="w-4 h-4" /> Auswerten
                  </button>
                </div>
              )}

              {/* Regeln */}
              <div className="mt-6 border-t border-white/10 pt-4">
                <button
                  onClick={() => setRulesOpen((o) => !o)}
                  className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-hl-mute hover:text-hl-text cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5" /> Regeln für die KI {rulesOpen ? '▲' : '▼'}
                </button>
                {rulesOpen && (
                  <div className="mt-3">
                    <p className="text-[11px] text-hl-dim mb-2 leading-relaxed">
                      Dauerhafte Hinweise, die bei jeder Auswertung gelten (z.B. „Sei bei Dribblings nicht so streng" oder „Standardsituationen zählen
                      nicht als Schlüsselpass"). Wird gespeichert und für die ganze Saison verwendet.
                    </p>
                    <textarea
                      value={rules}
                      onChange={(e) => setRules(e.target.value)}
                      rows={4}
                      placeholder="z.B. Zähle einen Steilpass immer als Schlüsselpass …"
                      className="w-full hl-input rounded-xl px-3 py-2.5 text-sm resize-y"
                    />
                    <button
                      onClick={doSaveRules}
                      className="mt-2 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider border border-white/10 bg-white/5 hover:bg-white/10 cursor-pointer flex items-center gap-1.5"
                    >
                      {rulesSaved ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-hl-green" /> gespeichert
                        </>
                      ) : (
                        'Regeln speichern'
                      )}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {phase === 'processing' && (
            <div className="py-16 text-center">
              <Loader2 className="w-9 h-9 mx-auto animate-spin text-hl-mute" />
              <div className="mt-4 text-sm text-hl-mute">{progress || 'Gemini wertet aus …'}</div>
            </div>
          )}

          {phase === 'review' && (
            <div>
              {goalSummary.items.length + goalSummary.orphanAssists.length > 0 && (
                <div className="mb-4 rounded-xl border border-hl-gold/35 bg-hl-gold/[.05] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                    <div className="font-display font-black uppercase tracking-tight text-[15px]">Tore &amp; Vorlagen</div>
                    <div className="font-display font-black tabular-nums text-[15px] min-w-0 truncate">
                      {homeName} {goalSummary.home} : {goalSummary.away} {awayName}
                    </div>
                  </div>
                  <div className="space-y-2">
                    {goalSummary.items.map((it, n) => {
                      const g = it.goal;
                      const label = g.ev.action === 'own_goal' ? 'Eigentor' : it.penalty ? 'Elfmetertor' : g.ev.action === 'goal_header' ? 'Kopfballtor' : 'Tor';
                      return (
                        <div key={g.id} className={`rounded-lg border border-white/10 bg-black/20 px-2.5 py-2 ${g.include ? '' : 'opacity-50'}`}>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-[12px] shrink-0">
                              ⚽ {n + 1}. {label}
                            </span>
                            <span className="text-[11px] text-hl-mute shrink-0">gehört: „{g.ev.heard || g.ev.player || '—'}“</span>
                            {playerSelect(g)}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-3">
                            {it.assist ? (
                              <>
                                <span className="text-[11px] font-bold shrink-0">🅰️ Vorlage</span>
                                <span className="text-[11px] text-hl-mute shrink-0">gehört: „{it.assist.ev.heard || it.assist.ev.player || '—'}“</span>
                                {playerSelect(it.assist)}
                              </>
                            ) : (
                              <span className="text-[11px] text-hl-faint">keine Vorlage</span>
                            )}
                          </div>
                          {g.ev.quote && <div className="mt-1 pl-3 text-[11px] text-hl-faint italic truncate">„{g.ev.quote}“</div>}
                        </div>
                      );
                    })}
                    {goalSummary.orphanAssists.map((r) => (
                      <div key={r.id} className="rounded-lg border border-hl-gold/40 bg-black/20 px-2.5 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[12px] text-hl-gold shrink-0">🅰️ Vorlage ohne Tor</span>
                          <span className="text-[11px] text-hl-mute shrink-0">gehört: „{r.ev.heard || r.ev.player || '—'}“</span>
                          {playerSelect(r)}
                        </div>
                        {r.ev.quote && <div className="mt-1 pl-3 text-[11px] text-hl-faint italic truncate">„{r.ev.quote}“</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="font-display font-black uppercase tracking-tight text-lg">
                  Alle Aktionen · {review.length}
                </h3>
                {transcript && (
                  <button
                    onClick={() => setShowTranscript((s) => !s)}
                    className="text-[11px] font-bold uppercase tracking-wider text-hl-mute hover:text-hl-text cursor-pointer"
                  >
                    {showTranscript ? 'Transkript ausblenden' : 'Transkript anzeigen'}
                  </button>
                )}
              </div>

              {showTranscript && transcript && (
                <div className="mb-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-[12px] text-hl-mute leading-relaxed max-h-40 overflow-y-auto whitespace-pre-wrap">
                  {transcript}
                </div>
              )}

              {review.length === 0 ? (
                <div className="hl-card p-6 text-center text-hl-mute text-sm">
                  Keine Ereignisse erkannt. Versuche es noch einmal oder prüfe das Transkript.
                </div>
              ) : (
                <div className="space-y-2">
                  {review.map((r) => {
                    const meta = ACTION_BY_KEY[r.ev.action];
                    const unmatched = !r.sel;
                    return (
                      <div
                        key={r.id}
                        className={`rounded-xl border px-3 py-2.5 ${
                          r.include && r.sel ? 'border-white/12 bg-white/[.04]' : 'border-white/8 bg-white/[.015] opacity-70'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={r.include}
                            onChange={(e) => patchRow(r.id, { include: e.target.checked })}
                            className="w-4 h-4 shrink-0 accent-hl-green cursor-pointer"
                          />
                          <span className="text-lg shrink-0 w-6 text-center">{meta?.icon ?? '•'}</span>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm truncate text-hl-text">{meta?.label ?? r.ev.action}</div>
                            {r.ev.quote && <div className="text-[11px] text-hl-mute truncate italic">„{r.ev.quote}"</div>}
                          </div>
                          {/* Delta */}
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => patchRow(r.id, { delta: Math.max(1, r.delta - 1) })}
                              className="w-6 h-6 grid place-items-center rounded border border-white/10 bg-white/5 hover:bg-white/10 cursor-pointer text-sm"
                            >
                              −
                            </button>
                            <span className="w-6 text-center font-black tabular-nums text-sm">{r.delta}</span>
                            <button
                              onClick={() => patchRow(r.id, { delta: Math.min(20, r.delta + 1) })}
                              className="w-6 h-6 grid place-items-center rounded border border-white/10 bg-white/5 hover:bg-white/10 cursor-pointer text-sm"
                            >
                              +
                            </button>
                          </div>
                        </div>
                        {/* Zuordnung */}
                        <div className="mt-2 flex flex-wrap items-center gap-2 pl-[26px]">
                          {/* Aktion nachträglich korrigieren – die KI hört z.B. „Pass auf X"
                              und macht daraus einen Assist, obwohl es nur ein Pass war. */}
                          <select
                            value={r.ev.action}
                            onChange={(e) => patchRow(r.id, { ev: { ...r.ev, action: e.target.value as ActionKey } })}
                            title="Aktion ändern"
                            className="hl-input rounded-lg px-2 py-1.5 text-[12px] font-semibold shrink-0 max-w-[48%] sm:max-w-none"
                          >
                            {ACTION_META.map((a) => (
                              <option key={a.key} value={a.key}>
                                {a.icon} {a.label}
                              </option>
                            ))}
                          </select>
                          {playerSelect(r)}
                          {unmatched && <span className="text-[10px] text-hl-gold shrink-0">nicht erkannt</span>}
                          <button
                            onClick={() => setReview((prev) => prev.filter((x) => x.id !== r.id))}
                            title="Ereignis entfernen"
                            className="w-7 h-7 grid place-items-center rounded-lg border border-white/10 bg-white/5 hover:bg-hl-red/15 hover:border-hl-red/40 hover:text-hl-red cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Fuß (nur Review) */}
        {phase === 'review' && (
          <div className="border-t border-white/10 px-4 sm:px-5 py-3 flex items-center gap-3 shrink-0">
            <button
              onClick={() => {
                clearSaved();
                setPhase('input');
                setReview([]);
                setTranscript('');
              }}
              className="px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider border border-white/10 bg-white/5 hover:bg-white/10 cursor-pointer"
            >
              Nochmal
            </button>
            <button
              onClick={applyAll}
              disabled={includedCount === 0}
              className="flex-1 py-2.5 rounded-xl font-bold text-white flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ background: 'linear-gradient(135deg,#22c55e,#16a34a)' }}
            >
              <Check className="w-4 h-4" /> {includedCount} übernehmen
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function TabBtn({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`flex-1 py-2 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
        active ? 'bg-white/10 text-hl-text' : 'text-hl-mute hover:text-hl-text'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

// Ein KI-Ereignis auf einen Kaderspieler abbilden → "teamId::name" oder ''.
function resolveSelection(ev: VoiceEvent, players: VoicePlayer[]): string {
  const t = normName(ev.team);
  let side: 'home' | 'away' | null = null;
  if (t === 'home' || t === 'heim') side = 'home';
  else if (t === 'away' || t === 'auswärts' || t === 'auswaerts' || t === 'gast') side = 'away';
  else {
    const home = players.find((p) => p.side === 'home');
    const away = players.find((p) => p.side === 'away');
    if (home && normName(home.teamName) === t) side = 'home';
    else if (away && normName(away.teamName) === t) side = 'away';
  }
  const pool = side ? players.filter((p) => p.side === side) : players;
  const target = normName(ev.player);
  // Reine Nummer? (z.B. "5" oder "nummer 5") → über Trikotnummer zuordnen.
  const numMatch = target.match(/^(?:nummer\s*|nr\.?\s*|#)?(\d{1,2})$/);
  const byNumber = (arr: VoicePlayer[]) => (numMatch ? arr.find((p) => p.number === Number(numMatch[1])) : undefined);
  // exakter Name, sonst Nummer, sonst Teilstring (Vor-/Nachname), sonst über beide Teams.
  let hit =
    pool.find((p) => normName(p.name) === target) ||
    byNumber(pool) ||
    pool.find((p) => normName(p.name).includes(target) || target.includes(normName(p.name)));
  if (!hit && side) {
    hit =
      players.find((p) => normName(p.name) === target) ||
      byNumber(players) ||
      players.find((p) => normName(p.name).includes(target) || target.includes(normName(p.name)));
  }
  return hit ? `${hit.teamId}::${hit.name}` : '';
}
