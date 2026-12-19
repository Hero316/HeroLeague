import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import { ArrowLeftRight, Instagram } from 'lucide-react';
import type { EventArchive, EventConfig, Match, Player, Team } from '../types';
import { apiFetch } from '../lib/api';
import { TeamCrest, useMatchClock } from './ui';
import { GAME_MINUTES } from '../lib/matchTiming';

// ===========================================================================
// OBS-Einblendung (Browser-Quelle) – /overlay?feld=1
//
// Eigenständige, transparente Seite (ohne Navbar/App-Logik) für den Livestream:
// OBS legt sie als „Browser"-Quelle (1920×1080) über das Kamerabild. Zeigt
//  • Scoreboard oben links: Wappen · Name · Spielstand · Uhr (8:00 → 0:00,
//    danach Nachspielzeit +0:01 … in Gold) – exakt die Uhr des Schiedsrichters,
//    darunter dauerhaft „Spieltag 4 · Feld 1" bzw. „Final Night · Spieltag 5"
//  • Tor: ruhige Animation direkt im Scoreboard (Teamfarbe wischt drüber,
//    Spielstand rollt um, darunter eine Tor-Leiste mit Team/Torschütze)
//  • Aufstellung als Laufband beim Anpfiff (läuft, bis beide Kader durch sind),
//    Endstand nach dem Abpfiff
//  • ohne Live-Spiel „Nächstes Spiel" (ohne Uhrzeit – Zeiten verschieben sich),
//    nach dem Spieltag „Nächster Spieltag" mit Datum
//  • Auto-Replay (replay=1): steuert OBS über obs-websocket – Logo-Übergang
//    durchs „O", Wiederholung, „REPLAY" blinkt, Tore während eines Replays
//    werden hinten angestellt (siehe Abschnitt „Auto-Replay")
// Datenquelle: die öffentlichen Endpunkte; laufende Spiele jede Sekunde.
//
// URL-Parameter:
//   feld=1|2        welches Feld (Standard 1)
//   cam=schiri      Schiri-Cam-Variante: gleiche Anzeige + „Schiri-Cam · Live" oben rechts
//   scale=1.2       alles größer/kleiner (Standard 1)
//   pos=tl|tr       Scoreboard oben links (Standard) oder oben rechts
//   brand=0         Hero-League-Logo + Instagram ausblenden
//   partner=0       Partner-Leiste ausblenden
//   test=1          Vorschau mit Beispielspiel (zum Positionieren in OBS)
//   bg=1            Vorschau im Browser: Stadionbild als Hintergrund
//   gap=25          (nur mit test=1) alle X Sekunden ein Tor
//   sec=470         (nur mit test=1) Uhr vorspulen, z. B. um die Nachspielzeit zu sehen
//   idle=1          (nur mit test=1) Vorschau ohne Live-Spiel → „Nächstes Spiel"
//   nextday=1       (nur mit test=1, idle=1) Vorschau „Nächster Spieltag"
//   moved=1         (nur mit test=1) Vorschau Hinweis „Feldwechsel"
//   next=0          „Nächstes Spiel" komplett ausblenden
//   every=45        während eines Spiels: alle X Sekunden kurz „Nächstes Spiel" (Standard 45)
//   replay=1        Auto-Replay an (nur EINE Quelle pro OBS damit ausstatten!)
//   obs=4455        Port von obs-websocket dieses OBS (Feld 1: 4455, Feld 2: 4456)
//   pw=…            Passwort von obs-websocket (nur lokal in OBS eintragen)
//   rdur=…          Länge der Wiederholung auf dem Bildschirm in Sekunden. Ohne Angabe
//                   automatisch: eingestellte Replay-Sekunden ÷ Tempo, damit der Ausschnitt
//                   bis zum Ende läuft (das Tor liegt am ENDE des Ausschnitts).
//   rspeed=0.75     Tempo der Replay-Quellen in OBS (nur für die automatische Länge)
//   rdkey=duration  Name der Einstellung „Dauer" der Replay-Quelle (ms). Die Sekunden
//                   stellt man im Website-Admin ein; das Overlay überträgt sie an OBS.
//   rpre=4          so lange läuft nach dem Tor noch live (Jubel), Standard 4 s.
//                   Der Replay-Ausschnitt wird trotzdem SOFORT beim Tor festgehalten.
//   rscene=Replay   Szenen „Replay 1" und „Replay 2"
//   rsrc=Replay-Quelle   Quellen „Replay-Quelle 1" und „Replay-Quelle 2"
//   rhk=ReplaySource.Replay   Hotkey-Name „Wiederholung laden" des Plugins
//   key=…           Overlay-Schlüssel fürs Handy-Stream-Deck (/deck). Nur zusammen mit
//                   obs=… und replay=1: Das Overlay holt dann Szenen-/Ton-Befehle vom
//                   Handy und führt sie im eigenen OBS aus (nur Szene, Stumm, Lautstärke).
// ===========================================================================

const GOLD = '#FFC53D';
const ACCENT = '#22DFC9';
const EASE = [0.22, 1, 0.36, 1] as const;
const NEXT_GOLD = '#E9C46A';

interface OverlayMatch {
  key: string; // eindeutig über Event/Liga hinweg
  home: string;
  away: string;
  homeScore: number;
  awayScore: number;
  status: 'geplant' | 'live' | 'beendet';
  liveStartedAt?: string | null;
  durationMinutes?: number | null;
  pausedAt?: string | null;
  scorers: { player: string; team: string }[];
  field: number; // Feld/Platz (1, 2 …)
  time: string; // Anstoß 'HH:MM' (nur zum Sortieren – wird nicht angezeigt)
  date: string; // 'YYYY-MM-DD' (leer = heute/unbekannt)
  round: string; // „Spieltag 4" · „Final Night · Spieltag 5" · Event-Titel
  roundBig?: string; // groß auf „Nächster Spieltag": „Final Night" bzw. „Spieltag 5"
  venue?: string | null;
}

interface Visual {
  logoUrl?: string;
  color: string;
  shortName?: string;
  players: Player[];
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function params() {
  const q = new URLSearchParams(window.location.search);
  const num = (k: string, d: number, min: number, max: number) => Math.max(min, Math.min(max, Number(q.get(k) ?? d) || d));
  const feld = Math.max(1, Math.min(9, Number(q.get('feld') || q.get('field') || 1) || 1));
  const cam = q.get('cam') === 'schiri' ? 'schiri' : '';
  const obsPort = Number(q.get('obs') || 0) || 0;
  return {
    feld,
    cam,
    scale: num('scale', 1, 0.4, 3),
    pos: q.get('pos') === 'tr' ? ('tr' as const) : ('tl' as const),
    test: q.get('test') === '1',
    bg: q.get('bg') === '1',
    sec: Math.max(0, Number(q.get('sec') || 0) || 0),
    gap: num('gap', 25, 6, 600),
    brand: q.get('brand') !== '0',
    partner: q.get('partner') !== '0',
    idle: q.get('idle') === '1',
    nextday: q.get('nextday') === '1',
    moved: q.get('moved') === '1',
    next: q.get('next') !== '0',
    every: num('every', 45, 15, 600),
    // Schiri-Cam steuert OBS nie – sonst liefe das Replay doppelt.
    replay: q.get('replay') === '1' && cam !== 'schiri',
    obsPort: obsPort > 0 && obsPort < 65536 ? obsPort : 0,
    pw: q.get('pw') || '',
    rdur: q.has('rdur') ? num('rdur', 9, 2, 40) : 0,
    rspeed: num('rspeed', 0.75, 0.1, 2),
    rdkey: q.get('rdkey') || 'duration',
    rpre: num('rpre', 4, 0, 10),
    rscene: q.get('rscene') || 'Replay',
    rsrc: q.get('rsrc') || 'Replay-Quelle',
    rhk: q.get('rhk') || 'ReplaySource.Replay',
    deckKey: (q.get('key') || '').trim(),
  };
}
type Params = ReturnType<typeof params>;

function activeEventOf(a: EventArchive | null): EventConfig | null {
  if (!a) return null;
  const id = a.activeId ?? a.previewId ?? null;
  return (id && a.events.find((e) => e.id === id)) || null;
}

function pickEventMatch(ev: EventConfig | null): OverlayMatch[] {
  if (!ev) return [];
  return ev.matches.map((m) => ({
    key: `e:${ev.id}:${m.id}`,
    home: m.home,
    away: m.away,
    homeScore: m.homeScore ?? 0,
    awayScore: m.awayScore ?? 0,
    status: m.status ?? (m.homeScore !== null && m.awayScore !== null ? 'beendet' : 'geplant'),
    liveStartedAt: m.liveStartedAt,
    durationMinutes: m.durationMinutes,
    pausedAt: m.pausedAt,
    scorers: (m.scorers ?? []).map((s) => ({ player: s.player, team: s.team })),
    field: m.field || 1,
    time: m.start || '',
    date: ev.date || '',
    round: ev.title || 'Testspiel',
    roundBig: ev.title || 'Testspiel',
  }));
}

// Final Night = letzter Spieltag der Saison (wie im Aufgaben-Kalender).
function pickLeagueMatches(matches: Match[], teams: Team[]): OverlayMatch[] {
  const nameById = new Map(teams.map((t) => [t.id, t.name]));
  const lastMd = new Map<string, number>();
  for (const m of matches) lastMd.set(m.seasonId, Math.max(lastMd.get(m.seasonId) ?? 0, m.matchday || 0));
  return matches.map((m) => {
    const final = m.matchday > 1 && m.matchday === lastMd.get(m.seasonId);
    return {
      key: `l:${m.id}`,
      home: nameById.get(m.homeTeamId) ?? '?',
      away: nameById.get(m.awayTeamId) ?? '?',
      homeScore: m.homeScore ?? 0,
      awayScore: m.awayScore ?? 0,
      status: m.status,
      liveStartedAt: m.liveStartedAt,
      durationMinutes: m.durationMinutes,
      pausedAt: m.pausedAt,
      scorers: (m.scorers ?? []).map((s) => ({ player: s.playerName, team: nameById.get(s.teamId) ?? '?' })),
      field: m.field || 1,
      time: m.time || '',
      date: m.date || '',
      round: final ? `Final Night · Spieltag ${m.matchday}` : `Spieltag ${m.matchday}`,
      roundBig: final ? 'Final Night' : `Spieltag ${m.matchday}`,
      venue: m.venue,
    };
  });
}

// Heutiges Datum 'YYYY-MM-DD' (lokale Zeit).
function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Nächstes geplantes Spiel eines Feldes (frühester Anstoß, nichts aus der Vergangenheit).
function nextOnField(list: OverlayMatch[], field: number): OverlayMatch | null {
  const today = todayKey();
  return (
    list
      .filter((m) => m.status === 'geplant' && m.field === field && (!m.date || m.date >= today))
      .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))[0] ?? null
  );
}

const isLaterDay = (m: OverlayMatch) => !!m.date && m.date > todayKey();

function longDate(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
}

// ---------------------------------------------------------------------------
// Daten laden – bewusst OHNE Sichtbarkeits-Pause (OBS meldet die Quelle je
// nach Einstellung als „versteckt"; die Einblendung muss trotzdem aktuell sein).
// Laufende Liga-Spiele kommen jede Sekunde (leichter Endpunkt ?live=1), der
// komplette Spielplan alle 5 s. Das Testspiel-Archiv: bei Live-Spiel jede
// Sekunde, sonst alle 3 s.
// ---------------------------------------------------------------------------
function useOverlayData(enabled: boolean) {
  const [archive, setArchive] = useState<EventArchive | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [live, setLive] = useState<Match[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let tick = 0;
    let eventLive = false;
    let liveIds = new Set<string>();
    const loadEvent = () =>
      apiFetch<EventArchive>('/api/twitch?resource=event')
        .then((d) => {
          if (!alive) return;
          eventLive = !!activeEventOf(d)?.matches.some((m) => m.status === 'live');
          setArchive(d);
        })
        .catch(() => {});
    const loadMatches = () =>
      apiFetch<Match[]>('/api/matches').then((d) => alive && setMatches(Array.isArray(d) ? d : [])).catch(() => {});
    const loadLive = () =>
      apiFetch<Match[]>('/api/matches?live=1')
        .then((d) => {
          if (!alive || !Array.isArray(d)) return;
          const ids = new Set(d.map((m) => m.id));
          // Ein Spiel ist nicht mehr live (Abpfiff/zurückgesetzt) → Spielplan sofort neu.
          if ([...liveIds].some((id) => !ids.has(id))) loadMatches();
          liveIds = ids;
          setLive(d);
        })
        .catch(() => {});
    const loadTeams = () =>
      apiFetch<Team[]>('/api/teams').then((d) => alive && setTeams(Array.isArray(d) ? d : [])).catch(() => {});
    loadEvent();
    loadMatches();
    loadLive();
    loadTeams();
    const fast = setInterval(() => {
      tick++;
      loadLive();
      if (eventLive || tick % 3 === 0) loadEvent();
      if (tick % 5 === 0) loadMatches();
    }, 1000);
    const slow = setInterval(loadTeams, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(fast);
      clearInterval(slow);
    };
  }, [enabled]);

  // Laufende Spiele (sekündlich) haben Vorrang vor dem Spielplan-Stand.
  const merged = useMemo(() => {
    if (!live.length) return matches;
    const byId = new Map(live.map((m) => [m.id, m]));
    const out = matches.map((m) => (byId.has(m.id) ? { ...m, ...byId.get(m.id)! } : m));
    for (const m of live) if (!matches.some((x) => x.id === m.id)) out.push(m);
    return out;
  }, [matches, live]);

  return { archive, matches: merged, teams };
}

// Einstellungen aus dem Admin (Notschalter an/aus + wie viele Sekunden vor dem
// Tor das Replay zeigt) – alle 5 s.
const REPLAY_SECONDS_DEFAULT = 8;
function useReplaySwitch(enabled: boolean): { on: boolean; seconds: number } {
  const [on, setOn] = useState(true);
  const [seconds, setSeconds] = useState(REPLAY_SECONDS_DEFAULT);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () =>
      apiFetch<{ enabled?: boolean; seconds?: number }>('/api/twitch?resource=replay')
        .then((d) => {
          if (!alive) return;
          setOn(d?.enabled !== false);
          const sec = Number(d?.seconds);
          if (Number.isFinite(sec) && sec >= 2 && sec <= 20) setSeconds(sec);
        })
        .catch(() => {});
    load();
    const id = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [enabled]);
  return { on, seconds };
}

// Beispielspiel für ?test=1: Uhr läuft ab Seitenaufruf, alle `gap` s fällt ein Tor.
function useTestMatch(enabled: boolean, sec: number, gap: number): OverlayMatch | null {
  const [startedAt] = useState(() => new Date(Date.now() - sec * 1000).toISOString());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => setTick((t) => t + 1), gap * 1000);
    return () => clearInterval(id);
  }, [enabled, gap]);
  if (!enabled) return null;
  const goals = tick;
  const scorers = Array.from({ length: goals }, (_, i) => ({
    player: i % 2 ? 'Max Mustermann' : 'Luca Beispiel',
    team: i % 2 ? 'FC Gast' : 'Hero United',
  }));
  return {
    key: 'test',
    home: 'Hero United',
    away: 'FC Gast',
    homeScore: Math.ceil(goals / 2),
    awayScore: Math.floor(goals / 2),
    status: 'live',
    liveStartedAt: startedAt,
    durationMinutes: GAME_MINUTES,
    pausedAt: null,
    scorers,
    field: 1,
    time: '19:00',
    date: '',
    round: 'Spieltag 4',
  };
}

// Beispiel: auf dem ANDEREN Feld läuft gerade ein Spiel (Vorschau ?test=1).
const TEST_OTHER_LIVE = (field: number): OverlayMatch => ({
  key: 'tol', home: 'Ninetys F.C.', away: 'Phalanx United', homeScore: 2, awayScore: 1, status: 'live',
  liveStartedAt: new Date(Date.now() - 3 * 60_000).toISOString(), durationMinutes: GAME_MINUTES, pausedAt: null,
  scorers: [], field, time: '19:00', date: '', round: 'Spieltag 4',
});

// Beispiel-Paarungen für die Vorschau (?test=1) von „Nächstes Spiel" / „Nächster Spieltag".
function testNext(nextday: boolean): OverlayMatch[] {
  const d = new Date(Date.now() + 37 * 86_400_000);
  const date = nextday ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
  const round = nextday ? 'Final Night · Spieltag 5' : 'Spieltag 4';
  const roundBig = nextday ? 'Final Night' : 'Spieltag 4';
  return [
    { key: 'tn1', home: 'Phönix Leverkusen', away: 'Royale Five', homeScore: 0, awayScore: 0, status: 'geplant', scorers: [], field: 1, time: '19:11', date, round, roundBig },
    { key: 'tn2', home: 'Westside United', away: 'FC Kickers Halle', homeScore: 0, awayScore: 0, status: 'geplant', scorers: [], field: 2, time: '19:11', date, round, roundBig },
  ];
}

// ---------------------------------------------------------------------------
// obs-websocket (v5) – nur mit replay=1&obs=PORT. Läuft im Browser von OBS
// selbst (Browser-Quelle) und spricht das OBS auf demselben Rechner an.
// ---------------------------------------------------------------------------
async function sha256b64(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  let bin = '';
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin);
}

// ---------------------------------------------------------------------------
// Handy-Stream-Deck: Befehle vom Handy holen (alle ~0,5 s) und im eigenen OBS
// ausführen. FEST erlaubt sind nur Szene wechseln, Ton stumm/an und Lautstärke –
// nie Stream/Aufnahme. Gleichzeitig wird der OBS-Zustand fürs Handy gemeldet.
// ---------------------------------------------------------------------------
type DeckCmd = { seq: number; type: string; scene?: string; input?: string; muted?: boolean; db?: number };

function useObsDeck(o: {
  field: number;
  deckKey: string;
  meterSink: ObsEventSink;
  obs: ObsClient | null;
  connected: boolean;
  replayActive: { current: boolean };
  deckBack: { current: string | null };
}) {
  const { field, deckKey, meterSink, obs, connected, replayActive, deckBack } = o;
  const live = useRef({ obs, connected });
  live.current = { obs, connected };
  useEffect(() => {
    if (!deckKey) return;
    let stopped = false;
    let after = -1;
    let scenes: string[] = [];
    let audio: string[] = [];
    const state: {
      obs: boolean;
      scene: string | null;
      replay: boolean;
      inputs: Record<string, { muted: boolean | null; db: number | null }>;
      levels: Record<string, [number, number][]>;
    } = {
      obs: false,
      scene: null,
      replay: false,
      inputs: {},
      levels: {},
    };

    // Pegel: OBS schickt ~20×/s je Quelle [magnitude, peak, inputPeak] (linear, je Kanal).
    // Bis zum nächsten Abgleich wird je Kanal der HÖCHSTE Wert gesammelt (Peak-Hold),
    // dann einmal in dB mitgeschickt – kein Extra-Verkehr, nichts pro Bild.
    let acc: Record<string, [number, number][]> = {};
    meterSink.current = (type, data) => {
      if (type !== 'InputVolumeMeters' || !audio.length) return;
      const list = Array.isArray(data.inputs) ? (data.inputs as { inputName?: string; inputLevelsMul?: number[][] }[]) : [];
      for (const it of list) {
        const name = String(it.inputName ?? '');
        if (!audio.includes(name) || !Array.isArray(it.inputLevelsMul)) continue;
        const prev = acc[name] ?? [];
        acc[name] = it.inputLevelsMul.slice(0, 2).map((ch, i) => {
          const mag = Number(ch?.[0]) || 0;
          const peak = Number(ch?.[1]) || 0;
          const p = prev[i] ?? [0, 0];
          return [Math.max(p[0], mag), Math.max(p[1], peak)] as [number, number];
        });
      }
    };
    const toDb = (v: number) => (v > 0 ? Math.max(-100, Math.min(6, Math.round(20 * Math.log10(v) * 2) / 2)) : -100);
    const takeLevels = () => {
      const out: Record<string, [number, number][]> = {};
      for (const [name, chs] of Object.entries(acc)) out[name] = chs.map(([m, p]) => [toDb(m), toDb(p)]);
      acc = {};
      return out;
    };

    const refresh = async () => {
      const { obs: c, connected: ok } = live.current;
      state.obs = !!(c && ok);
      state.replay = replayActive.current;
      if (!c || !ok) return;
      try {
        const r = await c.call('GetCurrentProgramScene');
        state.scene = String(r.currentProgramSceneName ?? r.sceneName ?? '') || null;
      } catch {
        /* Szene unbekannt */
      }
      const inputs: typeof state.inputs = {};
      await Promise.all(
        audio.map(async (name) => {
          const [m, v] = await Promise.all([
            c.call('GetInputMute', { inputName: name }).catch(() => null),
            c.call('GetInputVolume', { inputName: name }).catch(() => null),
          ]);
          const db = v ? Number(v.inputVolumeDb) : NaN;
          inputs[name] = {
            muted: m && typeof m.inputMuted === 'boolean' ? m.inputMuted : null,
            db: Number.isFinite(db) ? Math.max(-100, db) : null,
          };
        })
      );
      state.inputs = inputs;
    };

    const exec = async (cmd: DeckCmd) => {
      const c = live.current.obs;
      if (!c || !live.current.connected) return;
      if (cmd.type === 'scene' && cmd.scene && scenes.includes(cmd.scene)) {
        // Läuft gerade ein Replay: nicht dazwischenfunken, sondern danach dorthin.
        if (replayActive.current) {
          deckBack.current = cmd.scene;
          return;
        }
        await c.call('SetCurrentProgramScene', { sceneName: cmd.scene });
      } else if (cmd.type === 'mute' && cmd.input && audio.includes(cmd.input) && typeof cmd.muted === 'boolean') {
        await c.call('SetInputMute', { inputName: cmd.input, inputMuted: cmd.muted });
      } else if (cmd.type === 'volume' && cmd.input && audio.includes(cmd.input) && Number.isFinite(cmd.db)) {
        await c.call('SetInputVolume', { inputName: cmd.input, inputVolumeDb: Math.max(-60, Math.min(12, Number(cmd.db))) });
      }
      // alles andere wird ignoriert (feste Liste)
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await fetch('/api/obs-deck', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'sync', key: deckKey, field, after, state: { ...state, levels: takeLevels() } }),
        });
        if (r.ok) {
          const d = (await r.json()) as { seq: number; cmds: DeckCmd[]; scenes: string[]; audio: string[] };
          scenes = Array.isArray(d.scenes) ? d.scenes : scenes;
          audio = Array.isArray(d.audio) ? d.audio : audio;
          if (after < 0) after = Number(d.seq) || 0;
          else {
            for (const cmd of d.cmds ?? []) {
              if (cmd.seq <= after) continue;
              after = cmd.seq;
              await exec(cmd).catch(() => {});
            }
          }
          await refresh();
        }
      } catch {
        /* Netz kurz weg – nächster Versuch */
      }
      if (!stopped) timer = setTimeout(tick, 450);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      meterSink.current = null;
    };
  }, [deckKey, field, replayActive, deckBack, meterSink]);
}

interface ObsClient {
  ready: () => boolean;
  call: (requestType: string, requestData?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

type ObsEventSink = { current: ((type: string, data: Record<string, unknown>) => void) | null };

// `events`: obs-websocket EventSubscription-Maske (0 = keine Ereignisse).
function useObs(port: number, pw: string, events = 0, sink?: ObsEventSink): { client: ObsClient | null; connected: boolean } {
  const [connected, setConnected] = useState(false);
  const clientRef = useRef<ObsClient | null>(null);
  useEffect(() => {
    if (!port) return;
    let ws: WebSocket | null = null;
    let ready = false;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let seq = 0;
    const pending = new Map<string, { ok: (d: Record<string, unknown>) => void; fail: (e: Error) => void }>();

    const connect = () => {
      if (stopped) return;
      try {
        ws = new WebSocket(`ws://127.0.0.1:${port}`);
      } catch {
        retry = setTimeout(connect, 3000);
        return;
      }
      ws.onmessage = async (ev) => {
        let msg: { op: number; d: Record<string, unknown> };
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.op === 0) {
          const auth = msg.d.authentication as { challenge: string; salt: string } | undefined;
          const d: Record<string, unknown> = { rpcVersion: 1, eventSubscriptions: events };
          if (auth) d.authentication = await sha256b64((await sha256b64(pw + auth.salt)) + auth.challenge);
          ws?.send(JSON.stringify({ op: 1, d }));
        } else if (msg.op === 2) {
          ready = true;
          setConnected(true);
        } else if (msg.op === 5) {
          sink?.current?.(String(msg.d.eventType ?? ''), (msg.d.eventData as Record<string, unknown>) ?? {});
        } else if (msg.op === 7) {
          const p = pending.get(String(msg.d.requestId));
          if (!p) return;
          pending.delete(String(msg.d.requestId));
          const st = msg.d.requestStatus as { result?: boolean; comment?: string } | undefined;
          if (st?.result) p.ok((msg.d.responseData as Record<string, unknown>) ?? {});
          else p.fail(new Error(st?.comment || 'OBS-Fehler'));
        }
      };
      ws.onclose = () => {
        ready = false;
        setConnected(false);
        for (const p of pending.values()) p.fail(new Error('OBS getrennt'));
        pending.clear();
        if (!stopped) retry = setTimeout(connect, 3000);
      };
    };
    connect();

    clientRef.current = {
      ready: () => ready,
      call: (requestType, requestData) =>
        new Promise((ok, fail) => {
          if (!ws || !ready) return fail(new Error('OBS nicht verbunden'));
          const requestId = `hl${++seq}`;
          pending.set(requestId, { ok, fail });
          ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }));
          setTimeout(() => {
            if (pending.delete(requestId)) fail(new Error('OBS antwortet nicht'));
          }, 3000);
        }),
    };
    return () => {
      stopped = true;
      clearTimeout(retry);
      clientRef.current = null;
      ws?.close();
    };
  }, [port, pw, events, sink]);
  return { client: port ? clientRef.current : null, connected };
}

// ---------------------------------------------------------------------------
// Bausteine
// ---------------------------------------------------------------------------
function Crest({ name, v, size = 'lg' }: { name: string; v?: Visual; size?: 'lg' | 'xl' | 'hero' }) {
  return <TeamCrest name={name} shortName={v?.shortName} color={v?.color ?? ACCENT} logoUrl={v?.logoUrl} size={size} />;
}

function Clock({ m }: { m: OverlayMatch }) {
  const clock = useMatchClock(m.liveStartedAt, m.durationMinutes, m.pausedAt);
  if (!clock) return null;
  const color = clock.paused ? '#FBBF24' : clock.overtime ? GOLD : '#FFFFFF';
  return (
    <div className="flex flex-col items-center justify-center px-5 min-w-[132px]" style={{ background: clock.overtime && !clock.paused ? 'rgba(255,197,61,.14)' : 'rgba(255,255,255,.05)' }}>
      <span className="font-display font-black tabular-nums leading-none text-[40px] tracking-tight" style={{ color }}>
        {clock.label}
      </span>
      <span className="mt-1 text-[11px] font-sans font-black uppercase tracking-[2px]" style={{ color: clock.paused ? '#FBBF24' : clock.overtime ? GOLD : 'rgba(255,255,255,.55)' }}>
        {clock.paused ? 'Pause' : clock.overtime ? 'Nachspielzeit' : 'Live'}
      </span>
    </div>
  );
}

interface GoalInfo {
  id: number;
  team: string;
  home: number;
  away: number;
  player?: string;
}

// Tor: Die Anzeigetafel SELBST dreht sich zur Tor-Tafel (alles rollt nach oben
// raus, Tor-Tafel in Teamfarbe rollt von unten rein) und nach ein paar Sekunden
// genauso sauber zurück – mit neuem Spielstand. Keine zusätzliche Einblendung.
const ROLL = { duration: 0.55, ease: [0.76, 0, 0.24, 1] } as const;
// Varianten (statt Objekt-Ziele), damit Neu-Renders die Rückroll-Animation nicht neu starten.
const BUG_ROLL = {
  away: { y: '-100%', opacity: 0 },
  home: { y: ['100%', '0%'], opacity: [0, 1] },
};

function Scorebug({
  m,
  vis,
  label,
  final,
  score,
  flash,
}: {
  m: OverlayMatch;
  vis: (n: string) => Visual | undefined;
  label: string;
  final?: boolean;
  score: { home: number; away: number };
  flash: GoalInfo | null;
}) {
  const base = flash ? vis(flash.team)?.color || ACCENT : ACCENT;
  // Beim Rausrollen den alten Stand zeigen – der neue kommt mit dem Zurückrollen.
  const kept = useRef(score);
  if (!flash) kept.current = score;
  const bugScore = flash ? kept.current : score;
  return (
    <motion.div
      initial={{ opacity: 0, y: -24, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      exit={{ opacity: 0, y: -30, scale: 0.96, filter: 'blur(8px)' }}
      transition={{ duration: 0.6, ease: EASE }}
      className="inline-flex flex-col"
    >
      <div className="relative inline-flex rounded-2xl overflow-hidden border border-white/15 bg-[rgba(6,14,15,.88)] shadow-[0_18px_50px_-12px_rgba(0,0,0,.9)]">
        {/* normale Anzeigetafel */}
        <motion.div
          initial={false}
          variants={BUG_ROLL}
          animate={flash ? 'away' : 'home'}
          transition={ROLL}
          className="inline-flex items-stretch"
        >
          <div className="flex items-center gap-3 pl-4 pr-3 py-3">
            <Crest name={m.home} v={vis(m.home)} />
            <span className="font-display font-black uppercase tracking-tight text-white text-[26px] leading-none truncate max-w-[300px]">{m.home}</span>
          </div>
          <div className="relative flex items-center justify-center px-4 min-w-[112px]" style={{ background: `linear-gradient(180deg, ${ACCENT}, #14A594)` }}>
            <span className="font-display font-black tabular-nums text-[#04120d] text-[40px] leading-none">
              {bugScore.home}<span className="mx-1.5 opacity-60">:</span>{bugScore.away}
            </span>
          </div>
          <div className="flex items-center gap-3 pl-3 pr-4 py-3">
            <span className="font-display font-black uppercase tracking-tight text-white text-[26px] leading-none truncate max-w-[300px]">{m.away}</span>
            <Crest name={m.away} v={vis(m.away)} />
          </div>
          {final ? (
            <div className="flex items-center px-5 bg-white/[.06]">
              <span className="text-[14px] font-sans font-black uppercase tracking-[2px] text-white/80">Endstand</span>
            </div>
          ) : (
            <Clock m={m} />
          )}
        </motion.div>

        {/* dieselbe Tafel als Tor-Tafel */}
        <AnimatePresence>
          {flash && (
            <motion.div
              key={flash.id}
              initial={{ y: '100%' }}
              animate={{ y: '0%' }}
              exit={{ y: '-100%' }}
              transition={ROLL}
              className="absolute inset-0 flex items-center gap-4 pl-4 pr-3"
              style={{ background: `linear-gradient(100deg, ${base} 0%, ${base} 55%, rgba(6,14,15,.95) 100%)` }}
            >
              <Crest name={flash.team} v={vis(flash.team)} />
              <span className="font-display font-black uppercase text-white text-[40px] leading-none tracking-[0.3em]" style={{ textShadow: '0 2px 12px rgba(0,0,0,.35)' }}>
                Tor
              </span>
              <span className="min-w-0 flex-1 flex flex-col leading-none">
                <span className="truncate font-display font-black uppercase tracking-tight text-white text-[24px]">{flash.team}</span>
                {flash.player && <span className="mt-1 truncate text-[15px] font-sans font-bold text-white/85">{flash.player}</span>}
              </span>
              <span className="shrink-0 font-display font-black tabular-nums text-[34px] leading-none px-3 py-1.5 rounded-xl text-[#04120d]" style={{ background: `linear-gradient(180deg, ${ACCENT}, #14A594)` }}>
                {flash.home}<span className="mx-1 opacity-60">:</span>{flash.away}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <RoundLabel text={label} />
    </motion.div>
  );
}

function RoundLabel({ text }: { text: string }) {
  return (
    <div className="mt-2 self-start inline-flex items-center gap-2 rounded-lg bg-[rgba(6,14,15,.8)] border border-white/10 px-3 py-1.5">
      <img src="/assets/hero-league-logo.png" alt="" className="h-4 w-auto" />
      <span className="text-[12px] font-sans font-black uppercase tracking-[2px] text-white/75">{text}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// „Nächstes Spiel" / „Nächster Spieltag"
// ---------------------------------------------------------------------------

// Große Tafel, solange auf diesem Feld kein Spiel läuft: eigenes Feld groß,
// das andere Feld klein darunter. Bewusst OHNE Uhrzeit (Spiele verschieben sich).
function NextUpPanel({ main, others, vis }: { main: OverlayMatch | null; others: OverlayMatch[]; vis: (n: string) => Visual | undefined }) {
  const big = main ?? others[0] ?? null;
  const small = main ? others : others.slice(1);
  if (!big) return null;
  return (
    <motion.div
      initial={{ opacity: 0, x: -60, filter: 'blur(8px)' }}
      animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
      exit={{ opacity: 0, x: -60, filter: 'blur(8px)' }}
      transition={{ duration: 0.7, ease: EASE }}
      className="inline-flex flex-col items-start gap-2.5"
    >
      <motion.div
        initial={{ clipPath: 'inset(0 100% 0 0 round 18px)' }}
        animate={{ clipPath: 'inset(0 0% 0 0 round 18px)' }}
        transition={{ duration: 0.9, ease: EASE, delay: 0.1 }}
        className="relative rounded-[18px] overflow-hidden border border-white/15 bg-[rgba(6,14,15,.9)] shadow-[0_18px_50px_-12px_rgba(0,0,0,.9)]"
      >
        <motion.div
          initial={{ x: '-120%' }}
          animate={{ x: '420%' }}
          transition={{ duration: 1.4, ease: 'easeInOut', delay: 0.7 }}
          className="absolute inset-y-0 w-1/3 pointer-events-none"
          style={{ background: 'linear-gradient(100deg, transparent, rgba(255,255,255,.12), transparent)' }}
        />
        <div className="flex items-center gap-3 px-5 pt-3">
          <span className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-[12px] font-sans font-black uppercase tracking-[2.5px] text-[#04120d]" style={{ background: `linear-gradient(90deg, ${NEXT_GOLD}, #C9A24B)` }}>
            Nächstes Spiel
          </span>
          <span className="text-[13px] font-sans font-black uppercase tracking-[2.5px] text-white/70">{big.round} · Feld {big.field}</span>
        </div>
        <div className="flex items-stretch">
          <motion.div initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, ease: EASE, delay: 0.45 }} className="flex items-center gap-3 pl-5 pr-4 py-4">
            <Crest name={big.home} v={vis(big.home)} size="xl" />
            <span className="font-display font-black uppercase tracking-tight text-white text-[30px] leading-none max-w-[340px]">{big.home}</span>
          </motion.div>
          <motion.div
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, ease: EASE, delay: 0.6 }}
            className="flex items-center justify-center px-5 my-4 rounded-xl"
            style={{ background: 'rgba(233,196,106,.12)', border: '1px solid rgba(233,196,106,.35)' }}
          >
            <span className="font-display font-black uppercase leading-none text-[30px]" style={{ color: NEXT_GOLD }}>vs</span>
          </motion.div>
          <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, ease: EASE, delay: 0.55 }} className="flex items-center gap-3 pl-4 pr-5 py-4">
            <span className="font-display font-black uppercase tracking-tight text-white text-[30px] leading-none max-w-[340px] text-right">{big.away}</span>
            <Crest name={big.away} v={vis(big.away)} size="xl" />
          </motion.div>
        </div>
      </motion.div>

      {small.map((m, i) => (
        <motion.div
          key={m.key}
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: EASE, delay: 0.9 + i * 0.12 }}
          className="inline-flex items-center gap-3 rounded-xl border border-white/12 bg-[rgba(6,14,15,.85)] px-4 py-2.5 shadow-[0_12px_30px_-12px_rgba(0,0,0,.9)]"
        >
          <span className="text-[11px] font-sans font-black uppercase tracking-[2px] text-white/55">Feld {m.field}</span>
          <Crest name={m.home} v={vis(m.home)} />
          <span className="font-display font-black uppercase text-white text-[19px] leading-none">{m.home}</span>
          <span className="text-[13px] font-sans font-black text-white/40">vs</span>
          <span className="font-display font-black uppercase text-white text-[19px] leading-none">{m.away}</span>
          <Crest name={m.away} v={vis(m.away)} />
        </motion.div>
      ))}
    </motion.div>
  );
}

// Nach dem Spieltag: „Nächster Spieltag" mit Datum (Final Night hervorgehoben).
function NextDayPanel({ m }: { m: OverlayMatch }) {
  const isFinal = /final night/i.test(m.round);
  const sub = isFinal ? m.round.replace(/^Final Night · /i, '') : '';
  return (
    <motion.div
      initial={{ opacity: 0, x: -60, filter: 'blur(8px)' }}
      animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
      exit={{ opacity: 0, x: -60, filter: 'blur(8px)' }}
      transition={{ duration: 0.7, ease: EASE }}
      className="relative inline-flex flex-col rounded-[18px] overflow-hidden border border-white/15 bg-[rgba(6,14,15,.9)] shadow-[0_18px_50px_-12px_rgba(0,0,0,.9)] px-6 pt-4 pb-5"
    >
      <motion.div
        initial={{ x: '-120%' }}
        animate={{ x: '420%' }}
        transition={{ duration: 1.4, ease: 'easeInOut', delay: 0.7 }}
        className="absolute inset-y-0 w-1/3 pointer-events-none"
        style={{ background: 'linear-gradient(100deg, transparent, rgba(255,255,255,.12), transparent)' }}
      />
      <span className="self-start inline-flex items-center gap-2 rounded-full px-3 py-1 text-[12px] font-sans font-black uppercase tracking-[2.5px] text-[#04120d]" style={{ background: `linear-gradient(90deg, ${NEXT_GOLD}, #C9A24B)` }}>
        Nächster Spieltag
      </span>
      <motion.span
        initial={{ opacity: 0, letterSpacing: '0em' }}
        animate={{ opacity: 1, letterSpacing: '0.02em' }}
        transition={{ duration: 0.9, ease: EASE, delay: 0.35 }}
        className="mt-3 font-display font-black uppercase leading-none text-[64px]"
        style={{ color: isFinal ? NEXT_GOLD : '#fff', textShadow: isFinal ? '0 0 30px rgba(233,196,106,.35)' : undefined }}
      >
        {m.roundBig || m.round}
      </motion.span>
      <motion.span initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE, delay: 0.6 }} className="mt-2 font-display font-black uppercase tracking-tight text-white text-[28px] leading-none">
        {longDate(m.date)}
      </motion.span>
      {(sub || m.venue) && (
        <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5, delay: 0.8 }} className="mt-2 text-[14px] font-sans font-black uppercase tracking-[2.5px] text-white/60">
          {[sub, m.venue].filter(Boolean).join(' · ')}
        </motion.span>
      )}
    </motion.div>
  );
}

// Live-Stand des ANDEREN Feldes – klein, ohne Animation bei Toren.
function OtherFieldLive({ m, vis }: { m: OverlayMatch; vis: (n: string) => Visual | undefined }) {
  const clock = useMatchClock(m.liveStartedAt, m.durationMinutes, m.pausedAt);
  const state = !clock ? 'Live' : clock.paused ? 'Pause' : clock.overtime ? 'Nachspielzeit' : 'Live';
  const color = clock?.paused ? '#FBBF24' : clock?.overtime ? GOLD : '#FF8A7D';
  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      transition={{ duration: 0.5, ease: EASE }}
      className="inline-flex items-center gap-3 rounded-xl border border-white/12 bg-[rgba(6,14,15,.88)] px-4 py-2.5 shadow-[0_12px_30px_-12px_rgba(0,0,0,.9)]"
    >
      <span className="flex flex-col leading-none">
        <span className="text-[11px] font-sans font-black uppercase tracking-[2px] text-white/55">Feld {m.field}</span>
        <span className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-sans font-black uppercase tracking-[1.5px]" style={{ color }}>
          {state === 'Live' && <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#FF5442' }} />}
          {state}
        </span>
      </span>
      <Crest name={m.home} v={vis(m.home)} />
      <span className="font-display font-black uppercase text-white text-[19px] leading-none">{m.home}</span>
      <span className="font-display font-black tabular-nums text-[22px] leading-none px-2.5 py-1 rounded-lg text-[#04120d]" style={{ background: `linear-gradient(180deg, ${ACCENT}, #14A594)` }}>
        {m.homeScore}
        <span className="mx-1 opacity-60">:</span>
        {m.awayScore}
      </span>
      <span className="font-display font-black uppercase text-white text-[19px] leading-none">{m.away}</span>
      <Crest name={m.away} v={vis(m.away)} />
      {clock && (
        <span className="ml-1 font-display font-black tabular-nums text-[19px]" style={{ color: clock.paused ? '#FBBF24' : clock.overtime ? GOLD : '#fff' }}>
          {clock.label}
        </span>
      )}
    </motion.div>
  );
}

// Hinweis, wenn ein Spiel kurzfristig auf ein anderes Feld verlegt wurde
// (Schiri-Modus „→ Feld X"). Erscheint auf BEIDEN Feldern für 20 s.
interface MoveInfo {
  key: string;
  home: string;
  away: string;
  from: number;
  to: number;
}

function FieldMoveNotice({ mv, here, vis }: { mv: MoveInfo; here: number; vis: (n: string) => Visual | undefined }) {
  const arrived = mv.to === here;
  return (
    <motion.div
      initial={{ opacity: 0, y: -10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.97 }}
      transition={{ duration: 0.5, ease: EASE }}
      className="inline-flex items-center gap-3 rounded-xl border border-[rgba(255,197,61,.45)] bg-[rgba(6,14,15,.92)] px-4 py-2.5 shadow-[0_12px_30px_-12px_rgba(0,0,0,.9)]"
    >
      <span className="flex items-center justify-center w-8 h-8 rounded-lg shrink-0" style={{ background: GOLD }}>
        <ArrowLeftRight className="w-5 h-5 text-[#120d02]" strokeWidth={2.75} />
      </span>
      <span className="flex flex-col leading-none">
        <span className="text-[11px] font-sans font-black uppercase tracking-[2px]" style={{ color: GOLD }}>
          Feldwechsel
        </span>
        <span className="mt-1 text-[15px] font-sans font-black uppercase tracking-[1px] text-white">
          {arrived ? `Von Feld ${mv.from} auf Feld ${mv.to}` : `Jetzt auf Feld ${mv.to}`}
        </span>
      </span>
      <Crest name={mv.home} v={vis(mv.home)} />
      <span className="font-display font-black uppercase text-white text-[19px] leading-none">{mv.home}</span>
      <span className="text-[13px] font-sans font-black uppercase text-white/50">vs</span>
      <span className="font-display font-black uppercase text-white text-[19px] leading-none">{mv.away}</span>
      <Crest name={mv.away} v={vis(mv.away)} />
    </motion.div>
  );
}

function NextTicker({ items, vis, side }: { items: OverlayMatch[]; vis: (n: string) => Visual | undefined; side: 'tl' | 'tr' }) {
  if (!items.length) return null;
  const dir = side === 'tr' ? 1 : -1;
  return (
    <motion.div
      initial={{ opacity: 0, x: 40 * -dir, clipPath: side === 'tr' ? 'inset(0 0 0 100% round 14px)' : 'inset(0 100% 0 0 round 14px)' }}
      animate={{ opacity: 1, x: 0, clipPath: 'inset(0 0% 0 0% round 14px)' }}
      exit={{ opacity: 0, x: 40 * -dir, clipPath: side === 'tr' ? 'inset(0 0 0 100% round 14px)' : 'inset(0 100% 0 0 round 14px)' }}
      transition={{ duration: 0.65, ease: EASE }}
      className="rounded-[14px] border border-white/15 bg-[rgba(6,14,15,.88)] shadow-[0_18px_50px_-12px_rgba(0,0,0,.9)] px-4 py-2.5"
    >
      <div className="text-[11px] font-sans font-black uppercase tracking-[2.5px]" style={{ color: NEXT_GOLD }}>Nächstes Spiel</div>
      <div className="mt-1.5 flex flex-col gap-1.5">
        {items.map((m, i) => (
          <motion.div
            key={m.key}
            initial={{ opacity: 0, x: 16 * -dir }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.45, ease: EASE, delay: 0.25 + i * 0.12 }}
            className="flex items-center gap-2.5"
          >
            <span className="w-[54px] shrink-0 text-[11px] font-sans font-black uppercase tracking-[1.5px] text-white/55">Feld {m.field}</span>
            <Crest name={m.home} v={vis(m.home)} size="lg" />
            <span className="font-display font-black uppercase text-white text-[17px] leading-none max-w-[210px] truncate">{m.home}</span>
            <span className="text-[12px] font-sans font-black text-white/40">vs</span>
            <span className="font-display font-black uppercase text-white text-[17px] leading-none max-w-[210px] truncate">{m.away}</span>
            <Crest name={m.away} v={vis(m.away)} size="lg" />
          </motion.div>
        ))}
      </div>
    </motion.div>
  );
}

function initials(name: string): string {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() || '?';
}

function Photo({ name, url, size }: { name: string; url?: string; size: number }) {
  return url ? (
    <img src={url} alt={name} referrerPolicy="no-referrer" className="rounded-full object-cover shrink-0 border-2 border-white/40" style={{ width: size, height: size }} />
  ) : (
    <span className="rounded-full grid place-items-center shrink-0 font-display font-black text-white bg-white/15 border-2 border-white/30" style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials(name)}
    </span>
  );
}

// Aufstellung beim Anpfiff: läuft EINMAL komplett von rechts nach links durch –
// so lange, bis beide Kader vollständig zu sehen waren – dann `onDone`.
const LINEUP_SPEED = 170; // px pro Sekunde
const STAGE_W = 1920;
const STAGE_H = 1080;

// Die Einblendung ist für 1920×1080 gebaut. In OBS ist das genau die Quelle;
// in der Vorschau (Handy/Laptop) wird die ganze Bühne passend verkleinert.
function useStageFit(): { k: number; x: number; y: number } {
  const calc = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const k = Math.min(w / STAGE_W, h / STAGE_H);
    // In OBS (1920×1080) exakt 1:1 oben links – keine Mini-Skalierung durch ein
    // paar Pixel Abweichung (z. B. Scrollleiste), sonst bliebe rechts ein Streifen.
    if (Math.abs(k - 1) < 0.03) return { k: 1, x: 0, y: 0 };
    return { k, x: (w - STAGE_W * k) / 2, y: (h - STAGE_H * k) / 2 };
  };
  const [fit, setFit] = useState(calc);
  useEffect(() => {
    const on = () => setFit(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return fit;
}

function LineupBar({ m, vis, onDone }: { m: OverlayMatch; vis: (n: string) => Visual | undefined; onDone: () => void }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [run, setRun] = useState<{ from: number; to: number; dur: number } | null>(null);
  const groups = [
    { team: m.home, players: vis(m.home)?.players ?? [] },
    { team: m.away, players: vis(m.away)?.players ?? [] },
  ].filter((g) => g.players.length);
  const empty = !groups.length;

  useLayoutEffect(() => {
    if (empty) return;
    const w = rowRef.current?.scrollWidth ?? 0;
    const vw = STAGE_W;
    if (!w) return;
    setRun({ from: vw, to: -w, dur: (vw + w) / LINEUP_SPEED });
  }, [empty]);

  useEffect(() => {
    if (empty) onDone();
  }, [empty]);

  if (empty) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 30 }}
      transition={{ duration: 0.4, ease: EASE }}
      className="absolute bottom-0 inset-x-0 pb-6 pt-10 overflow-hidden"
      style={{ background: 'linear-gradient(0deg, rgba(0,0,0,.7), transparent)' }}
    >
      <motion.div
        ref={rowRef}
        className="inline-flex items-center gap-3 whitespace-nowrap"
        style={{ x: run ? undefined : '100vw' }}
        initial={false}
        animate={run ? { x: [run.from, run.to] } : undefined}
        transition={run ? { duration: run.dur, ease: 'linear' } : undefined}
        onAnimationComplete={() => run && onDone()}
      >
        {groups.map((g, gi) => (
          <span key={gi} className="inline-flex items-center gap-3 pr-10">
            <span className="inline-flex items-center gap-2 rounded-lg bg-white/15 px-3 py-1.5 shrink-0">
              <Crest name={g.team} v={vis(g.team)} size="lg" />
              <span className="font-display font-black uppercase tracking-tight text-white text-[20px]">{g.team}</span>
            </span>
            {g.players.map((p, i) => (
              <span key={i} className="inline-flex items-center gap-2 rounded-full bg-black/55 border border-white/10 pl-1 pr-4 py-1 shrink-0">
                <Photo name={p.name} url={p.imageUrl} size={38} />
                <span className="text-[18px] font-sans font-bold text-white whitespace-nowrap">{p.number ? `${p.number} ` : ''}{p.name}</span>
              </span>
            ))}
          </span>
        ))}
      </motion.div>
    </motion.div>
  );
}

// „Schiri-Cam · Live" oben rechts (cam=schiri) – roter Punkt pulsiert leicht.
function SchiriCamBadge() {
  return (
    <motion.div
      initial={{ opacity: 0, y: -16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE }}
      className="inline-flex items-center gap-3 rounded-full bg-[rgba(6,14,15,.88)] border border-white/15 pl-4 pr-5 py-2.5 shadow-[0_12px_30px_-10px_rgba(0,0,0,.9)]"
    >
      <span className="relative grid place-items-center w-4 h-4">
        <motion.span
          className="absolute inset-0 rounded-full"
          style={{ background: '#FF3B30' }}
          animate={{ scale: [1, 2.2], opacity: [0.55, 0] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }}
        />
        <motion.span
          className="relative w-3.5 h-3.5 rounded-full"
          style={{ background: '#FF3B30', boxShadow: '0 0 12px rgba(255,59,48,.8)' }}
          animate={{ opacity: [1, 0.45, 1] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
        />
      </span>
      <span className="font-display font-black uppercase tracking-[2px] text-white text-[22px] leading-none">Schiri-Cam</span>
      <span className="text-[13px] font-sans font-black uppercase tracking-[2.5px] leading-none" style={{ color: '#FF6B61' }}>Live</span>
    </motion.div>
  );
}

// Während der Wiederholung: groß „REPLAY", blinkend.
function ReplayBadge({ team, vis }: { team?: string; vis: (n: string) => Visual | undefined }) {
  const base = (team && vis(team)?.color) || ACCENT;
  return (
    <motion.div
      initial={{ opacity: 0, y: -20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      transition={{ duration: 0.4, ease: EASE }}
      className="flex flex-col items-center gap-2"
    >
      <motion.div
        animate={{ opacity: [1, 1, 0.25, 1] }}
        transition={{ duration: 1.1, times: [0, 0.45, 0.7, 1], repeat: Infinity }}
        className="inline-flex items-center gap-4 rounded-2xl bg-[rgba(6,14,15,.9)] border border-white/15 px-7 py-3 shadow-[0_18px_50px_-12px_rgba(0,0,0,.9)]"
      >
        <span className="w-4 h-4 rounded-full" style={{ background: '#FF3B30', boxShadow: '0 0 16px rgba(255,59,48,.9)' }} />
        <span className="font-display font-black uppercase text-white text-[64px] leading-none tracking-[0.18em]">Replay</span>
      </motion.div>
      {team && (
        <span className="inline-flex items-center gap-2 rounded-lg bg-[rgba(6,14,15,.85)] px-3 py-1.5">
          <span className="w-1.5 h-4 rounded-sm" style={{ background: base }} />
          <span className="text-[14px] font-sans font-black uppercase tracking-[2.5px] text-white/85">Tor {team}</span>
        </span>
      )}
    </motion.div>
  );
}

// Replay-Übergang: schneller, schräger Wisch in Vereinsfarben mit Logo in der
// Mitte. Deckt das Bild kurz ganz ab – genau dann schaltet OBS die Szene um –
// und wischt weiter nach rechts raus. Nur Verschiebungen (GPU), kein Zoom.
export interface ReplayWipeHandle {
  run: (kind: 'in' | 'out', onCovered: () => Promise<void> | void) => Promise<void>;
}

const WIPE_EASE_IN = [0.7, 0, 0.84, 0] as const;
const WIPE_EASE_OUT = [0.16, 1, 0.3, 1] as const;

const ReplayWipe = forwardRef<ReplayWipeHandle, { k: number }>(function ReplayWipe({ k }, ref) {
  const [shown, setShown] = useState(false);
  const [label, setLabel] = useState('');
  const [scope, run] = useAnimate();

  useImperativeHandle(ref, () => ({
    run: async (kind, onCovered) => {
      setLabel(kind === 'in' ? 'Replay' : '');
      run('.hl-w', { x: '-115%', skewX: -14 }, { duration: 0 });
      run('.hl-w-logo', { opacity: 0, scale: 0.92 }, { duration: 0 });
      setShown(true);
      // rein: Tafel mit türkiser Kante wischt von links über das Bild
      await Promise.all([
        run('.hl-w', { x: '0%' }, { duration: 0.38, ease: WIPE_EASE_OUT }),
        run('.hl-w-logo', { opacity: 1, scale: 1 }, { duration: 0.3, ease: WIPE_EASE_OUT, delay: 0.16 }),
      ]);
      await onCovered();
      await sleep(240);
      // raus: weiter nach rechts
      await Promise.all([
        run('.hl-w-logo', { opacity: 0, scale: 1.04 }, { duration: 0.18, ease: WIPE_EASE_IN }),
        run('.hl-w', { x: '115%' }, { duration: 0.38, ease: WIPE_EASE_IN, delay: 0.05 }),
      ]);
      setShown(false);
    },
  }));

  return (
    // Liegt AUSSERHALB der 1920×1080-Bühne und deckt das ganze Browserfenster plus
    // 2 px Überstand ab – so bleibt nie ein Streifen vom Videobild sichtbar.
    <div ref={scope} className="fixed -inset-[2px] z-50 overflow-hidden" style={{ visibility: shown ? 'visible' : 'hidden' }}>
      <div
        className="hl-w absolute -inset-y-[10%] -left-[25%] w-[150%]"
        style={{ background: 'linear-gradient(100deg, #0B2A2C 0%, #061214 55%, #03090A 100%)' }}
      >
        <span className="absolute inset-y-0 left-0 w-[34px]" style={{ background: ACCENT }} />
        <span className="absolute inset-y-0 right-0 w-[34px]" style={{ background: ACCENT }} />
        <span className="absolute inset-y-0 right-[46px] w-[8px] opacity-60" style={{ background: ACCENT }} />
        <span className="absolute inset-y-0 left-[46px] w-[8px] opacity-60" style={{ background: ACCENT }} />
      </div>
      <div className="hl-w-logo absolute inset-0 flex items-center justify-center" style={{ opacity: 0 }}>
        <div className="flex flex-col items-center justify-center gap-5" style={{ transform: k !== 1 ? `scale(${k})` : undefined }}>
        <img src="/assets/hero-league-logo.png" alt="" className="w-[560px] h-auto drop-shadow-[0_12px_40px_rgba(0,0,0,.6)]" />
        {label && <span className="font-display font-black uppercase text-white/90 text-[34px] leading-none tracking-[0.5em] pl-[0.5em]">{label}</span>}
        </div>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Dauer-Einblendungen: Hero-League-Logo + Instagram, Partner-Leiste
// ---------------------------------------------------------------------------

// Instagram-Name aus dem im Admin gepflegten Social-Link („Social Media").
// „instagram.com/heroleague" → „@heroleague". Nichts gepflegt → keine Pille.
export function useInstagramHandle(enabled: boolean): string {
  const [handle, setHandle] = useState('');
  useEffect(() => {
    if (!enabled) return;
    apiFetch<{ instagram?: string }>('/api/twitch?resource=social')
      .then((d) => {
        const raw = (d?.instagram || '').trim();
        if (!raw) return;
        const m = /instagram\.com\/([^/?#]+)/i.exec(raw);
        const name = (m ? m[1] : raw).replace(/^@/, '');
        if (name) setHandle(`@${name}`);
      })
      .catch(() => {});
  }, [enabled]);
  return handle;
}

export function BrandCorner({ instagram }: { instagram: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="flex flex-col items-end gap-2"
    >
      <img src="/assets/hero-league-logo.png" alt="Hero League" className="h-[58px] w-auto drop-shadow-[0_6px_18px_rgba(0,0,0,.8)]" />
      {instagram && (
        <span className="inline-flex items-center gap-2 rounded-full bg-[rgba(6,14,15,.82)] border border-white/15 pl-2 pr-3.5 py-1.5 shadow-[0_10px_30px_-10px_rgba(0,0,0,.9)]">
          <span className="grid place-items-center w-7 h-7 rounded-full" style={{ background: 'linear-gradient(45deg,#F58529,#DD2A7B 55%,#8134AF)' }}>
            <Instagram className="w-4 h-4 text-white" />
          </span>
          <span className="text-[17px] font-sans font-bold text-white tracking-tight">{instagram}</span>
        </span>
      )}
    </motion.div>
  );
}

// Partner – feste Reihenfolge, Logos liegen unter public/assets/partners.
// Der Hauptpartner steht IMMER sichtbar links, rechts wechseln die übrigen.
const ROTATING_PARTNERS = [
  { label: 'Bankpartner', name: 'Volksbank – Die Gestalterbank', logo: '/assets/partners/volksbank-gestalterbank.png', h: 38 },
  { label: 'Schuh- & Ausrüstungspartner', name: 'Unisport', logo: '/assets/partners/unisport.png', h: 52 },
];

export function PartnerBar() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI((n) => (n + 1) % ROTATING_PARTNERS.length), 9000);
    return () => clearInterval(id);
  }, []);
  const p = ROTATING_PARTNERS[i];
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="inline-flex items-stretch rounded-2xl overflow-hidden border border-white/15 bg-[rgba(6,14,15,.86)] shadow-[0_18px_50px_-12px_rgba(0,0,0,.9)]"
    >
      {/* Hauptpartner – dauerhaft */}
      <div className="flex items-center gap-3 pl-4 pr-5 py-3" style={{ background: 'linear-gradient(135deg, rgba(196,164,48,.22), rgba(196,164,48,.06))' }}>
        <img src="/assets/partners/dvag-mark-white.png" alt="DVAG" className="h-[54px] w-auto shrink-0" />
        <div className="leading-tight">
          <div className="text-[11px] font-sans font-black uppercase tracking-[2.5px] text-[#E2C45A]">Hauptpartner</div>
          <div className="font-sans font-extrabold text-white text-[20px] tracking-tight">Florian Hinterheller</div>
          <div className="text-[12px] font-sans font-semibold text-white/65">Deutsche Vermögensberatung</div>
        </div>
      </div>
      {/* Weitere Partner – wechseln */}
      <div className="relative flex flex-col justify-center gap-1.5 px-4 py-2.5 w-[300px] border-l border-white/10">
        <AnimatePresence mode="wait">
          <motion.div
            key={p.name}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col gap-1.5"
          >
            <span className="text-[11px] font-sans font-black uppercase tracking-[1.8px] text-white/60 whitespace-nowrap">{p.label}</span>
            <span className="grid place-items-center rounded-lg bg-white h-[60px] px-3">
              <img src={p.logo} alt={p.name} className="max-w-full w-auto object-contain" style={{ height: p.h }} />
            </span>
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Seite
// ---------------------------------------------------------------------------
type QueuedGoal = GoalInfo & { slot: 1 | 2 | null; load: Promise<boolean> };

export default function ObsOverlay() {
  const P: Params = useMemo(params, []);
  const { feld, cam, scale, pos, test, sec, gap, brand, partner, idle, nextday, moved: movedPreview, next: showNext, every } = P;
  const instagram = useInstagramHandle(brand);
  const { archive, matches, teams } = useOverlayData(!test);
  const testMatch = useTestMatch(test && !idle, sec, gap);
  const { on: replaySwitch, seconds: replaySec } = useReplaySwitch(P.replay);
  // Pegel (InputVolumeMeters, 1 << 16) nur abonnieren, wenn das Handy-Deck dran ist.
  const meterSink = useRef<ObsEventSink['current']>(null);
  const deckOn = P.replay && !!P.obsPort && !!P.deckKey;
  const { client: obs, connected: obsConnected } = useObs(P.replay ? P.obsPort : 0, P.pw, deckOn ? 1 << 16 : 0, meterSink);
  // Länge auf dem Bildschirm: so lange, bis der Ausschnitt (mit Tempo) zu Ende ist.
  const replayDur = P.rdur || Math.min(40, replaySec / P.rspeed + 0.3);
  // Die eingestellten Sekunden an beide Replay-Quellen in OBS übertragen (bei jeder
  // Änderung und nach jedem (Neu-)Verbinden). Wirkt ab dem nächsten Tor.
  const [replaySecApplied, setReplaySecApplied] = useState<number | null>(null);
  useEffect(() => {
    setReplaySecApplied(null);
    if (!P.replay || !obs || !obsConnected) return;
    let alive = true;
    Promise.all(
      [1, 2].map((n) =>
        obs.call('SetInputSettings', { inputName: `${P.rsrc} ${n}`, inputSettings: { [P.rdkey]: Math.round(replaySec * 1000) }, overlay: true })
      )
    ).then(
      () => alive && setReplaySecApplied(replaySec),
      () => alive && setReplaySecApplied(-1)
    );
    return () => {
      alive = false;
    };
  }, [P.replay, P.rsrc, P.rdkey, obs, obsConnected, replaySec]);
  // Auto-Replay läuft nur mit replay=1, Notschalter an und verbundenem OBS
  // (in der Vorschau ohne obs=… rein optisch, ohne OBS zu steuern).
  const replayMode = P.replay && replaySwitch && (P.obsPort ? obsConnected : test);

  // Transparenter Hintergrund für OBS.
  useEffect(() => {
    document.documentElement.classList.add('hl-obs');
    document.title = `Hero League · OBS Feld ${feld}${cam === 'schiri' ? ' · Schiri-Cam' : ''}`;
  }, [feld, cam]);

  const event = activeEventOf(archive);
  const teamByName = useMemo(() => new Map(teams.map((t) => [norm(t.name), t])), [teams]);

  const vis = useMemo(() => {
    return (name: string): Visual | undefined => {
      const t = teamByName.get(norm(name));
      const own = event?.rosters?.find((r) => norm(r.team) === norm(name))?.players ?? [];
      if (!t && !own.length) return undefined;
      return {
        logoUrl: t?.logoUrl,
        color: t?.logoColor ?? ACCENT,
        shortName: t?.shortName,
        players: own.length ? own : t?.spielerliste ?? [],
      };
    };
  }, [teamByName, event]);

  // Alle Spiele (alle Felder) – Testspiel-Event und Liga getrennt, damit
  // „Nächstes Spiel" das Event bevorzugen kann.
  const evAll = useMemo(() => (test ? [] : pickEventMatch(event)), [test, event]);
  const lgAll = useMemo(() => (test ? [] : pickLeagueMatches(matches, teams)), [test, matches, teams]);
  const candidates = useMemo(() => {
    if (testMatch) return [testMatch];
    if (test) return [];
    return [...evAll, ...lgAll].filter((m) => m.field === feld);
  }, [testMatch, test, evAll, lgAll, feld]);

  // Nächstes Spiel je Feld (Testspiel-Event zuerst, sonst Liga).
  const nextByField = useMemo(() => {
    const fields = [1, 2].includes(feld) ? [1, 2] : [feld];
    const res = new Map<number, OverlayMatch>();
    const tn = testNext(nextday);
    for (const f of fields) {
      const m = test ? tn.find((x) => x.field === f) ?? null : nextOnField(evAll, f) ?? nextOnField(lgAll, f);
      if (m) res.set(f, m);
    }
    return res;
  }, [test, nextday, evAll, lgAll, feld]);
  // Laufende Spiele der ANDEREN Felder (für die kleine Live-Zeile).
  const otherLive = useMemo(() => {
    const fields = ([1, 2].includes(feld) ? [1, 2] : []).filter((f) => f !== feld);
    const res: OverlayMatch[] = [];
    for (const f of fields) {
      if (test) {
        if (!idle) res.push(TEST_OTHER_LIVE(f));
        continue;
      }
      const m = [...evAll, ...lgAll]
        .filter((x) => x.field === f && x.status === 'live')
        .sort((a, b) => Date.parse(b.liveStartedAt ?? '') - Date.parse(a.liveStartedAt ?? '') || 0)[0];
      if (m) res.push(m);
    }
    return res;
  }, [test, idle, evAll, lgAll, feld]);
  const otherLiveFields = new Set(otherLive.map((m) => m.field));
  const nextOwn = nextByField.get(feld) ?? null;
  // Läuft auf dem anderen Feld gerade ein Spiel, zeigt die Live-Zeile das statt „Nächstes Spiel".
  const nextOthers = [...nextByField.entries()].filter(([f]) => f !== feld && !otherLiveFields.has(f)).map(([, m]) => m);
  const nextToday = [...nextByField.entries()].sort(([a], [b]) => a - b).map(([, m]) => m).filter((m) => !isLaterDay(m));

  // Das zuletzt angepfiffene Live-Spiel DIESES Feldes (falls aus Versehen zwei
  // gleichzeitig live sind, gewinnt das neuere – das alte wurde nur nicht abgepfiffen).
  const live =
    candidates
      .filter((m) => m.status === 'live')
      .sort((a, b) => Date.parse(b.liveStartedAt ?? '') - Date.parse(a.liveStartedAt ?? '') || 0)[0] ?? null;

  // --- Feldwechsel: Spiel von heute wurde auf ein anderes Feld verlegt --------
  const [moved, setMoved] = useState<MoveInfo | null>(null);
  const fieldSeen = useRef<Map<string, number> | null>(null);
  const moveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (test) return;
    const all = [...evAll, ...lgAll];
    if (!all.length) return;
    const seen = fieldSeen.current;
    fieldSeen.current = new Map(all.map((m) => [m.key, m.field]));
    if (!seen) return;
    const today = todayKey();
    for (const m of all) {
      const was = seen.get(m.key);
      if (was === undefined || was === m.field) continue;
      if (m.status === 'beendet' || (m.date && m.date !== today)) continue;
      if (was !== feld && m.field !== feld) continue;
      setMoved({ key: m.key, home: m.home, away: m.away, from: was, to: m.field });
      clearTimeout(moveTimer.current);
      moveTimer.current = setTimeout(() => setMoved(null), 20_000);
    }
  }, [test, evAll, lgAll, feld]);
  useEffect(() => () => clearTimeout(moveTimer.current), []);
  const moveShown: MoveInfo | null = test
    ? movedPreview
      ? (() => {
          const m = testMatch ?? nextOwn;
          return m ? { key: 'test-move', home: m.home, away: m.away, from: feld === 1 ? 2 : 1, to: feld } : null;
        })()
      : null
    : moved;

  // --- Ereignisse: Tor, Anpfiff (Aufstellung), Abpfiff (Endstand) -------------
  const [flash, setFlash] = useState<GoalInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [shownScore, setShownScore] = useState<{ home: number; away: number } | null>(null);
  // Zuletzt verarbeiteter Stand – so erscheint ein neues Tor nie schon VOR der Tor-Tafel.
  const [base, setBase] = useState<{ key: string; home: number; away: number } | null>(null);
  const [replayTeam, setReplayTeam] = useState<string | null>(null);
  const [lineup, setLineup] = useState(false);
  const [finalMatch, setFinalMatch] = useState<OverlayMatch | null>(null);
  const prev = useRef<{ key: string; home: number; away: number; scorers: number } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lineupTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const finalTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const goalSeq = useRef(0);
  const wipeRef = useRef<ReplayWipeHandle>(null);
  const queue = useRef<QueuedGoal[]>([]);
  const busyRef = useRef(false);
  const slotBusy = useRef<Record<1 | 2, boolean>>({ 1: false, 2: false });
  const lastLiveScene = useRef<string | null>(null);
  const replayActive = useRef(false);
  const deckBack = useRef<string | null>(null);
  useObsDeck({
    field: feld,
    deckKey: deckOn ? P.deckKey : '',
    meterSink,
    obs,
    connected: obsConnected,
    replayActive,
    deckBack,
  });
  const ctx = useRef({ P, obs, replayMode, replayDur });
  ctx.current = { P, obs, replayMode, replayDur };

  // `holdMs`: Mit Replay bleibt die Tor-Tafel die ganze Jubelzeit stehen und geht
  // erst unter dem Logo-Wisch weg (Zeitlimit nur als Sicherheitsnetz).
  const showGoal = useCallback((g: GoalInfo, holdMs = 4500) => {
    setShownScore({ home: g.home, away: g.away });
    setFlash(g);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), holdMs);
  }, []);

  // ---- Auto-Replay ---------------------------------------------------------
  // Ablauf je Tor: Spielstand + Tor-Animation → `rpre` s live (Jubel) →
  // Logo-Tafel fliegt rein → OBS schaltet auf „Replay 1|2" → Zoom durchs „O"
  // → REPLAY blinkt `rdur` s → Zoom zurück → OBS zurück auf die vorige Szene.
  // Die Wiederholung wird SOFORT beim Tor in die freie Replay-Quelle geladen
  // (Puffer direkt an der Kamera) – fällt währenddessen das nächste Tor, landet
  // es in der zweiten Quelle und läuft direkt danach (mit neuem Spielstand).
  const runReplay = useCallback(async (team: string, slot: 1 | 2) => {
    replayActive.current = true;
    deckBack.current = null;
    try {
      await runReplayInner(team, slot);
    } finally {
      replayActive.current = false;
      deckBack.current = null;
    }
  }, []);
  const runReplayInner = async (team: string, slot: 1 | 2) => {
    const { P: p, obs: o, replayDur: dur } = ctx.current;
    const wipe = wipeRef.current;
    if (!wipe) return;
    let back: string | null = null;
    if (o) {
      try {
        const r = await o.call('GetCurrentProgramScene');
        const cur = String(r.currentProgramSceneName ?? r.sceneName ?? '');
        back = cur.startsWith(p.rscene) ? lastLiveScene.current : cur;
        if (back) lastLiveScene.current = back;
      } catch {
        return;
      }
      if (!back) return;
    }
    let switched = !o;
    await wipe.run('in', async () => {
      setFlash(null);
      if (!o) return;
      try {
        await o.call('SetCurrentProgramScene', { sceneName: `${p.rscene} ${slot}` });
        switched = true;
      } catch {
        switched = false;
      }
    });
    if (switched) {
      setLineup(false);
      setReplayTeam(team);
      await sleep(dur * 1000);
      setReplayTeam(null);
    }
    await wipe.run('out', async () => {
      // Zurück zur Szene von VOR dem Replay – oder dorthin, wo das Handy-Deck
      // während des Replays hingeschaltet hat.
      const target = deckBack.current ?? back;
      if (!o || !switched || !target) return;
      try {
        await o.call('SetCurrentProgramScene', { sceneName: target });
        lastLiveScene.current = target;
      } catch {
        /* OBS bleibt notfalls auf der Replay-Szene – Regie schaltet von Hand */
      }
    });
  };

  const pump = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      while (queue.current.length) {
        const ev = queue.current.shift()!;
        showGoal(ev, ev.slot ? Math.max(4500, ctx.current.P.rpre * 1000 + 2500) : 4500);
        if (ev.slot) {
          await sleep(ctx.current.P.rpre * 1000);
          const loaded = await ev.load;
          if (loaded && ctx.current.replayMode) await runReplay(ev.team, ev.slot);
          slotBusy.current[ev.slot] = false;
        }
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [showGoal, runReplay]);

  const queueGoal = useCallback(
    (g: GoalInfo) => {
      const { P: p, obs: o, replayMode: rm } = ctx.current;
      let slot: 1 | 2 | null = null;
      let load: Promise<boolean> = Promise.resolve(false);
      if (rm) {
        slot = !slotBusy.current[1] ? 1 : !slotBusy.current[2] ? 2 : null;
        if (slot) {
          slotBusy.current[slot] = true;
          load = o
            ? o.call('TriggerHotkeyByName', { hotkeyName: p.rhk, contextName: `${p.rsrc} ${slot}` }).then(
                () => true,
                () => false
              )
            : Promise.resolve(true);
        }
      }
      queue.current.push({ ...g, slot, load });
      void pump();
    },
    [pump]
  );

  const dropQueued = () => {
    for (const e of queue.current) if (e.slot) slotBusy.current[e.slot] = false;
    queue.current = [];
  };

  useEffect(() => {
    const p = prev.current;
    if (!live) {
      // Gerade abgepfiffen? → Endstand kurz stehen lassen.
      if (p) {
        const ended = candidates.find((m) => m.key === p.key && m.status === 'beendet');
        if (ended) {
          setFinalMatch(ended);
          clearTimeout(finalTimer.current);
          finalTimer.current = setTimeout(() => setFinalMatch(null), 15_000);
        }
      }
      prev.current = null;
      setLineup(false);
      dropQueued();
      return;
    }
    if (!p || p.key !== live.key) {
      // Neues Live-Spiel → Aufstellung einblenden, kein altes Tor feiern.
      prev.current = { key: live.key, home: live.homeScore, away: live.awayScore, scorers: live.scorers.length };
      setBase({ key: live.key, home: live.homeScore, away: live.awayScore });
      setFinalMatch(null);
      setFlash(null);
      dropQueued();
      setLineup(true);
      clearTimeout(lineupTimer.current);
      lineupTimer.current = setTimeout(() => setLineup(false), 150_000); // Sicherheitsnetz
      return;
    }
    const newScorer = live.scorers.length > p.scorers ? live.scorers[live.scorers.length - 1] : null;
    const total = live.homeScore + live.awayScore;

    if (live.homeScore > p.home || live.awayScore > p.away) {
      const team = live.homeScore > p.home ? live.home : live.away;
      const s = newScorer && norm(newScorer.team) === norm(team) ? newScorer : null;
      queueGoal({ id: ++goalSeq.current, team, home: live.homeScore, away: live.awayScore, player: s?.player });
    } else if (total < p.home + p.away) {
      // Tor zurückgenommen → noch nicht gezeigte Tore verwerfen.
      queue.current = queue.current.filter((e) => {
        const keep = e.home + e.away <= total;
        if (!keep && e.slot) slotBusy.current[e.slot] = false;
        return keep;
      });
    } else if (newScorer) {
      // Torschütze kommt nach (Tracking) → Tor-Tafel mit Namen ergänzen.
      setFlash((g) => (g && norm(g.team) === norm(newScorer.team) ? { ...g, player: newScorer.player } : g));
    }
    prev.current = { key: live.key, home: live.homeScore, away: live.awayScore, scorers: live.scorers.length };
    setBase({ key: live.key, home: live.homeScore, away: live.awayScore });
  }, [live, candidates, queueGoal]);

  useEffect(
    () => () => {
      clearTimeout(flashTimer.current);
      clearTimeout(lineupTimer.current);
      clearTimeout(finalTimer.current);
    },
    []
  );

  const shown = live ?? finalMatch;
  // Während eines Replays (und davor angestellter Tore) zeigt das Scoreboard den
  // Stand des gerade gezeigten Tores – der neue kommt erst nach dem Replay.
  const score = live
    ? busy && shownScore
      ? shownScore
      : base && base.key === live.key
        ? base
        : { home: live.homeScore, away: live.awayScore }
    : { home: shown?.homeScore ?? 0, away: shown?.awayScore ?? 0 };
  const label = testMatch ? `Vorschau · Spieltag 4 · Feld ${feld}` : shown ? `${shown.round} · Feld ${feld}` : `Feld ${feld}`;

  // Während eines Spiels alle `every` Sekunden für 10 s „Nächstes Spiel" neben der
  // Toranzeige (erstmals 20 s nach dem Anpfiff, nicht während eines Tores).
  const [tickerOn, setTickerOn] = useState(false);
  const liveKey = live?.key ?? null;
  useEffect(() => {
    setTickerOn(false);
    if (!liveKey || !showNext) return;
    let hide: ReturnType<typeof setTimeout> | undefined;
    let iv: ReturnType<typeof setInterval> | undefined;
    const show = () => {
      setTickerOn(true);
      clearTimeout(hide);
      hide = setTimeout(() => setTickerOn(false), 10_000);
    };
    const first = setTimeout(() => {
      show();
      iv = setInterval(show, every * 1000);
    }, 20_000);
    return () => {
      clearTimeout(first);
      clearTimeout(hide);
      clearInterval(iv);
    };
  }, [liveKey, showNext, every]);

  // Ohne Live-Spiel: heute noch ein Spiel → „Nächstes Spiel", sonst „Nächster Spieltag".
  const idlePanel = (() => {
    if (!showNext) return null;
    const ownToday = nextOwn && !isLaterDay(nextOwn) ? nextOwn : null;
    const othersToday = nextOthers.filter((m) => !isLaterDay(m));
    if (ownToday || othersToday.length) return <NextUpPanel key="next-up" main={ownToday} others={othersToday} vis={vis} />;
    const later = nextOwn ?? nextOthers[0] ?? null;
    return later ? <NextDayPanel key="next-day" m={later} /> : null;
  })();

  const fit = useStageFit();
  const sc = (origin: string) => ({ transform: scale !== 1 ? `scale(${scale})` : undefined, transformOrigin: origin });

  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none select-none" style={{ background: P.bg ? '#000' : undefined }}>
    <div
      className="absolute overflow-hidden text-white font-sans"
      style={{ width: STAGE_W, height: STAGE_H, left: fit.x, top: fit.y, transform: fit.k !== 1 ? `scale(${fit.k})` : undefined, transformOrigin: 'top left' }}
    >
      {P.bg && <img src="/assets/hero-stadium.webp" alt="" className="absolute inset-0 w-full h-full object-cover" />}
      <div className="absolute inset-0" style={sc(pos === 'tr' ? 'top right' : 'top left')}>
        <div className={`absolute top-10 ${pos === 'tr' ? 'right-10 flex-row-reverse' : 'left-10'} flex items-start gap-3`}>
          <div className={`flex flex-col ${pos === 'tr' ? 'items-end' : 'items-start'} gap-2.5`}>
            {/* Toranzeige ODER (ohne Spiel) „Nächstes Spiel" / „Nächster Spieltag" */}
            <AnimatePresence mode="wait">
              {shown ? (
                <Scorebug key={shown.key} m={shown} vis={vis} label={label} final={!live} score={score} flash={live ? flash : null} />
              ) : (
                idlePanel
              )}
            </AnimatePresence>
            {/* Hinweis: Spiel wurde auf ein anderes Feld verlegt */}
            <AnimatePresence>{moveShown && <FieldMoveNotice key={`mv-${moveShown.key}-${moveShown.to}`} mv={moveShown} here={feld} vis={vis} />}</AnimatePresence>
            {/* Live-Stand des anderen Feldes (klein, ohne Tor-Animation) */}
            <AnimatePresence>
              {otherLive.map((m) => (
                <OtherFieldLive key={`ol-${m.key}`} m={m} vis={vis} />
              ))}
            </AnimatePresence>
          </div>
          <AnimatePresence>
            {live && showNext && tickerOn && !flash && !replayTeam && nextToday.length > 0 && (
              <NextTicker key="next-ticker" items={nextToday} vis={vis} side={pos} />
            )}
          </AnimatePresence>
        </div>
      </div>

      {(brand || cam === 'schiri') && (
        <div className={`absolute top-10 ${pos === 'tr' ? 'left-10 items-start' : 'right-10 items-end'} flex flex-col gap-3`} style={sc(pos === 'tr' ? 'top left' : 'top right')}>
          {cam === 'schiri' && <SchiriCamBadge />}
          {brand && <BrandCorner instagram={instagram} />}
        </div>
      )}

      {/* REPLAY – oben mittig, blinkend */}
      <div className="absolute top-10 inset-x-0 flex justify-center" style={sc('top center')}>
        <AnimatePresence>{replayTeam && <ReplayBadge key="replay" team={replayTeam} vis={vis} />}</AnimatePresence>
      </div>

      {/* Partner unten rechts – macht Platz, solange die Aufstellung durchläuft. */}
      <div className="absolute bottom-10 right-10" style={sc('bottom right')}>
        <AnimatePresence>{partner && !(lineup && live) && <PartnerBar key="partners" />}</AnimatePresence>
      </div>

      <AnimatePresence>{lineup && live && <LineupBar key={`lu-${live.key}`} m={live} vis={vis} onDone={() => setLineup(false)} />}</AnimatePresence>

      {/* Vorschau: Status von Auto-Replay/OBS (nur mit test=1) */}
      {test && P.replay && (
        <div className="absolute bottom-4 left-4 rounded-lg bg-black/70 px-3 py-1.5 text-[13px] font-sans font-bold text-white/85">
          Replay {replaySwitch ? 'an' : 'aus (Notschalter)'} · {String(replaySec).replace('.', ',')} s zurück
          {P.obsPort && obsConnected ? (replaySecApplied === -1 ? ' (in OBS NICHT gesetzt)' : replaySecApplied === replaySec ? ' (in OBS gesetzt)' : '') : ''} ·{' '}
          {P.obsPort ? (obsConnected ? `OBS verbunden (${P.obsPort})` : `OBS nicht verbunden (${P.obsPort})`) : 'nur Vorschau, ohne OBS'}
        </div>
      )}

    </div>
    <ReplayWipe ref={wipeRef} k={fit.k} />
    </div>
  );
}
