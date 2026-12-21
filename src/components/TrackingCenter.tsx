import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Sun,
  Moon,
  SlidersHorizontal,
  Radio,
  ChevronRight,
  Check,
  Shield,
  Trophy,
  Undo2,
  X,
  FlaskConical,
  FileSpreadsheet,
  Users,
  Mic,
  UserPlus,
  ArrowLeftRight,
  Trash2,
  ChevronDown,
  RotateCcw,
  IdCard,
  Camera,
  Sparkles,
  CircleDashed,
  CircleCheck,
  EyeOff,
  Crown,
} from 'lucide-react';
import FifaCard from './FifaCard';
import {
  downscaleToDataUrl,
  imageFromClipboard,
  imageFromDataTransfer,
  loadMatchPhotos,
  saveDayPhoto,
  type PhotoMap,
} from '../lib/trackPhotos';
import type {
  ActionCounts,
  EveningRoster,
  EventArchive,
  EventConfig,
  Match,
  RosterMap,
  ScoringConfig,
  CardAttrTarget,
  Season,
  StatRole,
  Team,
} from '../types';
import {
  ACTION_META,
  actionCount,
  COUPLED_ACTIONS,
  DEFAULT_SCORING,
  FIELD_GROUPS,
  KEEPER_GROUPS,
  type ActionGroup,
  type ActionMeta,
  type ActionTone,
} from '../lib/scoring';
import { emptyCounts, matchNote, normalizeCounts, playerCard, rohscore } from '../lib/rating';
import { shortDate, readable } from './ui';
import { useBackClose, goBackLayer } from '../lib/backStack';
import TrackingVideo from './TrackingVideo';
import { GAME_MINUTES } from '../lib/matchTiming';
import VoiceTrackingPanel, { type VoicePlayer } from './VoiceTrackingPanel';
import {
  fetchScoring,
  saveScoring as apiSaveScoring,
  fetchDayStats,
  fetchTrackedMatchIds,
  saveTally,
  tallyOp,
  resetTracking,
  publishDay,
  publishMatch,
  fetchLiveState,
  FEATURE_STARTING_FIVE,
  type PublishMode,
  leagueDayKey,
  eventDayKey,
  testSheet,
  exportToSheet,
  exportScoringToSheet,
  saveAttendance,
  saveEventAttendance,
  fetchTrackStatus,
  setTrackStatus,
  type TrackStatus,
  type TrackStatusMap,
  MIN_DONE_ACTIONS,
} from '../lib/stats';
import { usePolling } from '../lib/usePolling';
import TrackingDayLeaders from './TrackingDayLeaders';
import TrackingCardPeek from './TrackingCardPeek';
import { apiFetch } from '../lib/api';
import { VersionBar, VersionCompare, type VersionView } from './TrackingVersions';
import { fetchMatchVersions, adoptVersion, deleteVersion, type TrackVersion } from '../lib/stats';

// ===========================================================================
// Statistics Center — Erfassungs-Editor (Etappe 2 + 3)
// Eigene, app-artige Seite. Wertet Liga-Spieltage UND Testspielabende aus:
// Tag → Spiel → Raster. Pro Spieler jede Aktion per Klick (+1 / ▲▼ / Tastatur),
// Live-Note, Rückgängig, Entwurf → Live. Testspiele sind namensbasiert und
// bleiben vollständig von der Liga getrennt.
// ===========================================================================

interface Props {
  teams: Team[];
  matches: Match[];
  seasons: Season[];
  roster: RosterMap;
  eventArchive: EventArchive | null;
  activeSeasonId: string; // real ODER Demo – bestimmt die Tracking-Schlüssel
  demoActive?: boolean; // im Demo-Modus: kein Excel-Export
  // Spontan angelegten Spieler auch in den echten Kader aufnehmen (Event/Liga).
  onAddRosterPlayer?: (opts: { eventId: string | null; teamKey: string; name: string }) => void;
  onBack: () => void;
}

interface EditRow {
  teamId: string; // Liga: Team-ID · Testspiel: Team-Name
  teamName: string;
  playerName: string;
  role: StatRole;
  counts: ActionCounts;
  out?: boolean; // „Spielt nicht" in DIESEM Spiel – zählt nicht als Einsatz (gespeichert als role 'out')
  number?: number; // feste Trikotnummer (aus dem Kader), optional
  imageUrl?: string; // Spielerfoto aus dem Kader – damit man beim Tracken sofort weiß, wer gemeint ist
}

type RowMap = Record<string, EditRow>; // Schlüssel: `${matchId}::${teamId}::${name}`

const rowKey = (matchId: string, teamId: string, name: string) => `${matchId}::${teamId}::${name}`;
// Nur-Torwart-Zähler – wandern beim Torwart-Wechsel in einem Spiel mit zum neuen Torwart.
const KEEPER_ONLY_KEYS = ['save', 'save_top', 'gk_goal_against', 'gk_position_save', 'penalty_save'] as const;
const normName = (s: string) => s.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
const NAV_KEY = 'hl-tracking-nav'; // gemerkte Position (Spieltag/Spiel) für Seiten-Neuladen

// Reihenfolge der Spiele exakt wie im Spielplan (DB-Reihenfolge):
// Datum, Uhrzeit, ID. So steht ein Spiel im Tracker an derselben Stelle wie dort.
const cmpMatches = (a: Match, b: Match) =>
  (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '') || a.id.localeCompare(b.id);

export default function TrackingCenter({
  teams,
  matches,
  seasons,
  roster,
  eventArchive,
  activeSeasonId,
  demoActive,
  onAddRosterPlayer,
  onBack,
}: Props) {
  // --- Theme (Hell/Dunkel), pro Gerät gespeichert -------------------------
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('hl-tracking-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('hl-tracking-theme', theme);
    } catch {
      /* egal */
    }
  }, [theme]);

  const [cfg, setCfg] = useState<ScoringConfig>(DEFAULT_SCORING);
  const [scoringOpen, setScoringOpen] = useState(false);
  const [cardTuningOpen, setCardTuningOpen] = useState(false);

  // Aktive Saison (echt ODER Demo) bestimmt alle Tracking-Schlüssel → automatische
  // Trennung: Demo-Tracking landet unter der Demo-Saison-ID, nie bei echten Daten.
  const [seasonId, setSeasonId] = useState<string>(activeSeasonId || seasons[0]?.id || '');
  useEffect(() => {
    if (activeSeasonId) setSeasonId(activeSeasonId);
  }, [activeSeasonId]);

  // Lokale Kopie des Event-Archivs, damit Anwesenheits-Änderungen sofort wirken
  // (der Elternteil pollt erst mit Verzögerung nach).
  // Welche Spiele sind schon getrackt? Für den Fortschrittsbalken der Übersicht.
  // Schlüssel „<Spieltag-Schlüssel>|<Spiel-ID>": ein Spiel zählt nur für den Tag,
  // unter dem seine Daten wirklich liegen (keine Fremd-Treffer mehr durch
  // verschobene Spiele oder gleiche Testspiel-IDs anderer Events).
  const [trackedIds, setTrackedIds] = useState<Set<string>>(new Set());
  const reloadTracked = useCallback(() => {
    fetchTrackedMatchIds()
      .then((d) => setTrackedIds(new Set((d.tracked ?? []).map((t) => `${t.dayKey}|${t.matchId}`))))
      .catch(() => { /* Übersicht funktioniert auch ohne Balken */ });
  }, []);
  useEffect(() => { reloadTracked(); }, [reloadTracked]);

  const [eventArchiveLocal, setEventArchiveLocal] = useState(eventArchive);
  useEffect(() => setEventArchiveLocal(eventArchive), [eventArchive]);
  const events = useMemo(() => eventArchiveLocal?.events ?? [], [eventArchiveLocal]);

  // Auswahl: entweder ein Liga-Spieltag ODER ein Testspielabend.
  const [selectedMatchday, setSelectedMatchday] = useState<number | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  // Zurück auf der Übersicht: Fortschritt neu holen, damit der Balken sofort
  // den gerade getrackten Spieltag widerspiegelt.
  useEffect(() => {
    if (selectedMatchday === null && selectedEventId === null) reloadTracked();
  }, [selectedMatchday, selectedEventId, reloadTracked]);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const dayActive = selectedMatchday !== null || selectedEventId !== null;
  const selectedEvent = events.find((e) => e.id === selectedEventId) ?? null;

  // Zwei gestapelte Zurück-Ebenen: Spiel-Editor liegt ÜBER der Spieltag-Ansicht.
  // Ein Zurück schließt immer nur die oberste Ebene (Spiel → Spiele → Auswahl).
  // WICHTIG die Reihenfolge: Die Spieltag-Ebene MUSS zuerst registriert werden,
  // damit sie beim Wiederherstellen (beide Ebenen entstehen gleichzeitig) UNTEN
  // liegt und der Spiel-Editor oben – sonst schließt „Zurück" gleich alles.
  useBackClose(dayActive, () => {
    setSelectedMatchId(null);
    setSelectedMatchday(null);
    setSelectedEventId(null);
  });
  useBackClose(selectedMatchId !== null, () => setSelectedMatchId(null));

  // Merkt sich, ob die Wiederherstellung nach einem Neuladen bereits gelaufen ist.
  // Erst DANACH darf die Position gespeichert werden – sonst würde der erste
  // (leere) Render die gemerkte Position sofort wieder löschen, bevor sie beim
  // Neuladen gelesen werden kann.
  const restoredRef = useRef(false);

  // Position im Tracker merken (Spieltag/Spiel), damit ein Neuladen der Seite
  // NICHT zurück auf die Auswahl springt. Wird beim Verlassen wieder geleert.
  useEffect(() => {
    if (!restoredRef.current) return; // vor der Wiederherstellung nichts anfassen
    try {
      if (selectedMatchday === null && selectedEventId === null) {
        sessionStorage.removeItem(NAV_KEY);
      } else {
        sessionStorage.setItem(
          NAV_KEY,
          JSON.stringify({ md: selectedMatchday, ev: selectedEventId, mid: selectedMatchId })
        );
      }
    } catch {
      /* egal */
    }
  }, [selectedMatchday, selectedEventId, selectedMatchId]);

  const [rows, setRows] = useState<RowMap>({});
  const rowsRef = useRef<RowMap>({});
  useEffect(() => { rowsRef.current = rows; }, [rows]);

  // --- Vergleichsmodus (nur Liga-Spieltage) ---------------------------------
  // view 'official' = offizielle Daten bearbeiten (wie bisher), 'mine' = eigene
  // Vergleichs-Version (getrennt gespeichert), 'compare' = Gegenüberstellung.
  const [verInfo, setVerInfo] = useState<{ me: { key: string; name: string }; canAdopt: boolean; versions: TrackVersion[] } | null>(null);
  const [verView, setVerView] = useState<VersionView>('official');
  const [versionRows, setVersionRows] = useState<RowMap>({});
  const versionRowsRef = useRef<RowMap>({});
  useEffect(() => { versionRowsRef.current = versionRows; }, [versionRows]);
  // Wohin gehen Eingaben gerade? null = offiziell, sonst Schlüssel der EIGENEN Version.
  const editVersionRef = useRef<string | null>(null);
  const [verBusy, setVerBusy] = useState(false);
  const setTargetRows = useCallback((fn: (prev: RowMap) => RowMap) => {
    if (editVersionRef.current) setVersionRows(fn);
    else setRows(fn);
  }, []);
  const [dayMode, setDayMode] = useState<PublishMode>('off');
  const [liveMatchIds, setLiveMatchIds] = useState<Set<string>>(new Set());
  const [loadingDay, setLoadingDay] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  // Lokaler Aufstellungs-Stand (Anwesenheit/Torwart) – wird beim Speichern im
  // Tracker sofort aktualisiert; folgt sonst dem Prop.
  const [rosterState, setRosterState] = useState<RosterMap>(roster);
  // Im Tracking gesetzte Torwart-Wechsel für einzelne Spiele (`${matchId}|${teamId}` →
  // Name) – gelten sofort, auch bevor die Spiele neu geladen sind.
  const keeperOverrides = useRef<Record<string, string>>({});
  useEffect(() => setRosterState(roster), [roster]);
  // Hier im Tracker gespeicherte Abwesenheiten (je Spieltag „saison:spieltag" →
  // Team → Namen). Die Spiele (matches) kommen erst beim nächsten Laden mit den
  // neuen Abwesenden vom Server – bis dahin gilt diese lokale Liste, sonst
  // tauchen gerade abgemeldete Spieler wieder auf.
  const localAbsentRef = useRef<Record<string, Record<string, Set<string>>>>({});
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  // Aus einem Spiel geöffnet: dessen zwei Teams stehen im Anwesenheits-Panel oben.
  const [attendanceFirst, setAttendanceFirst] = useState<string[]>([]);

  const dayKey = selectedEventId
    ? eventDayKey(selectedEventId)
    : selectedMatchday !== null && seasonId
      ? leagueDayKey(seasonId, selectedMatchday)
      : '';

  // Tracking-Status je Spiel (wird getrackt / fertig) – für alle Geräte sichtbar.
  // Solange ein Tag offen ist, alle 15 s nachladen (nur im sichtbaren Tab).
  const [trackStatus, setTrackStatusMap] = useState<TrackStatusMap>({});
  // Veröffentlichungs-Stand aller Tage (live für alle / Vorschau nur Super-Admins).
  const [liveState, setLiveState] = useState<{ days: string[]; previewDays: string[] }>({ days: [], previewDays: [] });
  usePolling(
    () => {
      fetchTrackStatus().then(setTrackStatusMap).catch(() => {});
      fetchLiveState().then(setLiveState).catch(() => {});
    },
    15_000
  );
  const modeOf = useCallback(
    (key: string): PublishMode => (liveState.days.includes(key) ? 'live' : liveState.previewDays.includes(key) ? 'preview' : 'off'),
    [liveState]
  );
  const changeTrackStatus = useCallback(
    (matchId: string, status: TrackStatus | null) => {
      if (!dayKey) return;
      const k = `${dayKey}|${matchId}`;
      setTrackStatusMap((prev) => {
        const next = { ...prev };
        if (status) next[k] = { status, by: prev[k]?.by ?? '', at: new Date().toISOString() };
        else delete next[k];
        return next;
      });
      setTrackStatus(dayKey, matchId, status)
        .then(() => fetchTrackStatus().then(setTrackStatusMap))
        .catch((e) => {
          window.alert(e instanceof Error ? e.message : 'Status konnte nicht gespeichert werden.');
          fetchTrackStatus().then(setTrackStatusMap).catch(() => {});
        });
    },
    [dayKey]
  );

  const teamById = useMemo(() => {
    const m: Record<string, Team> = {};
    teams.forEach((t) => (m[t.id] = t));
    return m;
  }, [teams]);

  // Schlüssel (Team-ID oder Team-Name) → echter Verein (für Wappen + Kader).
  const resolveTeam = useCallback(
    (key: string): Team | undefined => {
      if (teamById[key]) return teamById[key];
      const n = normName(key);
      return teams.find((t) => normName(t.name) === n || normName(t.shortName) === n);
    },
    [teamById, teams]
  );

  useEffect(() => {
    let alive = true;
    fetchScoring()
      .then((c) => alive && setCfg(c))
      .catch(() => {
        /* Defaults */
      });
    return () => {
      alive = false;
    };
  }, []);

  const matchdays = useMemo(() => {
    const map = new Map<number, Match[]>();
    matches
      .filter((m) => m.seasonId === seasonId)
      .forEach((m) => {
        const arr = map.get(m.matchday) ?? [];
        arr.push(m);
        map.set(m.matchday, arr);
      });
    return [...map.entries()]
      .map(([md, ms]) => ({ matchday: md, games: ms, date: ms[0]?.date ?? '' }))
      .sort((a, b) => a.matchday - b.matchday);
  }, [matches, seasonId]);

  // Event-Spiele als Match-artige Objekte (namensbasiert).
  const eventGamesAsMatches = useCallback((ev: EventConfig): Match[] => {
    return (ev.matches || []).map(
      (em) =>
        ({
          id: em.id,
          seasonId: `event:${ev.id}`,
          matchday: em.block ?? 0,
          homeTeamId: em.home,
          awayTeamId: em.away,
          homeScore: em.homeScore,
          awayScore: em.awayScore,
          date: ev.date ?? '',
          time: em.start ?? '',
          status: em.status ?? 'geplant',
          // Anwesenheit/Torwart aus den Event-Daten mitgeben (namensbasiert),
          // damit der Tracker Abwesende ausblendet und den Torwart erkennt.
          absentees: (em.absentees ?? []).map((a) => ({ playerName: a.player, teamId: a.team })),
          goalkeepers: (em.goalkeepers ?? []).map((g) => ({ playerName: g.player, teamId: g.team })),
        }) as Match
    );
  }, []);

  const dayMatches = useMemo(() => {
    if (selectedEvent) return eventGamesAsMatches(selectedEvent);
    if (selectedMatchday !== null)
      return matches.filter((m) => m.seasonId === seasonId && m.matchday === selectedMatchday).sort(cmpMatches);
    return [];
  }, [selectedEvent, selectedMatchday, matches, seasonId, eventGamesAsMatches]);

  // Kader eines Teams für den Spieltag – NUR anwesende Spieler:
  //  • Ist eine Abend-Aufstellung gesetzt, gilt deren Anwesenheitsliste.
  //  • Zusätzlich werden für den Spieltag als abwesend markierte Spieler
  //    ausgeblendet (aus der Spiel-Verwaltung, `absent`).
  // Bei Events (kein rk) wird nicht nach Aufstellung gefiltert.
  const squadFor = useCallback(
    (key: string, rk: string | null, absent?: Set<string>, rmap?: RosterMap): { name: string; role: StatRole; number?: number; imageUrl?: string; keeperSet?: boolean }[] => {
      // Event-Modus: zuerst der EIGENE Event-Kader (namensbasiert), sonst der
      // gleichnamige Liga-Verein. So lassen sich auch reine Gastteams tracken.
      if (selectedEvent) {
        const own = selectedEvent.rosters?.find((r) => normName(r.team) === normName(key))?.players;
        const list = own && own.length ? own : resolveTeam(key)?.spielerliste ?? [];
        // Abend-Torwart aus den Event-Daten (Anwesenheit), sonst fester Kader-Torwart.
        const eveningKeeper = selectedEvent.matches
          .flatMap((m) => m.goalkeepers ?? [])
          .find((g) => normName(g.team) === normName(key))?.player;
        const club = resolveTeam(key)?.spielerliste ?? [];
        const here = list.filter((p) => p.name).filter((p) => !absent || !absent.has(p.name));
        // Ohne Abend-Torwart: nur der ERSTE markierte Torwart steht im Tor (ein
        // Team kann mehrere Torhüter haben, im Spiel aber nur einen).
        const keeperName = eveningKeeper ?? here.find((p) => p.goalkeeper)?.name;
        return here
          .map((p) => {
            // Event-Kader hat oft kein Foto – dann das des gleichnamigen Vereinsspielers nehmen.
            const fromClub = club.find((c) => normName(c.name) === normName(p.name));
            return {
              name: p.name,
              role: (p.name === keeperName ? 'keeper' : 'field') as StatRole,
              keeperSet: !!eveningKeeper,
              number: (p as { number?: number }).number ?? fromClub?.number,
              imageUrl: (p as { imageUrl?: string }).imageUrl || fromClub?.imageUrl,
            };
          });
      }
      const team = resolveTeam(key);
      if (!team) return [];
      const rt = rk ? (rmap ?? rosterState)[rk]?.teams?.[team.id] : undefined;
      const present = rt?.present;
      const here = (team.spielerliste || [])
        // Gespeicherte Anwesenheit gilt – aber wer erst NACH dem Speichern in den
        // Kader kam (weder „da" noch als abwesend eingetragen), wird gezeigt.
        .filter((p) => (present && present.length ? present.includes(p.name) || !absent?.has(p.name) : true))
        .filter((p) => !absent || !absent.has(p.name));
      // Abend-Torwart; sonst der ERSTE markierte Torwart, der da ist (ein Team kann
      // mehrere Torhüter haben, im Spiel steht aber nur einer im Tor).
      const keeper = rt?.goalkeeper ?? here.find((p) => p.goalkeeper)?.name;
      return here
        .map((p) => ({
          name: p.name,
          role: p.name === keeper ? ('keeper' as StatRole) : ('field' as StatRole),
          number: p.number,
          imageUrl: p.imageUrl,
          keeperSet: !!rt?.goalkeeper,
        }));
    },
    [resolveTeam, rosterState, selectedEvent]
  );

  // Zeilen für einen Tag bauen (Liga oder Event) und gespeicherte Zähler laden.
  const buildRows = useCallback(
    async (key: string, games: Match[], rk: string | null, rmap?: RosterMap) => {
      setLoadingDay(true);
      try {
        const { rows: saved, live, preview, liveMatchIds: liveIds } = await fetchDayStats(key);
        setLiveMatchIds(new Set(liveIds ?? []));
        const savedMap: Record<string, { role: string; counts: ActionCounts; out: boolean }> = {};
        saved.forEach((r) => {
          savedMap[rowKey(r.matchId, r.teamId, r.playerName)] = {
            role: r.role === 'out' ? 'field' : r.role,
            counts: normalizeCounts(r.counts),
            out: r.role === 'out',
          };
        });
        // Für den Spieltag als abwesend markierte Spieler je Team (Union über alle
        // Spiele des Tages) – so wirkt ein „Rausnehmen" im Backend spieltagsweit.
        const absentByTeam: Record<string, Set<string>> = {};
        games.forEach((m) => {
          (m.absentees || []).forEach((a) => {
            (absentByTeam[a.teamId] ??= new Set<string>()).add(a.playerName);
          });
        });
        const localAbsent = rk ? localAbsentRef.current[rk] : undefined;
        if (localAbsent) for (const [tid, set] of Object.entries(localAbsent)) absentByTeam[tid] = new Set(set);

        const next: RowMap = {};
        games.forEach((m) => {
          ([m.homeTeamId, m.awayTeamId] as const).forEach((tid) => {
            const teamName = resolveTeam(tid)?.name ?? tid;
            const squad = squadFor(tid, rk, absentByTeam[tid], rmap);
            // Ist für den Abend ein Torwart bestimmt (Anwesenheit/Torwart oder
            // Schiedsrichter-Modus), gilt DIESE Zuordnung – auch für bereits
            // getrackte Spieler. Der feste Torwart-Haken im Kader ist nur eine
            // Vorauswahl: Er überschreibt NIE eine im Tracker gesetzte Rolle
            // (sonst landet z. B. ein Torwart, der an dem Abend auf dem Feld
            // stand, nach dem Neuladen wieder im Tor).
            const teamHasKeeper = squad.some((p) => p.role === 'keeper' && p.keeperSet);
            // Ausnahme für EIN Spiel: Steht bei diesem Spiel ein anderer Torwart
            // als der Abend-Torwart (im Tracking per „Ins Tor" gesetzt, oder vom
            // Schiri beim Ergebnis eingetragen), gilt in DIESEM Spiel er.
            // (Nur Liga – beim Speichern der Anwesenheit wird der Abend-Torwart
            // wieder auf alle Spiele übertragen.)
            const eveningGk = squad.find((p) => p.role === 'keeper' && p.keeperSet)?.name;
            const matchGk = rk
              ? keeperOverrides.current[`${m.id}|${tid}`] ?? (m.goalkeepers ?? []).find((g) => g.teamId === tid)?.playerName
              : undefined;
            const gameGk = eveningGk && matchGk && matchGk !== eveningGk && squad.some((p) => p.name === matchGk) ? matchGk : null;
            squad.forEach((pl) => {
              const k = rowKey(m.id, tid, pl.name);
              const sv = savedMap[k];
              const fixedRole: StatRole = gameGk ? (pl.name === gameGk ? 'keeper' : 'field') : pl.role;
              const role: StatRole = teamHasKeeper ? fixedRole : (sv?.role as StatRole) || pl.role;
              next[k] = { teamId: tid, teamName, playerName: pl.name, role, counts: sv?.counts ?? emptyCounts(), out: sv?.out || undefined, number: pl.number, imageUrl: pl.imageUrl };
              // Korrigierte Rolle (Torwart-Zuordnung) auch in der DB festschreiben,
              // damit Auswertung/Export sie nutzen – nur bei echter Abweichung.
              // („Spielt nicht" bleibt dabei unangetastet.)
              if (sv && !sv.out && sv.role !== role) {
                saveTally({ dayKey: key, matchId: m.id, teamId: tid, playerName: pl.name, role, counts: sv.counts }).catch(() => {});
              }
            });
          });
        });

        // Sicherheitsnetz: bereits getrackte Spieler immer sichtbar lassen,
        // auch wenn sie inzwischen als abwesend markiert wurden (keine Daten „verstecken").
        const dayGameIds = new Set(games.map((g) => g.id));
        saved.forEach((r) => {
          if (!dayGameIds.has(r.matchId)) return;
          const k = rowKey(r.matchId, r.teamId, r.playerName);
          if (next[k]) return;
          next[k] = {
            teamId: r.teamId,
            teamName: resolveTeam(r.teamId)?.name ?? r.teamId,
            playerName: r.playerName,
            role: r.role === 'keeper' ? 'keeper' : 'field',
            counts: normalizeCounts(r.counts),
            out: r.role === 'out' || undefined,
          };
        });
        setRows(next);
        setDayMode(live ? 'live' : preview ? 'preview' : 'off');
      } catch {
        setRows({});
        setDayMode('off');
      } finally {
        setLoadingDay(false);
      }
    },
    [resolveTeam, squadFor]
  );

  const openMatchday = useCallback(
    (md: number) => {
      setSelectedEventId(null);
      setSelectedMatchday(md);
      setSelectedMatchId(null);
      const games = matches.filter((m) => m.seasonId === seasonId && m.matchday === md).sort(cmpMatches);
      buildRows(leagueDayKey(seasonId, md), games, `${seasonId}:${md}`);
    },
    [matches, seasonId, buildRows]
  );

  const openEvent = useCallback(
    (ev: EventConfig) => {
      setSelectedMatchday(null);
      setSelectedEventId(ev.id);
      setSelectedMatchId(null);
      buildRows(eventDayKey(ev.id), eventGamesAsMatches(ev), null);
    },
    [buildRows, eventGamesAsMatches]
  );

  // Nach einem Neuladen die zuletzt offene Position wiederherstellen (Spieltag →
  // ggf. Spiel). Läuft genau EINMAL, sobald die Grunddaten geladen sind. So
  // landet man nach „Aktualisieren" wieder dort, wo man war – nicht auf der Auswahl.
  useEffect(() => {
    if (restoredRef.current) return;
    if (matches.length === 0 && events.length === 0) return; // erst mit Daten
    let saved: { md?: number | null; ev?: string | null; mid?: string | null } | null = null;
    try {
      const raw = sessionStorage.getItem(NAV_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch {
      saved = null;
    }
    restoredRef.current = true;
    if (!saved) return;
    if (saved.ev) {
      const ev = events.find((e) => e.id === saved!.ev);
      if (!ev) return;
      openEvent(ev);
      if (saved.mid && (ev.matches || []).some((m) => m.id === saved!.mid)) setSelectedMatchId(saved.mid);
      return;
    }
    if (saved.md != null && matches.some((m) => m.seasonId === seasonId && m.matchday === saved!.md)) {
      openMatchday(saved.md);
      if (saved.mid && matches.some((m) => m.id === saved!.mid)) setSelectedMatchId(saved.mid);
    }
  }, [matches, events, seasonId, openMatchday, openEvent]);

  // --- Speichern (debounced je Zeile) -------------------------------------
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pending = useRef<Set<string>>(new Set());

  const flushRow = useCallback(
    async (k: string, row: EditRow, matchId: string, version: string | null = null) => {
      const pk = `${version ?? ''}|${k}`;
      pending.current.add(pk);
      setSaveState('saving');
      try {
        await saveTally({
          dayKey,
          matchId,
          teamId: row.teamId,
          playerName: row.playerName,
          role: row.out ? 'out' : row.role,
          counts: row.counts,
          version,
        });
      } catch {
        /* stiller Fehler – nächste Änderung versucht es erneut */
      } finally {
        pending.current.delete(pk);
        if (pending.current.size === 0) {
          setSaveState('saved');
          setTimeout(() => setSaveState((s) => (s === 'saved' ? 'idle' : s)), 1200);
        }
      }
    },
    [dayKey]
  );

  const scheduleSave = useCallback(
    (k: string, row: EditRow, matchId: string) => {
      // Ziel (offiziell / eigene Version) beim Planen festhalten – ein späterer
      // Wechsel der Ansicht darf eine geplante Speicherung nicht umleiten.
      const version = editVersionRef.current;
      const tk = `${version ?? ''}|${k}`;
      if (timers.current[tk]) clearTimeout(timers.current[tk]);
      timers.current[tk] = setTimeout(() => flushRow(k, row, matchId, version), 650);
    },
    [flushRow]
  );

  // „Rückgängig"-Verlauf – jeder Eintrag merkt sich SEIN Spiel. Früher wurde die
  // letzte Aktion (evtl. aus einem anderen Spiel) auf das gerade offene Spiel
  // gebucht und legte dort Geister-Daten an.
  const undoStack = useRef<{ k: string; matchId: string; action: keyof ActionCounts; delta: number; v: string | null }[]>([]);
  const [undoCount, setUndoCount] = useState(0);

  const applyDelta = useCallback(
    (k: string, matchId: string, action: keyof ActionCounts, delta: number, track = true) => {
      // Gekoppelte Aktion (Assist/Schlüsselpass ⇒ erfolgreicher Pass): dieselbe
      // Änderung mitführen. Gilt für Klick UND Sprechen, da beide hier durchlaufen.
      const coupled = COUPLED_ACTIONS[action] as keyof ActionCounts | undefined;
      setTargetRows((prev) => {
        const row = prev[k];
        if (!row) return prev;
        const cur = row.counts[action] || 0;
        const nextVal = Math.max(0, Math.min(999, cur + delta));
        if (nextVal === cur) return prev;
        const counts = { ...row.counts, [action]: nextVal };
        if (coupled) {
          const cc = counts[coupled] || 0;
          counts[coupled] = Math.max(0, Math.min(999, cc + delta));
        }
        const updated: EditRow = { ...row, counts };
        scheduleSave(k, updated, matchId);
        return { ...prev, [k]: updated };
      });
      if (track) {
        undoStack.current.push({ k, matchId, action, delta, v: editVersionRef.current });
        setUndoCount(undoStack.current.length);
      }
    },
    [scheduleSave, setTargetRows]
  );

  const undo = useCallback(
    (matchId: string) => {
      // Nur die letzte Aktion DIESES Spiels zurücknehmen – gebucht auf ihr Spiel.
      let idx = -1;
      for (let i = undoStack.current.length - 1; i >= 0; i--) {
        if (undoStack.current[i].matchId === matchId && undoStack.current[i].v === editVersionRef.current) {
          idx = i;
          break;
        }
      }
      if (idx < 0) return;
      const [last] = undoStack.current.splice(idx, 1);
      setUndoCount(undoStack.current.length);
      applyDelta(last.k, last.matchId, last.action, -last.delta, false);
    },
    [applyDelta]
  );

  const setRole = useCallback(
    (k: string, matchId: string, role: StatRole) => {
      setTargetRows((prev) => {
        const row = prev[k];
        if (!row) return prev;
        const updated = { ...row, role };
        scheduleSave(k, updated, matchId);
        return { ...prev, [k]: updated };
      });
    },
    [scheduleSave, setTargetRows]
  );

  // Torwart für EIN Spiel wechseln (z. B. Feldspieler stand heute in diesem Spiel
  // im Tor): Er wird Torwart, der bisherige Torwart dieses Spiels Feldspieler.
  // Die Nur-Torwart-Zähler (Paraden, Gegentore, Standparaden …) wandern mit zum
  // neuen Torwart – alle anderen Aktionen bleiben, wo sie sind. Bei Liga-Spielen
  // wird der Torwart zusätzlich am Spiel gespeichert, damit es beim Neuladen bleibt.
  const makeKeeper = useCallback(
    (matchId: string, teamId: string, name: string) => {
      const prefix = `${matchId}::${teamId}::`;
      const kNew = rowKey(matchId, teamId, name);
      setTargetRows((prev) => {
        const cur = prev[kNew];
        if (!cur) return prev;
        const next = { ...prev };
        const counts = { ...cur.counts };
        for (const [k, r] of Object.entries(prev)) {
          if (!k.startsWith(prefix) || k === kNew || r.role !== 'keeper') continue;
          const oc = { ...r.counts };
          for (const a of KEEPER_ONLY_KEYS) {
            counts[a] = (counts[a] || 0) + (oc[a] || 0);
            oc[a] = 0;
          }
          const upd: EditRow = { ...r, role: 'field', counts: oc };
          next[k] = upd;
          scheduleSave(k, upd, matchId);
        }
        const updNew: EditRow = { ...cur, role: 'keeper', counts, out: undefined };
        next[kNew] = updNew;
        scheduleSave(kNew, updNew, matchId);
        return next;
      });
      if (!selectedEvent && !editVersionRef.current) {
        keeperOverrides.current[`${matchId}|${teamId}`] = name;
        const m = dayMatches.find((x) => x.id === matchId);
        const goalkeepers = [...(m?.goalkeepers ?? []).filter((g) => g.teamId !== teamId), { playerName: name, teamId }];
        apiFetch(`/api/matches/${encodeURIComponent(matchId)}`, { method: 'PUT', body: JSON.stringify({ goalkeepers }) }).catch(() =>
          window.alert('Torwart konnte am Spiel nicht gespeichert werden – bitte später nochmal „Ins Tor" drücken.')
        );
      }
    },
    [scheduleSave, setTargetRows, selectedEvent, dayMatches]
  );

  // „Spielt nicht" für EIN Spiel an/aus (z. B. setzt jemand am Abend Spiele aus).
  const setOut = useCallback(
    (k: string, matchId: string, out: boolean) => {
      setTargetRows((prev) => {
        const row = prev[k];
        if (!row) return prev;
        const updated = { ...row, out: out || undefined };
        scheduleSave(k, updated, matchId);
        return { ...prev, [k]: updated };
      });
    },
    [scheduleSave, setTargetRows]
  );

  // Spontan einen Spieler zu einem Spiel hinzufügen (Name kommt oft erst später,
  // z.B. „Weißer Schuh"). Zeile sofort anlegen + leer speichern, damit sie auch
  // nach einem Neuladen bleibt. Bereits vorhandene Namen werden nicht überschrieben.
  const addPlayerRow = useCallback(
    (matchId: string, teamId: string, rawName: string) => {
      const name = rawName.trim();
      if (!name) return;
      const k = rowKey(matchId, teamId, name);
      const version = editVersionRef.current;
      if ((version ? versionRowsRef.current : rowsRef.current)[k]) return; // gibt es schon – nichts überschreiben
      const teamName = resolveTeam(teamId)?.name ?? teamId;
      const updated: EditRow = { teamId, teamName, playerName: name, role: 'field', counts: emptyCounts() };
      setTargetRows((prev) => (prev[k] ? prev : { ...prev, [k]: updated }));
      saveTally({ dayKey, matchId, teamId, playerName: name, role: 'field', counts: emptyCounts(), version }).catch(() => {});
      // Auch in den echten Kader aufnehmen (öffentlicher Kader/Schiri/Tracking bleiben synchron).
      onAddRosterPlayer?.({ eventId: selectedEventId, teamKey: teamId, name });
    },
    [dayKey, resolveTeam, onAddRosterPlayer, selectedEventId, setTargetRows]
  );

  // Den aktuell offenen Tag neu aus der DB laden (nach einer Umbuchung).
  const reloadDay = useCallback(async () => {
    if (selectedEvent) {
      await buildRows(eventDayKey(selectedEvent.id), eventGamesAsMatches(selectedEvent), null);
    } else if (selectedMatchday !== null && seasonId) {
      const games = matches.filter((m) => m.seasonId === seasonId && m.matchday === selectedMatchday).sort(cmpMatches);
      await buildRows(leagueDayKey(seasonId, selectedMatchday), games, `${seasonId}:${selectedMatchday}`);
    }
  }, [selectedEvent, selectedMatchday, seasonId, matches, buildRows, eventGamesAsMatches]);

  // Getrackte Daten komplett zurücksetzen (ein Spiel bzw. der ganze Tag).
  const [resetBusy, setResetBusy] = useState(false);
  const resetData = useCallback(
    async (ids: string[], wholeDay: boolean) => {
      if (!dayKey) return;
      setResetBusy(true);
      try {
        await resetTracking(dayKey, ids, wholeDay);
        // Rückgängig-Verlauf dieser Spiele verwerfen (Werte sind ja weg).
        const drop = new Set(wholeDay ? dayMatches.map((m) => m.id).concat(ids) : ids);
        undoStack.current = undoStack.current.filter((e) => !drop.has(e.matchId));
        setUndoCount(undoStack.current.length);
        await reloadDay();
        reloadTracked();
      } catch (err) {
        window.alert(err instanceof Error ? err.message : 'Zurücksetzen fehlgeschlagen.');
      } finally {
        setResetBusy(false);
      }
    },
    [dayKey, dayMatches, reloadDay, reloadTracked]
  );

  // Raster der EIGENEN Version: gleiche Spieler wie im offiziellen Raster dieses
  // Spiels, aber mit den Werten aus der eigenen Version (leer, wenn neu).
  const buildMineRows = useCallback(
    (info: { me: { key: string }; versions: TrackVersion[] }, matchId: string): RowMap => {
      const mine = info.versions.find((v) => v.key === info.me.key);
      const saved = new Map((mine?.rows ?? []).map((r) => [rowKey(r.matchId, r.teamId, r.playerName), r]));
      const next: RowMap = {};
      for (const [k, r] of Object.entries(rowsRef.current)) {
        if (!k.startsWith(`${matchId}::`)) continue;
        const sv = saved.get(k);
        next[k] = {
          ...r,
          role: sv ? (sv.role === 'keeper' ? 'keeper' : sv.role === 'out' ? r.role : 'field') : r.role,
          counts: sv ? normalizeCounts(sv.counts) : emptyCounts(),
          out: sv?.role === 'out' || undefined,
        };
      }
      for (const [k, sv] of saved) {
        if (next[k]) continue;
        next[k] = {
          teamId: sv.teamId,
          teamName: resolveTeam(sv.teamId)?.name ?? sv.teamId,
          playerName: sv.playerName,
          role: sv.role === 'keeper' ? 'keeper' : 'field',
          counts: normalizeCounts(sv.counts),
          out: sv.role === 'out' || undefined,
        };
      }
      return next;
    },
    [resolveTeam]
  );

  // Getrackte Daten umbuchen: zusammenführen (from→to), tauschen (from⇄to) oder
  // löschen (from). `wholeDay` wendet es auf alle Spiele des Tages an, sonst nur
  // auf das aktuell offene Spiel. Danach frisch aus der DB laden.
  const [reassignBusy, setReassignBusy] = useState(false);
  const reassignPlayers = useCallback(
    async (teamId: string, from: string, to: string | undefined, op: 'merge' | 'swap' | 'delete', wholeDay: boolean) => {
      const ids = wholeDay ? dayMatches.map((m) => m.id) : selectedMatchId ? [selectedMatchId] : [];
      if (ids.length === 0) return;
      // Laufende Debounce-Speicherungen abbrechen – sonst überschreiben sie die Umbuchung.
      Object.values(timers.current).forEach((t) => clearTimeout(t));
      timers.current = {};
      pending.current.clear();
      setReassignBusy(true);
      try {
        const version = editVersionRef.current;
        await tallyOp({ dayKey, matchIds: ids, teamId, op, from, to, version });
        // Undo-Verlauf verwerfen – er zeigt evtl. auf jetzt umgebuchte Zeilen.
        undoStack.current = [];
        setUndoCount(0);
        if (version && selectedMatchId) {
          const info = await fetchMatchVersions(selectedMatchId);
          setVerInfo(info);
          setVersionRows(buildMineRows(info, selectedMatchId));
        } else await reloadDay();
      } catch {
        /* still – der Nutzer kann es erneut versuchen */
      } finally {
        setReassignBusy(false);
      }
    },
    [dayKey, dayMatches, selectedMatchId, reloadDay, buildMineRows]
  );

  // Vergleichsmodus: Versionen des offenen Liga-Spiels laden; beim Spielwechsel
  // immer zurück auf „offiziell" (Eingaben gehen dann wieder in die offiziellen Daten).
  const isLeagueMatch = !!selectedMatchId && !selectedEvent && !demoActive;
  useEffect(() => {
    editVersionRef.current = null;
    setVerView('official');
    setVerInfo(null);
    setVersionRows({});
    if (!isLeagueMatch || !selectedMatchId) return;
    let alive = true;
    fetchMatchVersions(selectedMatchId)
      .then((info) => alive && setVerInfo(info))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [selectedMatchId, isLeagueMatch]);

  const changeVersionView = useCallback(
    async (v: VersionView) => {
      if (!selectedMatchId) return;
      undoStack.current = [];
      setUndoCount(0);
      setVerBusy(true);
      try {
        // Kurz warten, bis geplante Speicherungen (650 ms) raus sind – sonst fehlen
        // die letzten Eingaben im Vergleich.
        await new Promise((r) => setTimeout(r, 800));
        const info = await fetchMatchVersions(selectedMatchId);
        setVerInfo(info);
        if (v === 'mine') {
          setVersionRows(buildMineRows(info, selectedMatchId));
          editVersionRef.current = info.me.key;
        } else {
          editVersionRef.current = null;
        }
        setVerView(v);
      } catch (err) {
        window.alert(err instanceof Error ? err.message : 'Versionen konnten nicht geladen werden.');
      } finally {
        setVerBusy(false);
      }
    },
    [selectedMatchId, buildMineRows]
  );

  const adoptVersionFor = useCallback(
    async (key: string, label: string) => {
      if (!selectedMatchId) return;
      if (!window.confirm(`„${label}" als OFFIZIELLE Daten dieses Spiels übernehmen?\n\nDie bisherigen offiziellen Werte werden nicht gelöscht, sondern als Sicherung aufgehoben.`)) return;
      setVerBusy(true);
      try {
        await adoptVersion(selectedMatchId, key);
        editVersionRef.current = null;
        await reloadDay();
        reloadTracked();
        setVerInfo(await fetchMatchVersions(selectedMatchId));
        setVerView('official');
      } catch (err) {
        window.alert(err instanceof Error ? err.message : 'Übernehmen fehlgeschlagen.');
      } finally {
        setVerBusy(false);
      }
    },
    [selectedMatchId, reloadDay, reloadTracked]
  );

  const deleteVersionFor = useCallback(
    async (key: string, label: string) => {
      if (!selectedMatchId) return;
      if (!window.confirm(`Version „${label}" für dieses Spiel löschen? Die offiziellen Daten bleiben unverändert.`)) return;
      setVerBusy(true);
      try {
        await deleteVersion(selectedMatchId, key);
        const info = await fetchMatchVersions(selectedMatchId);
        setVerInfo(info);
        if (key === info.me.key) {
          editVersionRef.current = null;
          setVersionRows({});
        }
        if (info.versions.length === 0 || key === info.me.key) setVerView('official');
      } catch (err) {
        window.alert(err instanceof Error ? err.message : 'Löschen fehlgeschlagen.');
      } finally {
        setVerBusy(false);
      }
    },
    [selectedMatchId]
  );

  // Spieltag/Testspiel veröffentlichen: für alle · nur Super-Admins · verstecken.
  const setPublish = useCallback(
    async (key: string, mode: PublishMode) => {
      if (!key) return;
      const ask = key === FEATURE_STARTING_FIVE ? 'First + Second Team (Startseite und Bestenlisten) jetzt für ALLE freischalten?' : 'Stats dieses Tages jetzt für ALLE auf der Website live schalten?';
      if (mode === 'live' && !window.confirm(ask)) return;
      const prevState = liveState;
      const prevMode = dayMode;
      setLiveState((cur) => ({
        days: mode === 'live' ? [...cur.days.filter((d) => d !== key), key] : cur.days.filter((d) => d !== key),
        previewDays: mode === 'preview' ? [...cur.previewDays.filter((d) => d !== key), key] : cur.previewDays.filter((d) => d !== key),
      }));
      if (key === dayKey) setDayMode(mode);
      try {
        const r = await publishDay(key, mode);
        setLiveState({ days: r.days ?? [], previewDays: r.previewDays ?? [] });
      } catch (e) {
        setLiveState(prevState);
        if (key === dayKey) setDayMode(prevMode);
        window.alert(e instanceof Error ? e.message : 'Konnte nicht gespeichert werden.');
      }
    },
    [liveState, dayMode, dayKey]
  );

  // Ein einzelnes Spiel live schalten/verstecken – unabhängig vom ganzen Tag/Event.
  const toggleMatchLive = useCallback(async (matchId: string) => {
    const next = !liveMatchIds.has(matchId);
    setLiveMatchIds((prev) => {
      const s = new Set(prev);
      if (next) s.add(matchId);
      else s.delete(matchId);
      return s;
    });
    try {
      await publishMatch(matchId, next);
    } catch {
      setLiveMatchIds((prev) => {
        const s = new Set(prev);
        if (next) s.delete(matchId);
        else s.add(matchId);
        return s;
      });
    }
  }, [liveMatchIds]);

  const saveScoring = useCallback(async (c: ScoringConfig) => {
    setCfg(c);
    try {
      await apiSaveScoring(c);
    } catch {
      /* still */
    }
  }, []);

  const [sheetTesting, setSheetTesting] = useState(false);
  const runSheetTest = useCallback(async () => {
    setSheetTesting(true);
    try {
      const info = await testSheet();
      window.alert(`✅ Verbunden mit „${info.title}".\n\nBlätter: ${info.sheets.join(', ')}`);
    } catch (e) {
      window.alert('❌ ' + (e instanceof Error ? e.message : 'Verbindung fehlgeschlagen'));
    } finally {
      setSheetTesting(false);
    }
  }, []);

  const [exporting, setExporting] = useState(false);
  const runExport = useCallback(async () => {
    if (!dayKey || selectedEventId) return;
    if (!window.confirm('Die getrackten Werte dieses Spieltags in das Google Sheet („Match-Tracking") kopieren?')) return;
    setExporting(true);
    try {
      const r = await exportToSheet(dayKey);
      let msg = `✅ In Excel kopiert.\n\nSpiele: ${r.matches}\nSpieler: ${r.players} (davon ${r.placedNew} neu ins Sheet eingetragen)\nGesetzte Werte: ${r.written}`;
      if (r.unmatched?.length) {
        msg += `\n\n⚠️ Nicht zugeordnet (${r.unmatched.length}):\n- ` + r.unmatched.slice(0, 12).join('\n- ');
        if (r.unmatched.length > 12) msg += `\n- … und ${r.unmatched.length - 12} weitere`;
      }
      window.alert(msg);
    } catch (e) {
      window.alert('❌ ' + (e instanceof Error ? e.message : 'Kopieren fehlgeschlagen'));
    } finally {
      setExporting(false);
    }
  }, [dayKey, selectedEventId]);

  // Teams des aktuell gewählten Spieltags (für die Anwesenheit).
  const dayTeamIds = useMemo(() => {
    const s = new Set<string>();
    dayMatches.forEach((m) => {
      s.add(m.homeTeamId);
      s.add(m.awayTeamId);
    });
    return [...s];
  }, [dayMatches]);

  // Als abwesend eingetragene Spieler je Team (Union über die Spiele des Tages) –
  // damit das Anwesenheits-Panel neu hinzugefügte Kaderspieler als „da" vorbelegt.
  const dayAbsentByTeam = (rk: string) => {
    const out: Record<string, Set<string>> = {};
    dayMatches.forEach((m) => (m.absentees || []).forEach((a) => (out[a.teamId] ??= new Set<string>()).add(a.playerName)));
    const local = localAbsentRef.current[rk];
    if (local) for (const [tid, set] of Object.entries(local)) out[tid] = new Set(set);
    return out;
  };

  // Anwesenheit/Torwart für den Spieltag speichern und Raster neu aufbauen.
  const applyAttendance = useCallback(
    async (teams: EveningRoster['teams'], minutes: number) => {
      if (selectedMatchday === null || !seasonId) return;
      const rk = `${seasonId}:${selectedMatchday}`;
      const nextRoster: RosterMap = { ...rosterState, [rk]: { minutes, teams } };
      setRosterState(nextRoster);
      setAttendanceOpen(false);
      // Abwesende = Kader minus „da" (wie der Server es in die Spiele schreibt).
      const local: Record<string, Set<string>> = { ...localAbsentRef.current[rk] };
      Object.entries(teams).forEach(([tid, t]) => {
        const present = new Set(t.present);
        local[tid] = new Set((resolveTeam(tid)?.spielerliste ?? []).map((p) => p.name).filter((n) => !present.has(n)));
      });
      localAbsentRef.current[rk] = local;
      try {
        await saveAttendance(seasonId, selectedMatchday, minutes, teams);
      } catch {
        /* lokal ist es schon aktualisiert */
      }
      const games = matches.filter((m) => m.seasonId === seasonId && m.matchday === selectedMatchday).sort(cmpMatches);
      buildRows(leagueDayKey(seasonId, selectedMatchday), games, rk, nextRoster);
    },
    [selectedMatchday, seasonId, rosterState, matches, buildRows, resolveTeam]
  );

  // --- Anwesenheit für Testspiele (wie „Wer ist heute da?" bei der Liga) ------
  // Synthetisches Team je Event-Teamname (Event-Kader), damit das bestehende
  // Anwesenheits-Panel 1:1 wiederverwendet werden kann.
  const eventResolveTeam = useCallback(
    (name: string): Team | undefined => {
      if (!selectedEvent) return undefined;
      const league = teams.find((t) => normName(t.name) === normName(name));
      const own = selectedEvent.rosters?.find((r) => normName(r.team) === normName(name))?.players;
      const spielerliste = own && own.length ? own : league?.spielerliste ?? [];
      return {
        id: name,
        name,
        shortName: league?.shortName || name,
        logoColor: league?.logoColor || '#E6238E',
        logoIcon: league?.logoIcon || '⚽',
        logoUrl: league?.logoUrl,
        spielerliste,
      };
    },
    [selectedEvent, teams]
  );

  const eventAttendanceRk = 'event-attendance';
  const eventAttendanceRoster = useMemo<RosterMap>(() => {
    if (!selectedEvent) return {};
    const teamsMap: EveningRoster['teams'] = {};
    for (const name of selectedEvent.teams) {
      const roster = (eventResolveTeam(name)?.spielerliste ?? []).map((p) => p.name).filter(Boolean);
      const absent = new Set(
        selectedEvent.matches.flatMap((m) => m.absentees ?? []).filter((a) => normName(a.team) === normName(name)).map((a) => a.player)
      );
      const present = roster.filter((n) => !absent.has(n));
      const keeper = selectedEvent.matches.flatMap((m) => m.goalkeepers ?? []).find((g) => normName(g.team) === normName(name))?.player;
      teamsMap[name] = { present, ...(keeper ? { goalkeeper: keeper } : {}) };
    }
    return { [eventAttendanceRk]: { minutes: GAME_MINUTES, teams: teamsMap } };
  }, [selectedEvent, eventResolveTeam]);

  const applyEventAttendance = useCallback(
    async (teamsPayload: EveningRoster['teams']) => {
      if (!selectedEvent) return;
      setAttendanceOpen(false);
      try {
        const updated = await saveEventAttendance(selectedEvent.id, teamsPayload);
        setEventArchiveLocal(updated);
        const ev = updated.events.find((e) => e.id === selectedEvent.id);
        if (ev) buildRows(eventDayKey(ev.id), eventGamesAsMatches(ev), null);
      } catch {
        /* lokal bleibt der letzte Stand */
      }
    },
    [selectedEvent, buildRows, eventGamesAsMatches]
  );

  const light = theme === 'light';
  const headerSub = selectedEvent
    ? selectedEvent.title || 'Testspiel'
    : selectedMatchday !== null
      ? `Spieltag ${selectedMatchday}`
      : 'Tag wählen';

  return (
    <div className={`min-h-screen font-sans text-hl-text ${light ? 'hl-team' : ''}`}>
      <div className="hl-app-bg min-h-screen flex flex-col">
        <header
          className="hl-app-bar sticky top-0 z-30 backdrop-blur-xl border-b border-white/10"
          style={{ paddingTop: 'calc(env(safe-area-inset-top) + 0.6rem)' }}
        >
          <div className={`${selectedMatchId ? 'max-w-[2600px]' : 'max-w-6xl'} mx-auto px-4 pb-3 flex items-center gap-3`}>
            <button
              onClick={() => {
                if (selectedMatchId !== null || dayActive) goBackLayer();
                else onBack();
              }}
              className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-hl-mute hover:text-hl-text transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Zurück</span>
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-brand-accent/15 border border-brand-accent/30 grid place-items-center text-brand-accent-light shrink-0">
                <Trophy className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="font-display font-black uppercase tracking-tight leading-none text-[15px]">Statistics Center</div>
                <div className="text-[10px] uppercase tracking-[2px] text-hl-dim leading-none mt-0.5 truncate">{headerSub}</div>
              </div>
            </div>
            <div className="ml-auto flex items-center gap-2">
              {!demoActive && (
                <button
                  onClick={runSheetTest}
                  disabled={sheetTesting}
                  title="Excel-Verbindung testen (schreibt nichts)"
                  className="h-9 px-3 grid place-items-center rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-50"
                >
                  {sheetTesting ? '…' : 'Excel testen'}
                </button>
              )}
              {saveState !== 'idle' && (
                <span className="text-[10px] uppercase tracking-wider text-hl-dim flex items-center gap-1">
                  {saveState === 'saving' ? (
                    <>Speichere…</>
                  ) : (
                    <>
                      <Check className="w-3 h-3 text-hl-green" /> gespeichert
                    </>
                  )}
                </span>
              )}
              <button
                onClick={() => setScoringOpen(true)}
                title="Score-Einstellungen (Punkte je Aktion & Noten)"
                className="w-9 h-9 grid place-items-center rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
              <button
                onClick={() => setCardTuningOpen(true)}
                title="FIFA-Karten-Rechnung (mit Live-Vorschau)"
                className="w-9 h-9 grid place-items-center rounded-xl border border-hl-gold/40 bg-hl-gold/10 text-hl-gold hover:bg-hl-gold/20 transition-colors cursor-pointer"
              >
                <IdCard className="w-4 h-4" />
              </button>
              <button
                onClick={() => setTheme(light ? 'dark' : 'light')}
                title={light ? 'Dunkelmodus' : 'Hellmodus'}
                className="w-9 h-9 grid place-items-center rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
              >
                {light ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </header>

        <main className={`flex-1 ${selectedMatchId ? 'max-w-[2600px]' : 'max-w-6xl'} w-full mx-auto px-4 py-5`}>
          {selectedMatchId ? (
            <>
            {isLeagueMatch && <TrackingVideo matchId={selectedMatchId} />}
            {(selectedMatchday !== null || selectedEvent) && (() => {
              const m = dayMatches.find((x) => x.id === selectedMatchId);
              if (!m) return null;
              return (
                <div className="flex justify-end mb-3">
                  <button
                    onClick={() => {
                      setAttendanceFirst(selectedEvent ? [] : [m.homeTeamId, m.awayTeamId]);
                      setAttendanceOpen(true);
                    }}
                    title="Wer ist heute da? Gilt für den ganzen Spieltag."
                    className="px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer border border-white/10 bg-white/5 text-hl-mute hover:text-hl-text active:scale-95"
                  >
                    <Users className="w-3.5 h-3.5" />
                    Anwesenheit
                  </button>
                </div>
              );
            })()}
            {isLeagueMatch && verInfo && (
              <VersionBar
                view={verView}
                onView={(v) => { if (!verBusy) changeVersionView(v); }}
                officialBy={trackStatus[`${dayKey}|${selectedMatchId}`]?.by}
                me={verInfo.me}
                hasMine={verInfo.versions.some((v) => v.key === verInfo.me.key)}
                versionCount={verInfo.versions.length}
              />
            )}
            {verView === 'compare' && verInfo ? (
              <VersionCompare
                match={dayMatches.find((m) => m.id === selectedMatchId)!}
                resolveTeam={resolveTeam}
                officialRows={Object.entries(rows)
                  .filter(([k]) => k.startsWith(`${selectedMatchId}::`))
                  .map(([, r]) => ({ teamId: r.teamId, playerName: r.playerName, role: r.role, out: r.out, counts: r.counts }))}
                officialBy={trackStatus[`${dayKey}|${selectedMatchId}`]?.by}
                versions={verInfo.versions}
                cfg={cfg}
                me={verInfo.me}
                canAdopt={verInfo.canAdopt}
                busy={verBusy}
                onAdopt={adoptVersionFor}
                onDelete={deleteVersionFor}
              />
            ) : (
            <MatchEditor
              match={dayMatches.find((m) => m.id === selectedMatchId)!}
              resolveTeam={resolveTeam}
              rows={verView === 'mine' ? versionRows : rows}
              cfg={cfg}
              onDelta={applyDelta}
              onRole={setRole}
              onMakeKeeper={makeKeeper}
              onOut={setOut}
              onUndo={undo}
              undoCount={undoCount >= 0 ? undoStack.current.filter((e) => e.matchId === selectedMatchId && e.v === editVersionRef.current).length : 0}
              onBack={goBackLayer}
              onAddPlayer={addPlayerRow}
              onReassign={reassignPlayers}
              reassignBusy={reassignBusy}
              dayGameCount={dayMatches.length}
              dayKey={dayKey}
            />
            )}
            </>
          ) : dayActive ? (
            <DayView
              title={selectedEvent ? selectedEvent.title || 'Testspiel' : `Spieltag ${selectedMatchday}`}
              isEvent={!!selectedEvent}
              dayMatches={dayMatches}
              resolveTeam={resolveTeam}
              rows={rows}
              loading={loadingDay}
              mode={dayMode}
              onPublish={(m) => setPublish(dayKey, m)}
              liveMatchIds={liveMatchIds}
              onToggleMatchLive={toggleMatchLive}
              onOpenMatch={setSelectedMatchId}
              onExport={selectedEvent || demoActive ? undefined : runExport}
              exporting={exporting}
              onAttendance={() => {
                setAttendanceFirst([]);
                setAttendanceOpen(true);
              }}
              onReset={resetData}
              resetBusy={resetBusy}
              statusOf={(id) => trackStatus[`${dayKey}|${id}`]}
              onStatus={changeTrackStatus}
              cfg={cfg}
              dayKey={dayKey}
              seasonId={seasonId}
            />
          ) : (
            <DayList
              seasons={seasons}
              seasonId={seasonId}
              onSeason={setSeasonId}
              matchdays={matchdays}
              events={events}
              activeEventId={eventArchive?.activeId ?? null}
              onOpen={openMatchday}
              onOpenEvent={openEvent}
              trackedIds={trackedIds}
              statusMap={trackStatus}
              modeOf={modeOf}
              onPublish={setPublish}
            />
          )}
        </main>
      </div>

      {scoringOpen && <ScoringPanel cfg={cfg} onSave={saveScoring} onClose={() => setScoringOpen(false)} />}
      {cardTuningOpen && <CardTuningPanel cfg={cfg} onSave={saveScoring} onClose={() => setCardTuningOpen(false)} />}
      {attendanceOpen && selectedMatchday !== null && (
        <AttendancePanel
          teamIds={[...attendanceFirst.filter((t) => dayTeamIds.includes(t)), ...dayTeamIds.filter((t) => !attendanceFirst.includes(t))]}
          resolveTeam={resolveTeam}
          roster={rosterState}
          rk={`${seasonId}:${selectedMatchday}`}
          absentByTeam={dayAbsentByTeam(`${seasonId}:${selectedMatchday}`)}
          onClose={() => setAttendanceOpen(false)}
          onSave={applyAttendance}
        />
      )}
      {attendanceOpen && selectedEvent && (
        <AttendancePanel
          teamIds={selectedEvent.teams}
          resolveTeam={eventResolveTeam}
          roster={eventAttendanceRoster}
          rk={eventAttendanceRk}
          onClose={() => setAttendanceOpen(false)}
          onSave={(teams) => applyEventAttendance(teams)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fortschrittsbalken „X von Y Spielen getrackt" für einen Spieltag/Abend.
// Grün = auf „Fertig" gesetzt, gelb = „Wird getrackt". 100 % erst, wenn ALLE
// Spiele fertig sind. „mit Daten" zeigt zusätzlich, wo schon etwas erfasst ist.
// Kleines Abzeichen: Live (für alle) / Vorschau (nur Super-Admins).
function PublishChip({ mode }: { mode: PublishMode }) {
  if (mode === 'off') return null;
  return mode === 'live' ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-hl-green/15 text-hl-green border border-hl-green/40">
      <Radio className="w-3 h-3" /> Live
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#E9C46A]/15 text-[#E9C46A] border border-[#E9C46A]/40 truncate">
      <Crown className="w-3 h-3 shrink-0" /> Vorschau
    </span>
  );
}

// Sobald alle Spiele „Fertig" sind: Knöpfe zum Veröffentlichen direkt auf der Karte.
function ReadyToPublish({
  total,
  done,
  mode,
  onPublish,
}: {
  total: number;
  done: number;
  mode: PublishMode;
  onPublish: (mode: PublishMode) => void;
}) {
  if (total === 0 || done < total || mode === 'live') return null;
  const stop = (e: React.MouseEvent | React.KeyboardEvent) => e.stopPropagation();
  return (
    <div className="mt-3 rounded-xl border border-hl-green/30 bg-hl-green/[.06] p-3" onClick={stop} onKeyDown={stop}>
      <div className="text-[12px] font-bold text-hl-green mb-2">
        {mode === 'preview' ? 'Vorschau aktiv – nur Super-Admins sehen die Stats' : 'Alles fertig getrackt 🎉 Jetzt live schalten?'}
      </div>
      <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
        {mode !== 'preview' && (
          <button
            type="button"
            onClick={() => onPublish('preview')}
            className="px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-[#E9C46A]/45 bg-[#E9C46A]/12 text-[#E9C46A] hover:bg-[#E9C46A]/20 cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Crown className="w-3.5 h-3.5" /> Nur Super-Admins
          </button>
        )}
        <button
          type="button"
          onClick={() => onPublish('live')}
          className={`px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-hl-green/45 bg-hl-green/15 text-hl-green hover:bg-hl-green/25 cursor-pointer flex items-center justify-center gap-1.5 ${
            mode === 'preview' ? 'min-[380px]:col-span-2' : ''
          }`}
        >
          <Radio className="w-3.5 h-3.5" /> Für alle live
        </button>
      </div>
    </div>
  );
}

// Umschalter oben im Tag: versteckt · nur Super-Admins (Vorschau) · für alle live.
function PublishSwitch({ mode, onChange, only }: { mode: PublishMode; onChange: (m: PublishMode) => void; only?: PublishMode[] }) {
  const all: { m: PublishMode; label: string; short: string; icon: React.ReactNode; on: string }[] = [
    { m: 'off', label: 'Versteckt', short: 'Aus', icon: <EyeOff className="w-3.5 h-3.5 shrink-0" />, on: 'bg-white/10 text-hl-text border-white/25' },
    { m: 'preview', label: 'Nur Super-Admins', short: 'Vorschau', icon: <Crown className="w-3.5 h-3.5 shrink-0" />, on: 'bg-[#E9C46A]/15 text-[#E9C46A] border-[#E9C46A]/45' },
    { m: 'live', label: 'Für alle live', short: 'Für alle', icon: <Radio className="w-3.5 h-3.5 shrink-0" />, on: 'bg-hl-green/15 text-hl-green border-hl-green/40' },
  ];
  const opts = all.filter((o) => !only || only.includes(o.m));
  return (
    <div className={`grid ${opts.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} w-full sm:w-auto sm:inline-grid rounded-xl border border-white/10 bg-white/[.03] p-0.5 gap-0.5`} role="radiogroup" aria-label="Sichtbarkeit der Stats">
      {opts.map((o) => (
        <button
          key={o.m}
          type="button"
          role="radio"
          aria-checked={mode === o.m}
          onClick={() => mode !== o.m && onChange(o.m)}
          title={o.label}
          className={`min-w-0 px-2.5 sm:px-3 py-1.5 rounded-[10px] text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
            mode === o.m ? o.on : 'border-transparent text-hl-mute hover:text-hl-text'
          }`}
        >
          {o.icon} <span className="sm:hidden truncate">{o.short}</span>
          <span className="hidden sm:inline">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

function TrackProgress({ done, tracking, withData, total }: { done: number; tracking: number; withData: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const trackPct = total > 0 ? Math.min(100 - pct, (tracking / total) * 100) : 0;
  const complete = total > 0 && done >= total;
  return (
    <div className="mt-3">
      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden flex">
        <div className="h-full transition-[width] duration-500" style={{ width: `${pct}%`, background: 'var(--color-hl-green)' }} />
        <div
          className="h-full transition-[width] duration-500 shadow-[0_0_8px_rgba(250,204,21,.7)]"
          style={{ width: `${trackPct}%`, background: '#facc15' }}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className={`min-w-0 ${complete ? 'text-hl-green font-bold' : 'text-hl-mute'}`}>
          {complete ? (
            'Komplett fertig getrackt'
          ) : (
            <>
              {done} von {total} fertig
              {tracking > 0 && <span className="text-yellow-300"> · {tracking} {tracking === 1 ? 'läuft' : 'laufen'}</span>}
              {withData > done && <span className="text-hl-faint"> · {withData} mit Daten</span>}
            </>
          )}
        </span>
        <span className="text-hl-faint tabular-nums shrink-0">{pct}%</span>
      </div>
    </div>
  );
}

// Tag-Liste: Liga-Spieltage + Testspielabende
// ---------------------------------------------------------------------------
function DayList({
  seasons,
  seasonId,
  onSeason,
  matchdays,
  events,
  activeEventId,
  onOpen,
  onOpenEvent,
  trackedIds,
  statusMap,
  modeOf,
  onPublish,
}: {
  seasons: Season[];
  seasonId: string;
  onSeason: (id: string) => void;
  matchdays: { matchday: number; games: Match[]; date: string }[];
  events: EventConfig[];
  activeEventId: string | null;
  onOpen: (md: number) => void;
  onOpenEvent: (ev: EventConfig) => void;
  trackedIds: Set<string>;
  statusMap: TrackStatusMap;
  modeOf: (dayKey: string) => PublishMode;
  onPublish: (dayKey: string, mode: PublishMode) => void;
}) {
  // Fortschritt eines Tages aus Status (fertig/läuft) + vorhandenen Daten.
  const progress = (dayKey: string, ids: string[]) => ({
    done: ids.filter((id) => statusMap[`${dayKey}|${id}`]?.status === 'done').length,
    tracking: ids.filter((id) => statusMap[`${dayKey}|${id}`]?.status === 'tracking').length,
    withData: ids.filter((id) => trackedIds.has(`${dayKey}|${id}`)).length,
    total: ids.length,
  });
  return (
    <div className="hl-fade space-y-8">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h1 className="font-display font-black text-2xl uppercase tracking-tight">Spieltag auswerten</h1>
          {seasons.length > 0 && (
            <select value={seasonId} onChange={(e) => onSeason(e.target.value)} className="hl-input px-3 py-2 rounded-xl text-sm font-semibold">
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          )}
        </div>
        {/* Website-Teil „Starting Five" (Bestenlisten der Statistik-Seite): Super-Admins
            sehen ihn immer, mit einem Klick für alle freischalten. */}
        <div className="hl-card p-4 mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 font-display font-black uppercase tracking-tight text-[15px]">Starting Five · Startseite &amp; Bestenlisten</div>
          <PublishSwitch
            only={['preview', 'live']}
            mode={modeOf(FEATURE_STARTING_FIVE) === 'live' ? 'live' : 'preview'}
            onChange={(m) => onPublish(FEATURE_STARTING_FIVE, m)}
          />
        </div>
        {matchdays.length === 0 ? (
          <div className="hl-card p-8 text-center text-hl-mute">Keine Spiele in dieser Saison.</div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 hl-cascade-soft">
            {matchdays.map((d) => {
              const key = leagueDayKey(seasonId, d.matchday);
              const pr = progress(key, d.games.map((g) => g.id));
              const mode = modeOf(key);
              return (
                <div
                  key={d.matchday}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(d.matchday)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpen(d.matchday);
                    }
                  }}
                  className="hl-card p-5 text-left hover:border-brand-accent/40 transition-colors cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] uppercase tracking-[2px] text-hl-dim">Spieltag</span>
                    <span className="flex items-center gap-2 min-w-0">
                      <PublishChip mode={mode} />
                      <ChevronRight className="w-4 h-4 shrink-0 text-hl-faint group-hover:text-brand-accent-light transition-colors" />
                    </span>
                  </div>
                  <div className="font-display font-black text-4xl leading-none mt-1 tabular-nums">{d.matchday}</div>
                  <div className="mt-3 text-xs text-hl-mute flex items-center gap-3">
                    <span>{d.games.length} Spiele</span>
                    {d.date && <span className="text-hl-faint">{shortDate(d.date)}</span>}
                  </div>
                  <TrackProgress {...pr} />
                  <ReadyToPublish total={pr.total} done={pr.done} mode={mode} onPublish={(m) => onPublish(key, m)} />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {events.length > 0 && (
        <div>
          <h2 className="font-display font-black text-lg uppercase tracking-tight mb-3 flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-hl-magenta" /> Testspielabende
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 hl-cascade-soft">
            {events.map((ev) => {
              const key = eventDayKey(ev.id);
              const pr = progress(key, (ev.matches ?? []).map((m) => m.id));
              const mode = modeOf(key);
              return (
              <div
                key={ev.id}
                role="button"
                tabIndex={0}
                onClick={() => onOpenEvent(ev)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenEvent(ev);
                  }
                }}
                className="hl-card p-5 text-left hover:border-hl-magenta/50 transition-colors cursor-pointer group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] uppercase tracking-[2px] text-hl-magenta">{ev.id === activeEventId ? 'Aktiv' : 'Testspiel'}</span>
                  <span className="flex items-center gap-2 min-w-0">
                    <PublishChip mode={mode} />
                    <ChevronRight className="w-4 h-4 shrink-0 text-hl-faint group-hover:text-hl-magenta transition-colors" />
                  </span>
                </div>
                <div className="font-display font-black text-xl leading-tight mt-1">{ev.title || ev.label || 'Testspiel'}</div>
                <div className="mt-2 text-xs text-hl-mute flex items-center gap-3">
                  <span>{ev.teams?.length ?? 0} Teams</span>
                  <span className="text-hl-faint">{ev.matches?.length ?? 0} Spiele</span>
                </div>
                <TrackProgress {...pr} />
                <ReadyToPublish total={pr.total} done={pr.done} mode={mode} onPublish={(m) => onPublish(key, m)} />
              </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Spiel-Liste eines Tages + Live schalten
// ---------------------------------------------------------------------------
function DayView({
  title,
  isEvent,
  dayMatches,
  resolveTeam,
  rows,
  loading,
  mode,
  onPublish,
  liveMatchIds,
  onToggleMatchLive,
  onOpenMatch,
  onExport,
  exporting,
  onAttendance,
  onReset,
  resetBusy,
  statusOf,
  onStatus,
  cfg,
  dayKey,
  seasonId,
}: {
  cfg: ScoringConfig;
  dayKey: string;
  seasonId: string;
  title: string;
  isEvent: boolean;
  dayMatches: Match[];
  resolveTeam: (key: string) => Team | undefined;
  rows: RowMap;
  loading: boolean;
  mode: PublishMode;
  onPublish: (mode: PublishMode) => void;
  liveMatchIds: Set<string>;
  onToggleMatchLive: (matchId: string) => void;
  onOpenMatch: (id: string) => void;
  onExport?: () => void;
  exporting?: boolean;
  onAttendance?: () => void;
  onReset?: (matchIds: string[], wholeDay: boolean) => void;
  resetBusy?: boolean;
  statusOf?: (matchId: string) => TrackStatusMap[string] | undefined;
  onStatus?: (matchId: string, status: TrackStatus | null) => void;
}) {
  const trackedCount = (matchId: string) =>
    Object.entries(rows).filter(([k, r]) => k.startsWith(`${matchId}::`) && anyCount(r.counts)).length;
  const anyRows = Object.values(rows).some((r) => anyCount(r.counts));
  // Summe aller erfassten Aktionen eines Spiels (für die „Fertig"-Sperre).
  const actionCount = (matchId: string) =>
    Object.entries(rows)
      .filter(([k]) => k.startsWith(`${matchId}::`))
      .reduce((s, [, r]) => s + Object.values(r.counts).reduce((a, v) => a + (Number(v) || 0), 0), 0);
  const nameOf = (m: Match) => `${resolveTeam(m.homeTeamId)?.name ?? m.homeTeamId} – ${resolveTeam(m.awayTeamId)?.name ?? m.awayTeamId}`;
  const resetMatch = (m: Match) => {
    if (!onReset) return;
    if (!window.confirm(`Alle getrackten Werte von „${nameOf(m)}" löschen und auf Null setzen?\n\nDas Spiel wird auch aus „live" genommen. Nicht rückgängig zu machen.`)) return;
    onReset([m.id], false);
  };
  const resetDay = () => {
    if (!onReset) return;
    const typed = window.prompt(
      `ACHTUNG: ALLE getrackten Werte von „${title}" (alle ${dayMatches.length} Spiele) werden gelöscht und der Tag aus „live" genommen.\n\nZum Bestätigen ZURÜCKSETZEN eintippen:`
    );
    if ((typed ?? '').trim().toUpperCase() !== 'ZURÜCKSETZEN') return;
    onReset(dayMatches.map((m) => m.id), true);
  };

  return (
    <div className="hl-fade">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <h1 className="font-display font-black text-2xl uppercase tracking-tight flex items-center gap-2">
          {isEvent && <FlaskConical className="w-5 h-5 text-hl-magenta" />}
          {title}
        </h1>
        <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
          {onAttendance && (
            <button
              onClick={onAttendance}
              title="Wer war heute da?"
              className="px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-colors cursor-pointer border border-white/10 bg-white/5 text-hl-mute hover:text-hl-text"
            >
              <Users className="w-3.5 h-3.5" />
              Anwesenheit
            </button>
          )}
          {onExport && (
            <button
              onClick={onExport}
              disabled={exporting}
              title="Diese Werte ins Google Sheet kopieren"
              className="px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-colors cursor-pointer border border-white/10 bg-white/5 text-hl-mute hover:text-hl-text disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {exporting ? 'Kopiere…' : 'In Excel kopieren'}
            </button>
          )}
          {onReset && anyRows && (
            <button
              onClick={resetDay}
              disabled={resetBusy}
              title="Alle getrackten Werte dieses Tages löschen"
              className="px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-colors cursor-pointer border border-red-500/30 bg-red-500/5 text-red-300 hover:bg-red-500/15 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {resetBusy ? 'Setze zurück…' : isEvent ? 'Testspiel zurücksetzen' : 'Spieltag zurücksetzen'}
            </button>
          )}
          <PublishSwitch mode={mode} onChange={onPublish} />
        </div>
      </div>

      {!loading && <TrackingDayLeaders rows={rows} dayMatches={dayMatches} statusOf={statusOf} cfg={cfg} dayKey={dayKey} />}

      {!loading && !isEvent && (
        <TrackingCardPeek
          key={dayKey}
          rows={rows}
          dayKey={dayKey}
          seasonId={seasonId}
          dayMatches={dayMatches}
          statusOf={statusOf}
          cfg={cfg}
          resolveTeam={resolveTeam}
        />
      )}

      {loading ? (
        <div className="hl-card p-8 text-center text-hl-mute">Lade Daten…</div>
      ) : (
        <div className="grid grid-cols-1 gap-3 hl-cascade-soft">
          {dayMatches.map((m) => {
            const home = resolveTeam(m.homeTeamId);
            const away = resolveTeam(m.awayTeamId);
            const tracked = trackedCount(m.id);
            const matchLive = liveMatchIds.has(m.id);
            return (
              <div
                key={m.id}
                className="hl-card p-3 sm:p-4 flex items-center gap-2 sm:gap-3 min-w-0 hover:border-brand-accent/40 transition-colors"
              >
                <button onClick={() => onOpenMatch(m.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                      {typeof m.field === 'number' && (
                        <span className="text-[9px] font-black uppercase tracking-wider text-brand-accent-light bg-brand-accent/12 border border-brand-accent/25 rounded px-1.5 py-0.5">
                          Feld {m.field}
                        </span>
                      )}
                      {(m.time || m.date) && (
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-hl-faint">
                          {m.date ? shortDate(m.date) : ''}
                          {m.date && m.time ? ' · ' : ''}
                          {m.time ? `${m.time} Uhr` : ''}
                        </span>
                      )}
                    </div>
                    {/* Wappen Name vs Name Wappen – jedes Wappen klebt an
                        SEINEM Team. Bricht am Handy sauber um, weil Wappen und
                        Name zusammen eine Einheit bilden. */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <TeamBadge team={home} size="sm" />
                        <span className="font-semibold break-words">{home?.name ?? m.homeTeamId}</span>
                      </span>
                      <span className="text-hl-faint shrink-0">vs</span>
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold break-words">{away?.name ?? m.awayTeamId}</span>
                        <TeamBadge team={away} size="sm" />
                      </span>
                    </div>
                    <div className="text-[11px] text-hl-dim mt-0.5">
                      {m.homeScore !== null && m.awayScore !== null ? `${m.homeScore}:${m.awayScore} · ` : ''}
                      {tracked > 0 ? `${tracked} Spieler erfasst` : 'noch nicht erfasst'}
                    </div>
                  </div>
                </button>
                {tracked > 0 && (
                  <button
                    onClick={() => onToggleMatchLive(m.id)}
                    title="Nur dieses Spiel live schalten"
                    className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 border cursor-pointer transition-colors ${
                      matchLive ? 'bg-hl-green/15 border-hl-green/40 text-hl-green' : 'bg-white/5 border-white/10 text-hl-mute hover:text-hl-text'
                    }`}
                  >
                    <Radio className="w-3 h-3" /> {matchLive ? 'Live' : 'Live schalten'}
                  </button>
                )}
                {onStatus && (
                  <TrackStatusButton entry={statusOf?.(m.id)} actions={actionCount(m.id)} onChange={(st) => onStatus(m.id, st)} />
                )}
                {onReset && tracked > 0 && (
                  <button
                    onClick={() => resetMatch(m)}
                    disabled={resetBusy}
                    title="Getrackte Werte dieses Spiels komplett löschen"
                    className="shrink-0 p-1.5 rounded-lg border border-red-500/25 text-red-300/80 hover:text-red-200 hover:bg-red-500/10 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <ChevronRight className="w-4 h-4 text-hl-faint shrink-0" />
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[11px] text-hl-dim mt-5 flex items-start gap-1.5">
        <Shield className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          Oben „Für alle live" macht {isEvent ? 'das ganze Testspiel' : 'den ganzen Spieltag'} auf einmal sichtbar, „Nur Super-Admins" zeigt
          die komplette Website mit Stats erst mal nur Super-Admins (z. B. für Insta-Posts). Oder pro Spiel
          rechts einzeln live schalten (sobald erfasst) – so kannst du fertige Spiele schon zeigen, während der Rest noch läuft.
          Ohne das bleiben die Werte interner Entwurf.
        </span>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Match-Editor: das Raster
// ---------------------------------------------------------------------------
function MatchEditor({
  match,
  resolveTeam,
  rows,
  cfg,
  onDelta,
  onRole,
  onOut,
  onMakeKeeper,
  onUndo,
  undoCount,
  onBack,
  onAddPlayer,
  onReassign,
  reassignBusy,
  dayGameCount,
  dayKey,
}: {
  match: Match;
  resolveTeam: (key: string) => Team | undefined;
  rows: RowMap;
  cfg: ScoringConfig;
  onDelta: (k: string, matchId: string, action: keyof ActionCounts, delta: number) => void;
  onRole: (k: string, matchId: string, role: StatRole) => void;
  onMakeKeeper: (matchId: string, teamId: string, name: string) => void;
  onOut: (k: string, matchId: string, out: boolean) => void;
  onUndo: (matchId: string) => void;
  undoCount: number;
  onBack: () => void;
  onAddPlayer: (matchId: string, teamId: string, name: string) => void;
  onReassign: (teamId: string, from: string, to: string | undefined, op: 'merge' | 'swap' | 'delete', wholeDay: boolean) => void;
  reassignBusy: boolean;
  dayGameCount: number;
  dayKey: string; // Spieltag – Tracking-Fotos gelten für alle Spiele des Abends
}) {
  const home = resolveTeam(match.homeTeamId);
  const away = resolveTeam(match.awayTeamId);

  const teamRows = (teamId: string) =>
    Object.entries(rows)
      .filter(([k]) => k.startsWith(`${match.id}::${teamId}::`))
      .map(([k, r]) => ({ k, r }));

  // Temporäre Trikotnummern NUR fürs Tracking (gerissenes Trikot, spontaner
  // Einwechsler …). Sie werden NIE in den Kader oder ins Backend geschrieben —
  // nur auf diesem Gerät gemerkt, damit ein Neuladen sie nicht verliert.
  const numStoreKey = `hl-tracknum:${match.id}`;
  const [numOverrides, setNumOverrides] = useState<Record<string, number>>({});
  useEffect(() => {
    try {
      const raw = localStorage.getItem(numStoreKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      const out: Record<string, number> = {};
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
        }
      }
      setNumOverrides(out);
    } catch {
      setNumOverrides({});
    }
  }, [numStoreKey]);

  const setRowNumber = (k: string, n: number | null) => {
    setNumOverrides((prev) => {
      const next = { ...prev };
      if (n === null) delete next[k];
      else next[k] = n;
      try {
        localStorage.setItem(numStoreKey, JSON.stringify(next));
      } catch {
        /* Speicher voll/blockiert – Nummer gilt dann nur bis zum Neuladen */
      }
      return next;
    });
  };

  // Angezeigte Nummer: temporäre Tracking-Nummer schlägt die Kadernummer.
  const effNumber = (k: string, r: EditRow) =>
    typeof numOverrides[k] === 'number' ? numOverrides[k] : r.number;

  // Tracking-Fotos (Screenshots): gelten für den GANZEN Spieltag – einmal
  // gesetzt, sind sie in jedem Spiel des Abends da. Nur lokal auf diesem Gerät,
  // Kader/Backend bleiben unberührt (siehe lib/trackPhotos).
  const [photoOverrides, setPhotoOverrides] = useState<PhotoMap>({});
  const photoDay = dayKey || `match:${match.id}`;
  useEffect(() => setPhotoOverrides(loadMatchPhotos(match.id, photoDay)), [match.id, photoDay]);

  const setRowPhoto = (k: string, dataUrl: string | null) => {
    setPhotoOverrides((prev) => {
      const next = { ...prev };
      if (dataUrl === null) delete next[k];
      else next[k] = dataUrl;
      return next;
    });
    // rowKey = „Spiel::Team::Spieler" → für den Spieltag „Team::Spieler" merken.
    const teamPlayer = k.slice(match.id.length + 2);
    if (!saveDayPhoto(photoDay, match.id, teamPlayer, dataUrl)) {
      window.alert('Der Browser-Speicher ist voll – das Foto gilt nur bis zum Neuladen.');
    }
  };

  // Live-Spielstand aus den getrackten Toren: eigene Tore + Eigentore des Gegners.
  const goalsFor = (teamId: string, oppId: string) => {
    let g = 0;
    teamRows(teamId).forEach(({ r }) => (g += r.counts.goal || 0));
    teamRows(oppId).forEach(({ r }) => (g += r.counts.own_goal || 0));
    return g;
  };
  const homeScore = goalsFor(match.homeTeamId, match.awayTeamId);
  const awayScore = goalsFor(match.awayTeamId, match.homeTeamId);

  // Kandidaten-Namen fürs Umbuchen: aktuell getrackte Spieler + echter Kader.
  const candidateNames = (teamId: string): string[] => {
    const set = new Set<string>();
    teamRows(teamId).forEach(({ r }) => set.add(r.playerName));
    (resolveTeam(teamId)?.spielerliste ?? []).forEach((p) => p.name && set.add(p.name));
    return [...set];
  };

  // Offene Zusatz-UI je Team: Spieler hinzufügen bzw. Umbuchen-Panel.
  const [addTeam, setAddTeam] = useState<string | null>(null);
  const [addName, setAddName] = useState('');
  const [reassignTeam, setReassignTeam] = useState<string | null>(null);

  const [voiceOpen, setVoiceOpen] = useState(false);
  // Pro-Modus: Für Geübte, die nur noch per Audio tracken. Die Aktions-Tasten
  // verschwinden, dafür stehen Foto, Nummer und Name groß da. Die Wahl bleibt
  // auf dem Gerät gemerkt, damit man sie nicht bei jedem Spiel neu trifft.
  const [proMode, setProMode] = useState(false);
  useEffect(() => {
    try { setProMode(localStorage.getItem('hl-tracking-pro') === '1'); } catch { /* egal */ }
  }, []);
  const togglePro = () => {
    setProMode((v) => {
      const next = !v;
      try { localStorage.setItem('hl-tracking-pro', next ? '1' : '0'); } catch { /* egal */ }
      return next;
    });
  };

  // Kader beider Teams für das Voice-Panel (aus dem aktuellen Raster).
  const voicePlayers = useMemo<VoicePlayer[]>(() => {
    const out: VoicePlayer[] = [];
    ([match.homeTeamId, match.awayTeamId] as const).forEach((teamId, idx) => {
      const side: 'home' | 'away' = idx === 0 ? 'home' : 'away';
      const team = resolveTeam(teamId);
      const teamName = team?.name ?? teamId;
      teamRows(teamId).forEach(({ k, r }) => {
        if (r.out) return; // „Spielt nicht" → nicht in den Kader für die KI
        // Trikotnummer mitgeben, damit die KI „die Nummer 5" korrekt zuordnet.
        // Eine temporäre Tracking-Nummer schlägt dabei die Kadernummer.
        const rosterNum = team?.spielerliste?.find((p) => normName(p.name) === normName(r.playerName))?.number;
        const num = typeof numOverrides[k] === 'number' ? numOverrides[k] : rosterNum;
        out.push({ side, teamId, teamName, name: r.playerName, role: r.role, ...(typeof num === 'number' ? { number: num } : {}) });
      });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match.id, rows, numOverrides]);

  // Erkannte Ereignisse ins Raster übernehmen (delta pro Aktion).
  const applyVoice = useCallback(
    (items: { teamId: string; player: string; action: keyof ActionCounts; delta: number }[]) => {
      items.forEach((it) => {
        onDelta(rowKey(match.id, it.teamId, it.player), match.id, it.action, it.delta);
      });
    },
    [onDelta, match.id]
  );

  return (
    <div className="hl-fade">
      {/* Größerer Zeilenabstand: unter dem Ergebnis hängt klein das gemeldete Ergebnis. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-5 mb-5">
        <button
          onClick={onBack}
          className="text-xs font-semibold uppercase tracking-wider text-hl-mute hover:text-hl-text flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Spiele
        </button>
        <h1 className="font-display font-black text-xl uppercase tracking-tight flex items-center gap-2 min-w-0">
          <span className="truncate max-w-[26vw] sm:max-w-none">{home?.name ?? match.homeTeamId}</span>
          <span className="relative shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand-accent/12 border border-brand-accent/30 px-2.5 py-1 tabular-nums text-brand-accent-light">
              {homeScore}<span className="text-hl-faint">:</span>{awayScore}
            </span>
            {/* Von den Schiris gemeldetes Ergebnis – klein UNTER dem getrackten, zum Abgleich. */}
            {match.homeScore != null && match.awayScore != null && (
              <span
                className="absolute left-1/2 -translate-x-1/2 top-full mt-0.5 whitespace-nowrap font-sans text-[11px] font-bold tabular-nums tracking-normal text-hl-faint"
                title="Gemeldetes Ergebnis (Schiedsrichter)"
              >
                ({match.homeScore}:{match.awayScore})
              </span>
            )}
          </span>
          <span className="truncate max-w-[26vw] sm:max-w-none">{away?.name ?? match.awayTeamId}</span>
        </h1>
        <button
          onClick={togglePro}
          title={proMode ? 'Zurück zum manuellen Modus (mit Tasten)' : 'Pro-Modus: nur Fotos, Nummern und Namen – ohne Tasten'}
          className={`ml-auto px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 transition border ${
            proMode
              ? 'bg-hl-gold/15 border-hl-gold/50 text-hl-gold'
              : 'bg-white/5 border-white/10 text-hl-mute hover:text-hl-text'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" /> {proMode ? 'Pro-Modus an' : 'Pro-Modus'}
        </button>
        <button
          onClick={() => setVoiceOpen(true)}
          title="Spiel einreden – KI trägt die Aktionen ein"
          className="px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 text-white cursor-pointer active:scale-95 transition"
          style={{ background: 'linear-gradient(135deg,#E6238E,#b81570)' }}
        >
          <Mic className="w-3.5 h-3.5" /> Audio-Tracking
        </button>
        <button
          onClick={() => onUndo(match.id)}
          disabled={undoCount === 0}
          className="px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <Undo2 className="w-3.5 h-3.5" /> Rückgängig
        </button>
      </div>

      {voiceOpen && (
        <VoiceTrackingPanel
          matchId={match.id}
          homeName={home?.name ?? match.homeTeamId}
          awayName={away?.name ?? match.awayTeamId}
          homeTeamId={match.homeTeamId}
          awayTeamId={match.awayTeamId}
          players={voicePlayers}
          onApply={applyVoice}
          onClose={() => setVoiceOpen(false)}
          onCreatePlayer={(teamId, name) => onAddPlayer(match.id, teamId, name)}
        />
      )}

      {/* Am PC beide Mannschaften nebeneinander (2 Spalten) – kompakter, kein Scrollen. */}
      <div className="grid xl:grid-cols-2 gap-x-5 items-start">
      {[match.homeTeamId, match.awayTeamId].map((teamId) => {
        const list = teamRows(teamId);
        return (
          <div key={teamId} className="mb-6 min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <TeamBadge team={resolveTeam(teamId)} />
              <span className="font-display font-black uppercase tracking-tight">{resolveTeam(teamId)?.name ?? teamId}</span>
            </div>
            {list.length === 0 ? (
              <div className="hl-card p-4 text-center text-hl-mute text-xs">
                Noch kein Spieler. Über <b>„+ Spieler"</b> unten kannst du jederzeit welche hinzufügen (auch mit Platzhalter-Namen).
              </div>
            ) : (
              <div className={`grid gap-2 hl-cascade-soft ${proMode ? 'grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4' : 'grid-cols-1'}`}>
                {list.map(({ k, r }, i) => (
                  <PlayerCard
                    key={k}
                    slot={i + 1}
                    row={r}
                    cfg={cfg}
                    onDelta={(action, delta) => onDelta(k, match.id, action, delta)}
                    onToggleRole={() => onRole(k, match.id, r.role === 'keeper' ? 'field' : 'keeper')}
                    onToggleOut={() => onOut(k, match.id, !r.out)}
                    onMakeKeeper={() => {
                      const old = list.find((x) => x.r.role === 'keeper' && x.k !== k)?.r.playerName;
                      const msg = old
                        ? `${r.playerName} in diesem Spiel ins Tor?\n\n${old} spielt dann auf dem Feld. Seine Torwart-Aktionen (Paraden, Gegentore, Standparaden …) werden zu ${r.playerName} umgebucht, alle anderen Aktionen bleiben.`
                        : `${r.playerName} in diesem Spiel ins Tor?`;
                      if (window.confirm(msg)) onMakeKeeper(match.id, teamId, r.playerName);
                    }}
                    displayNumber={effNumber(k, r)}
                    tempNumber={typeof numOverrides[k] === 'number'}
                    onSetNumber={(n) => setRowNumber(k, n)}
                    displayImage={photoOverrides[k] || r.imageUrl}
                    tempPhoto={!!photoOverrides[k]}
                    onSetPhoto={(url) => setRowPhoto(k, url)}
                    pro={proMode}
                  />
                ))}
              </div>
            )}

            {/* Werkzeuge: spontan Spieler hinzufügen + getrackte Daten umbuchen */}
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <button
                onClick={() => { setAddTeam(addTeam === teamId ? null : teamId); setAddName(''); }}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 border border-white/10 bg-white/5 hover:bg-white/10 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" /> Spieler
              </button>
              <button
                onClick={() => setReassignTeam(teamId)}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 border border-white/10 bg-white/5 hover:bg-white/10 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> Daten umbuchen
              </button>
            </div>

            {addTeam === teamId && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const n = addName.trim();
                  if (!n) return;
                  onAddPlayer(match.id, teamId, n);
                  setAddName('');
                }}
                className="mt-2 flex items-center gap-2"
              >
                <input
                  autoFocus
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder={'Name oder Platzhalter, z. B. „Weißer Schuh"'}
                  className="hl-input flex-1 min-w-0 px-3 py-2 rounded-lg text-sm"
                />
                <button type="submit" className="shrink-0 px-3 py-2 rounded-lg text-xs font-black uppercase tracking-wider text-white cursor-pointer active:scale-95" style={{ background: 'var(--color-brand-accent-light, #22DFC9)', color: '#04120d' }}>
                  Hinzufügen
                </button>
              </form>
            )}
          </div>
        );
      })}
      </div>
      <p className="text-[11px] text-hl-dim mt-1">
        <b>Linksklick +1 · Rechtsklick −1</b> · am Handy lang drücken = −1 · „Tor" zählt automatisch als Torschuss · „Assist" und „Schlüsselpass" zählen automatisch als erfolgreicher Pass.
      </p>

      {reassignTeam && (
        <ReassignPanel
          teamName={resolveTeam(reassignTeam)?.name ?? reassignTeam}
          trackedNames={teamRows(reassignTeam).map(({ r }) => r.playerName)}
          candidateNames={candidateNames(reassignTeam)}
          dayGameCount={dayGameCount}
          busy={reassignBusy}
          onClose={() => setReassignTeam(null)}
          onSubmit={(from, to, op, wholeDay) => onReassign(reassignTeam, from, to, op, wholeDay)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Umbuchen-Panel: getrackte Daten einem echten Spieler zuordnen/zusammenführen,
// zwei Spieler tauschen (verwechselt) oder einen (Platzhalter-)Spieler entfernen.
// ---------------------------------------------------------------------------
function ReassignPanel({
  teamName,
  trackedNames,
  candidateNames,
  dayGameCount,
  busy,
  onClose,
  onSubmit,
}: {
  teamName: string;
  trackedNames: string[]; // Quelle: nur Spieler, die in diesem Spiel Zeilen haben
  candidateNames: string[]; // Ziel: getrackte + echter Kader
  dayGameCount: number;
  busy: boolean;
  onClose: () => void;
  onSubmit: (from: string, to: string | undefined, op: 'merge' | 'swap' | 'delete', wholeDay: boolean) => void;
}) {
  useBackClose(true, onClose);
  const [op, setOp] = useState<'merge' | 'swap' | 'delete'>('merge');
  const [from, setFrom] = useState(trackedNames[0] ?? '');
  const [to, setTo] = useState('');
  const [wholeDay, setWholeDay] = useState(false);

  const needsTarget = op !== 'delete';
  const targets = candidateNames.filter((n) => normName(n) !== normName(from));
  const canSubmit = !!from && (!needsTarget || !!to) && !busy;

  const submit = () => {
    if (!canSubmit) return;
    if (op === 'delete' && !window.confirm(`„${from}" aus ${wholeDay ? 'allen Spielen des Tages' : 'diesem Spiel'} wirklich entfernen? Getrackte Werte gehen verloren.`)) return;
    onSubmit(from, needsTarget ? to : undefined, op, wholeDay);
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm grid place-items-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-md hl-card p-5 rounded-2xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 1.25rem)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-1">
          <h3 className="font-display font-black uppercase tracking-tight text-lg">Daten umbuchen</h3>
          <button onClick={onClose} className="text-hl-mute hover:text-hl-text cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-[12px] text-hl-mute mb-4">{teamName}</p>

        {/* Aktion wählen */}
        <div className="grid grid-cols-3 gap-1.5 mb-4">
          {([
            { key: 'merge', label: 'Zuordnen', icon: <UserPlus className="w-3.5 h-3.5" /> },
            { key: 'swap', label: 'Tauschen', icon: <ArrowLeftRight className="w-3.5 h-3.5" /> },
            { key: 'delete', label: 'Löschen', icon: <Trash2 className="w-3.5 h-3.5" /> },
          ] as const).map((o) => (
            <button
              key={o.key}
              onClick={() => setOp(o.key)}
              className={`px-2 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 border cursor-pointer transition ${op === o.key ? 'border-brand-accent-light text-brand-accent-light bg-brand-accent/10' : 'border-white/10 bg-white/5 text-hl-mute hover:text-hl-text'}`}
            >
              {o.icon} {o.label}
            </button>
          ))}
        </div>

        <label className="block text-[11px] font-bold uppercase tracking-wider text-hl-dim mb-1">
          {op === 'swap' ? 'Spieler A' : 'Von (Quelle)'}
        </label>
        <select value={from} onChange={(e) => setFrom(e.target.value)} className="hl-input w-full px-3 py-2 rounded-lg text-sm mb-3">
          <option value="">– wählen –</option>
          {trackedNames.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>

        {needsTarget && (
          <>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-hl-dim mb-1">
              {op === 'swap' ? 'Spieler B' : 'Auf (echter Spieler)'}
            </label>
            <select value={to} onChange={(e) => setTo(e.target.value)} className="hl-input w-full px-3 py-2 rounded-lg text-sm mb-3">
              <option value="">– wählen –</option>
              {targets.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </>
        )}

        <p className="text-[11px] text-hl-dim mb-3 leading-relaxed">
          {op === 'merge' && 'Die getrackten Werte der Quelle werden zum Zielspieler addiert; die Quelle wird danach entfernt.'}
          {op === 'swap' && 'Die getrackten Werte von A und B werden vertauscht (falls ihr sie verwechselt habt).'}
          {op === 'delete' && 'Die Quelle wird samt getrackten Werten entfernt.'}
        </p>

        {dayGameCount > 1 && (
          <label className="flex items-center gap-2 mb-4 cursor-pointer select-none">
            <input type="checkbox" checked={wholeDay} onChange={(e) => setWholeDay(e.target.checked)} className="w-4 h-4 accent-[#22DFC9]" />
            <span className="text-[12px] text-hl-text">Auf <b>alle {dayGameCount} Spiele</b> des Tages anwenden (sonst nur dieses Spiel)</span>
          </label>
        )}

        <div className="flex items-center gap-2">
          <button onClick={onClose} className="flex-1 px-3 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider border border-white/10 bg-white/5 hover:bg-white/10 cursor-pointer">Abbrechen</button>
          <button
            onClick={submit}
            disabled={!canSubmit}
            className="flex-1 px-3 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider text-[#04120d] cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
            style={{ background: 'var(--color-brand-accent-light, #22DFC9)' }}
          >
            {busy ? 'Wird gespeichert…' : op === 'delete' ? 'Entfernen' : op === 'swap' ? 'Tauschen' : 'Zuordnen'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Foto NUR für dieses Spiel setzen (z.B. Screenshot vom Stream, weil der
// Spieler heute anders aussieht als auf dem Kaderbild). Kader und Backend
// bleiben unangetastet; beim nächsten Spiel gilt wieder das normale Bild.
function PhotoEditDialog({
  current,
  original,
  name,
  hasOverride,
  onPick,
  onReset,
  onClose,
}: {
  current?: string;
  original?: string;
  name: string;
  hasOverride: boolean;
  onPick: (dataUrl: string) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useBackClose(true, onClose);

  const take = useCallback(
    async (blob: Blob | null | undefined) => {
      if (!blob) return;
      setBusy(true);
      setErr(null);
      try {
        onPick(await downscaleToDataUrl(blob));
      } catch {
        setErr('Das Bild konnte nicht gelesen werden.');
      } finally {
        setBusy(false);
      }
    },
    [onPick]
  );

  // Screenshot direkt mit Strg+V / Cmd+V einfügen, solange der Dialog offen ist.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = imageFromDataTransfer(e.clipboardData);
      if (f) {
        e.preventDefault();
        void take(f);
      }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [take]);

  const fromClipboard = async () => {
    setErr(null);
    try {
      const blob = await imageFromClipboard();
      if (!blob) {
        setErr('Kein Bild in der Zwischenablage. Mach einen Screenshot und drück dann Strg+V.');
        return;
      }
      await take(blob);
    } catch {
      setErr('Der Browser lässt das Auslesen nicht zu. Drück stattdessen einfach Strg+V.');
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      onDrop={(e) => {
        e.preventDefault();
        void take(imageFromDataTransfer(e.dataTransfer));
      }}
      onDragOver={(e) => e.preventDefault()}
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="hl-modal-card relative w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border border-white/10 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="min-w-0">
            <h2 className="font-display font-black uppercase tracking-tight text-base leading-none truncate">Foto für dieses Spiel</h2>
            <p className="text-[11px] text-hl-faint mt-1 truncate">{name}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 grid place-items-center rounded-lg hover:bg-white/10 cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          <div className="flex justify-center">
            <div className="w-32 h-32 rounded-2xl overflow-hidden bg-white/5 border border-white/10 grid place-items-center">
              {current ? (
                <img src={current} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="font-display font-black text-hl-faint text-2xl">
                  {name.trim().slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
          </div>

          {hasOverride && (
            <div className="text-[10px] text-hl-gold text-center font-bold uppercase tracking-wider">
              Spiel-Foto aktiv
            </div>
          )}

          {err && <div className="text-[11px] text-red-400 text-center leading-snug">{err}</div>}

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void take(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <div className="grid gap-2">
            <button
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              className="px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider bg-brand-accent text-brand-dark hover:bg-brand-accent-light transition-colors cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Moment…' : 'Bild wählen / Foto aufnehmen'}
            </button>
            <button
              onClick={fromClipboard}
              disabled={busy}
              className="px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider border border-white/10 bg-white/5 text-hl-soft hover:text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              Aus Zwischenablage einfügen
            </button>
            {hasOverride && (
              <button
                onClick={() => {
                  onReset();
                  onClose();
                }}
                className="px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider border border-white/10 text-hl-mute hover:text-hl-text transition-colors cursor-pointer flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {original ? 'Zurück zum Kaderbild' : 'Foto entfernen'}
              </button>
            )}
          </div>

          <p className="text-[10px] text-hl-faint leading-snug text-center">
            Screenshot einfach mit <b>Strg+V</b> einfügen oder hier reinziehen. Das Foto gilt <b>nur für dieses
            Spiel</b> — Kader und Backend bleiben unverändert. In anderen Spielen erscheint wieder das normale Bild.
          </p>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Spielerfoto in groß. Als Portal an den <body>, weil die umgebende
// .hl-fade-Animation ein transform behält – darin würde position:fixed am
// falschen Element kleben. Handy-Zurück schließt die Ansicht.
function PhotoLightbox({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  useBackClose(true, onClose);
  return createPortal(
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-black/85 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        aria-label="Schließen"
        title="Schließen"
        className="absolute right-3 w-10 h-10 grid place-items-center rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
        style={{ top: 'calc(env(safe-area-inset-top) + 0.75rem)' }}
      >
        <X className="w-5 h-5" />
      </button>
      <div className="flex flex-col items-center gap-3 min-w-0" onClick={(e) => e.stopPropagation()}>
        <img
          src={url}
          alt={name}
          className="max-w-[92vw] max-h-[72vh] object-contain rounded-2xl border border-white/15 shadow-2xl"
        />
        <div className="font-display font-black text-white text-lg text-center px-2">{name}</div>
      </div>
    </div>,
    document.body
  );
}

// Eine Spieler-Karte: Identität (Slot, Name, Live-Note, Rolle) + Gruppen mit
// farbigen Aktions-Pillen (wie im HERO Match Tracker).
function PlayerCard({
  slot,
  row,
  cfg,
  onDelta,
  onToggleRole,
  onToggleOut,
  onMakeKeeper,
  displayNumber,
  tempNumber,
  onSetNumber,
  displayImage,
  tempPhoto,
  onSetPhoto,
  pro = false,
}: {
  slot: number;
  row: EditRow;
  cfg: ScoringConfig;
  onDelta: (action: keyof ActionCounts, delta: number) => void;
  onToggleRole: () => void;
  onToggleOut?: () => void; // „Spielt nicht" in diesem Spiel an/aus
  onMakeKeeper?: () => void; // Pro-Modus: in DIESEM Spiel ins Tor stellen
  displayNumber?: number;
  tempNumber?: boolean;
  onSetNumber?: (n: number | null) => void;
  displayImage?: string;
  tempPhoto?: boolean;
  onSetPhoto?: (dataUrl: string | null) => void;
  pro?: boolean; // Pro-Modus: nur Foto, Nummer, Name – keine Aktions-Tasten
}) {
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoEdit, setPhotoEdit] = useState(false);
  const isKeeper = row.role === 'keeper';
  const out = !!row.out;
  // Feldspieler ohne eine einzige Aktion zählt automatisch NICHT als Einsatz.
  const noAction = !out && !isKeeper && !Object.values(row.counts).some((v) => (v || 0) > 0);
  const outBtn = onToggleOut && (
    <button
      type="button"
      onClick={onToggleOut}
      title={out ? 'Spielt doch – wieder als Einsatz zählen' : 'Hat dieses Spiel NICHT gespielt (zählt nicht als Einsatz)'}
      className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider cursor-pointer border ${
        out ? 'bg-rose-500/20 border-rose-400/60 text-rose-300' : 'bg-white/5 border-white/10 text-hl-faint hover:text-rose-300 hover:border-rose-400/40'
      }`}
    >
      {out ? 'Spielt nicht ✕' : 'Spielt nicht'}
    </button>
  );
  const note = matchNote(row.counts, cfg, row.role);
  const score = rohscore(row.counts, cfg, row.role);
  const groups = isKeeper ? KEEPER_GROUPS : FIELD_GROUPS;
  // Torwart bekommt Torwart-Tasten + alle Feldspieler-Tasten (siehe KEEPER_GROUPS).
  const actionsOf = (g: ActionGroup) => ACTION_META.filter((a) => a.group === g);

  // Pro-Modus: Der Tracker spricht nur noch ein und muss dabei Gesicht, Nummer
  // und Name schnell erfassen – Aktions-Tasten wären hier nur im Weg.
  if (pro) {
    return (
      <div className={`hl-card p-2.5 min-w-0 transition-opacity ${out ? 'opacity-45' : ''}`}>
        {photoOpen && displayImage && (
          <PhotoLightbox url={displayImage} name={row.playerName} onClose={() => setPhotoOpen(false)} />
        )}
        {photoEdit && onSetPhoto && (
          <PhotoEditDialog
            current={displayImage}
            original={row.imageUrl}
            name={row.playerName}
            hasOverride={!!tempPhoto}
            onPick={(url) => { onSetPhoto(url); setPhotoEdit(false); }}
            onReset={() => onSetPhoto(null)}
            onClose={() => setPhotoEdit(false)}
          />
        )}
        <div className="relative">
          <div
            className={`w-full aspect-square rounded-xl overflow-hidden bg-white/5 border grid place-items-center ${
              tempPhoto ? 'border-hl-gold/60' : 'border-white/10'
            }`}
          >
            {displayImage ? (
              <button type="button" onClick={() => setPhotoOpen(true)} title="Foto groß ansehen" className="w-full h-full cursor-zoom-in">
                <img src={displayImage} alt={row.playerName} loading="lazy" className="w-full h-full object-cover" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPhotoEdit(true)}
                title="Foto für dieses Spiel setzen"
                className="w-full h-full cursor-pointer font-display font-black text-hl-faint text-4xl"
              >
                {row.playerName.trim().slice(0, 2).toUpperCase()}
              </button>
            )}
          </div>
          {/* Nummer groß über der Ecke – beim Einsprechen das Wichtigste. */}
          <button
            type="button"
            onClick={() => {
              if (!onSetNumber) return;
              const cur = typeof displayNumber === 'number' ? String(displayNumber) : '';
              const input = window.prompt(
                'Trikotnummer nur fürs Tracking (Kader/Backend bleiben unverändert).\nLeer lassen = zurück zur Kadernummer:',
                cur
              );
              if (input === null) return;
              const t = input.trim();
              if (!t) return onSetNumber(null);
              const n = Number(t);
              if (!Number.isFinite(n) || n < 0 || n > 999) return;
              onSetNumber(Math.floor(n));
            }}
            title="Trikotnummer nur für dieses Spiel ändern"
            className={`absolute -top-1 -left-1 min-w-[2.5rem] h-10 px-2 rounded-xl grid place-items-center font-black text-xl tabular-nums cursor-pointer border shadow-lg ${
              tempNumber ? 'bg-hl-gold/25 border-hl-gold/70 text-hl-gold' : 'bg-black/75 border-white/25 text-white'
            }`}
          >
            {typeof displayNumber === 'number' ? displayNumber : '–'}
          </button>
          {/* Live-Note groß gegenüber der Nummer – sie bewegt sich beim Einsprechen
              mit und ist die eigentliche Rückmeldung, dass etwas angekommen ist. */}
          <div
            className="absolute -top-1 -right-1 min-w-[2.75rem] h-10 px-2 rounded-xl grid place-items-center font-display font-black tabular-nums text-xl border shadow-lg bg-black/80"
            style={{ color: noteColor(note, cfg), borderColor: noteColor(note, cfg) }}
            title={`Note ${note.toFixed(2)} · Rohscore ${score}`}
          >
            {note.toFixed(1)}
          </div>
          {onSetPhoto && (
            <button
              type="button"
              onClick={() => setPhotoEdit(true)}
              title="Foto nur für dieses Spiel ändern"
              aria-label="Foto nur für dieses Spiel ändern"
              className={`absolute -bottom-1 -right-1 w-8 h-8 rounded-full grid place-items-center border cursor-pointer ${
                tempPhoto ? 'bg-hl-gold/20 border-hl-gold/60 text-hl-gold' : 'bg-black/75 border-white/25 text-white'
              }`}
            >
              <Camera className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="mt-2.5 flex items-start gap-1.5">
          <span className="font-display font-black text-lg leading-tight break-words min-w-0 flex-1">{row.playerName}</span>
          {isKeeper ? (
            <span className="shrink-0 mt-0.5 text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider bg-hl-gold/15 border border-hl-gold/40 text-hl-gold">
              TW
            </span>
          ) : (
            onMakeKeeper && (
              <button
                type="button"
                onClick={onMakeKeeper}
                title="In diesem Spiel ins Tor stellen"
                className="shrink-0 mt-0.5 text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider cursor-pointer border border-dashed border-white/20 text-hl-faint hover:text-hl-gold hover:border-hl-gold/50"
              >
                Ins Tor
              </button>
            )
          )}
        </div>
        {/* Unten: „Spielt nicht" links, rechts Tore, Vorlagen und getrackte Aktionen dieses Spiels. */}
        <div className="mt-1.5 flex items-center gap-2 min-w-0">
          {outBtn && <div className="min-w-0">{outBtn}</div>}
          {/* Zwei Zeilen untereinander, damit die Karte nicht breiter wird:
              oben Tore + Vorlagen, darunter die getrackten Aktionen. */}
          <div
            className="ml-auto shrink-0 flex flex-col items-end gap-1 text-[11.5px] font-black tabular-nums text-white leading-none whitespace-nowrap"
            title={`${row.counts.goal || 0} Tore · ${row.counts.assist || 0} Vorlagen · ${actionCount(row.counts)} getrackte Aktionen`}
          >
            <div className="flex items-center gap-2">
              <span>⚽ {row.counts.goal || 0}</span>
              <span>🅰️ {row.counts.assist || 0}</span>
            </div>
            <span className="text-hl-soft font-bold">Aktionen: {actionCount(row.counts)}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`hl-card p-2 flex flex-col lg:flex-row gap-2 min-w-0 ${out ? 'border-dashed !border-rose-400/40' : ''}`}>
      {photoOpen && displayImage && (
        <PhotoLightbox url={displayImage} name={row.playerName} onClose={() => setPhotoOpen(false)} />
      )}
      {photoEdit && onSetPhoto && (
        <PhotoEditDialog
          current={displayImage}
          original={row.imageUrl}
          name={row.playerName}
          hasOverride={!!tempPhoto}
          onPick={(url) => {
            onSetPhoto(url);
            setPhotoEdit(false);
          }}
          onReset={() => onSetPhoto(null)}
          onClose={() => setPhotoEdit(false)}
        />
      )}
      {/* Identität */}
      {/* Breite wächst mit dem Namen mit (feste 16rem schnitten lange Namen ab,
          egal wie groß der Monitor war) – nach oben gedeckelt, damit die
          Aktions-Tasten genug Platz behalten. */}
      <div className="lg:w-auto lg:min-w-[15rem] lg:max-w-[22rem] shrink-0 flex items-center gap-2.5 px-1">
        {/* Großes Foto – damit beim Tracken sofort klar ist, wer gemeint ist,
            ohne auf der Website nachschlagen zu müssen. */}
        <div className="relative w-20 h-20 sm:w-24 sm:h-24 shrink-0">
          <div
            className={`w-full h-full rounded-xl overflow-hidden bg-white/5 border grid place-items-center ${
              tempPhoto ? 'border-hl-gold/60' : 'border-white/10'
            }`}
          >
            {displayImage ? (
              <button
                type="button"
                onClick={() => setPhotoOpen(true)}
                title="Foto groß ansehen"
                className="w-full h-full cursor-zoom-in"
              >
                <img src={displayImage} alt={row.playerName} loading="lazy" className="w-full h-full object-cover" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPhotoEdit(true)}
                title="Foto für dieses Spiel setzen"
                className="w-full h-full cursor-pointer font-display font-black text-hl-faint text-xl"
              >
                {row.playerName.trim().slice(0, 2).toUpperCase()}
              </button>
            )}
          </div>
          {onSetPhoto && (
            <button
              type="button"
              onClick={() => setPhotoEdit(true)}
              title="Foto nur für dieses Spiel ändern"
              aria-label="Foto nur für dieses Spiel ändern"
              className={`absolute -bottom-1 -right-1 w-7 h-7 rounded-full grid place-items-center border cursor-pointer transition-colors ${
                tempPhoto
                  ? 'bg-hl-gold/20 border-hl-gold/60 text-hl-gold'
                  : 'bg-black/70 border-white/25 text-white hover:bg-black/85'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            if (!onSetNumber) return;
            const cur = typeof displayNumber === 'number' ? String(displayNumber) : '';
            const input = window.prompt(
              'Trikotnummer nur fürs Tracking (Kader/Backend bleiben unverändert).\nLeer lassen = zurück zur Kadernummer:',
              cur
            );
            if (input === null) return;
            const t = input.trim();
            if (!t) return onSetNumber(null);
            const n = Number(t);
            if (!Number.isFinite(n) || n < 0 || n > 999) return;
            onSetNumber(Math.floor(n));
          }}
          title={
            tempNumber
              ? `Tracking-Nummer ${displayNumber} (nur für heute – nicht im Kader). Tippen zum Ändern.`
              : typeof displayNumber === 'number'
                ? `Trikotnummer ${displayNumber}. Tippen, um sie nur fürs Tracking zu ändern.`
                : 'Keine Nummer. Tippen, um eine fürs Tracking zu setzen.'
          }
          className={`w-10 h-10 rounded-full grid place-items-center font-black text-lg shrink-0 tabular-nums cursor-pointer border ${
            tempNumber
              ? 'bg-hl-gold/15 border-hl-gold/50 text-hl-gold'
              : 'bg-brand-accent/12 border-brand-accent/25 text-brand-accent-light'
          }`}
        >
          {typeof displayNumber === 'number' ? displayNumber : '–'}
        </button>
        <div className="min-w-0 flex-1">
          <div className="font-display font-black text-[17px] leading-tight break-words">{row.playerName}</div>
          {tempNumber ? (
            <div className="text-[9px] text-hl-gold leading-tight mt-0.5">Tracking-Nummer (nicht im Kader)</div>
          ) : (
            typeof displayNumber !== 'number' && (
              <div className="text-[9px] text-hl-faint leading-tight mt-0.5">noch keine Nummer – tippen zum Setzen</div>
            )
          )}
          <div className="flex items-center gap-2 mt-0.5">
            <span
              className="font-display font-black tabular-nums text-[17px] leading-none"
              style={{ color: noteColor(note, cfg) }}
              title={`Rohscore ${score}`}
            >
              {note.toFixed(1)}
            </span>
            {outBtn}
            <button
              onClick={onToggleRole}
              title="Rolle wechseln (Feld/Torwart)"
              className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider cursor-pointer border ${
                isKeeper ? 'bg-hl-gold/15 border-hl-gold/40 text-hl-gold' : 'bg-white/5 border-white/10 text-hl-faint'
              }`}
            >
              {isKeeper ? 'Torwart' : 'Feld'}
            </button>
          </div>
          {noAction && <div className="text-[9px] text-hl-faint leading-tight mt-1">0 Aktionen – zählt (noch) nicht als Einsatz</div>}
        </div>
      </div>

      {out ? (
        <div className="flex-1 min-w-0 rounded-lg border border-dashed border-rose-400/30 bg-rose-500/[.06] px-3 py-3 text-xs text-rose-200/90 flex items-center">
          Hat dieses Spiel nicht gespielt – zählt weder bei „pro Spiel" noch bei Spielen/Siegquote. Mit „Spielt nicht ✕" wieder einwechseln.
        </div>
      ) : (
      /* Aktions-Gruppen */
      <div className="flex-1 min-w-0 flex flex-wrap gap-x-2 gap-y-1.5">
        {groups.map((g) => {
          const acts = actionsOf(g);
          if (!acts.length) return null;
          return (
            <div key={g} className="min-w-[116px] lg:min-w-[280px] flex-1">
              <div className="text-[9px] font-black uppercase tracking-[.14em] text-hl-dim mb-1 pl-0.5">{g}</div>
              <div className="grid grid-cols-2 gap-1">
                {acts.map((a) => {
                  // Ein Tor IST ein Torschuss: der Torschuss-Zähler zeigt shot_on + Tore
                  // (sichtbar mitzählend beim Tor-Klick). Gespeichert bleibt beides
                  // getrennt – die Auswertung zählt das Tor nur einmal als Schuss.
                  const value = a.key === 'shot_on' ? (row.counts.shot_on || 0) + (row.counts.goal || 0) : row.counts[a.key] || 0;
                  return <ActionPill key={a.key} meta={a} value={value} onDelta={(d) => onDelta(a.key, d)} />;
                })}
              </div>
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}

// Status-Taste je Spiel: Antippen öffnet ein kleines Menü mit Offen /
// Wird getrackt (gelb, leuchtet) / Fertig (grün) – jeder Zustand ist direkt
// wählbar, also auch ein versehentliches „Wird getrackt" wieder rückgängig.
// „Fertig" erst ab MIN_DONE_ACTIONS erfassten Aktionen. Für alle Geräte sichtbar.
function TrackStatusButton({
  entry,
  actions,
  onChange,
}: {
  entry?: { status: TrackStatus; by: string; at: string };
  actions: number; // erfasste Aktionen in diesem Spiel
  onChange: (status: TrackStatus | null) => void;
}) {
  const st = entry?.status ?? null;
  const [menu, setMenu] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  useBackClose(menu !== null, () => setMenu(null));
  const canFinish = actions >= MIN_DONE_ACTIONS;
  const open = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - r.right);
    // Unten zu wenig Platz (z. B. beim letzten Spiel der Liste) → nach OBEN aufklappen.
    const MENU_H = 230;
    const below = window.innerHeight - r.bottom;
    if (below < MENU_H + 12 && r.top > below) setMenu({ bottom: window.innerHeight - r.top + 6, right });
    else setMenu({ top: r.bottom + 6, right });
  };
  const pick = (next: TrackStatus | null) => {
    setMenu(null);
    if (next !== st) onChange(next);
  };
  const by = entry?.by ? ` · ${entry.by.split(/\s+/)[0]}` : '';
  const title =
    st === 'tracking'
      ? `Wird gerade getrackt${entry?.by ? ` von ${entry.by}` : ''} – tippen zum Ändern`
      : st === 'done'
        ? `Fertig getrackt${entry?.by ? ` (${entry.by})` : ''} – tippen zum Ändern`
        : 'Tracking-Status setzen (sehen alle)';
  const cls =
    st === 'tracking'
      ? 'bg-yellow-400/20 border-yellow-400/80 text-yellow-300 shadow-[0_0_16px_rgba(250,204,21,.55)]'
      : st === 'done'
        ? 'bg-hl-green/15 border-hl-green/50 text-hl-green'
        : 'bg-white/5 border-white/10 text-hl-mute hover:text-hl-text';
  const dot = (
    <span className="relative grid place-items-center w-3.5 h-3.5">
      <span className="absolute inset-0 rounded-full bg-yellow-300/60 animate-ping" />
      <span className="relative w-2 h-2 rounded-full bg-yellow-300" />
    </span>
  );
  const option = (value: TrackStatus | null, icon: React.ReactNode, label: string, hint: string, color: string, disabled = false) => (
    <button
      type="button"
      onClick={() => !disabled && pick(value)}
      disabled={disabled}
      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-colors ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'hover:bg-white/[.07] cursor-pointer'
      } ${st === value ? 'bg-white/[.06]' : ''}`}
    >
      <span className={`shrink-0 ${color}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className={`block text-xs font-bold uppercase tracking-wider ${color}`}>{label}</span>
        <span className="block text-[10px] text-hl-dim leading-snug">{hint}</span>
      </span>
      {st === value && <Check className="w-3.5 h-3.5 text-hl-text shrink-0" />}
    </button>
  );
  return (
    <>
      <button
        onClick={open}
        title={title}
        className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 border cursor-pointer transition-colors ${cls}`}
      >
        {st === 'done' ? <CircleCheck className="w-3.5 h-3.5" /> : st === 'tracking' ? dot : <CircleDashed className="w-3.5 h-3.5" />}
        <span className={st === null ? 'hidden sm:inline' : 'hidden sm:inline max-w-[140px] truncate'}>
          {st === 'tracking' ? `Wird getrackt${by}` : st === 'done' ? 'Fertig' : 'Offen'}
        </span>
        <ChevronDown className="w-3 h-3 opacity-70" />
      </button>
      {menu &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[90]" onClick={() => setMenu(null)} />
            <div
              className="hl-modal-card z-[91] w-60 max-w-[calc(100vw-16px)] rounded-xl border border-white/15 p-1.5 pt-2.5 shadow-2xl overflow-hidden"
              style={{ position: 'fixed', top: menu.top, bottom: menu.bottom, right: menu.right, maxHeight: 'calc(100dvh - 16px)', overflowY: 'auto' }}
            >
              {option(null, <CircleDashed className="w-4 h-4" />, 'Offen', 'Niemand trackt dieses Spiel', 'text-hl-mute')}
              {option('tracking', dot, 'Wird getrackt', 'Ich bin gerade an diesem Spiel dran', 'text-yellow-300')}
              {option(
                'done',
                <CircleCheck className="w-4 h-4" />,
                'Fertig',
                canFinish ? 'Komplett getrackt' : `Erst ab ${MIN_DONE_ACTIONS} erfassten Aktionen (bisher ${actions})`,
                'text-hl-green',
                !canFinish && st !== 'done'
              )}
            </div>
          </>,
          document.body
        )}
    </>
  );
}

// Eine große farbige Aktions-Taste: Linksklick +1, Rechtsklick −1, am Handy
// lang drücken = −1.
function ActionPill({ meta, value, onDelta }: { meta: ActionMeta; value: number; onDelta: (delta: number) => void }) {
  const longPressed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startTouch = () => {
    longPressed.current = false;
    timer.current = setTimeout(() => {
      longPressed.current = true;
      onDelta(-1);
      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(12);
    }, 380);
  };
  const endTouch = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };
  return (
    <button
      type="button"
      onClick={() => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        onDelta(1);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onDelta(-1);
      }}
      onTouchStart={startTouch}
      onTouchEnd={endTouch}
      onTouchMove={endTouch}
      title={`${meta.label}${meta.hint ? ` (${meta.hint})` : ''} · Linksklick +1 · Rechtsklick −1`}
      className={`h-10 rounded-lg border px-2 grid grid-cols-[16px_1fr_auto] items-center gap-1 text-left select-none active:scale-95 transition outline-none focus:ring-2 focus:ring-brand-accent/50 ${toneClass(
        meta.tone
      )}`}
    >
      <span className="text-[15px] leading-none text-center">{meta.icon}</span>
      <span className="text-[9px] font-bold leading-[1.05] uppercase tracking-wide overflow-hidden line-clamp-2">{meta.label}</span>
      <span className="font-display font-black tabular-nums text-[15px]">{value}</span>
    </button>
  );
}

function toneClass(tone: ActionTone): string {
  switch (tone) {
    case 'positive':
      return 'bg-hl-green/12 border-hl-green/35 text-hl-green';
    case 'negative':
      return 'bg-hl-red/12 border-hl-red/35 text-hl-red';
    case 'special':
      return 'bg-hl-gold/12 border-hl-gold/35 text-hl-gold';
    case 'goal':
      return 'bg-lime-500/15 border-lime-500/55 text-lime-500';
    default:
      return 'bg-white/[.05] border-white/12 text-hl-soft';
  }
}

function TeamBadge({ team, size = 'md' }: { team?: Team; size?: 'sm' | 'md' }) {
  // sm = direkt neben dem Teamnamen in einer Textzeile, md = eigenständig.
  const box = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  if (!team) return <div className={`${box} rounded-lg bg-white/5 shrink-0`} />;
  return team.logoUrl ? (
    <img src={team.logoUrl} alt="" className={`${box} rounded-lg object-contain shrink-0`} />
  ) : (
    <div className={`${box} rounded-lg grid place-items-center text-sm shrink-0`} style={{ background: `${team.logoColor}22`, color: readable(team.logoColor) }}>
      {team.logoIcon || '⚽'}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Anwesenheit: wer war heute da? (schreibt in die Abend-Aufstellung)
// ---------------------------------------------------------------------------
function AttendancePanel({
  teamIds,
  resolveTeam,
  roster,
  rk,
  absentByTeam,
  onClose,
  onSave,
}: {
  teamIds: string[];
  resolveTeam: (key: string) => Team | undefined;
  roster: RosterMap;
  rk: string;
  absentByTeam?: Record<string, Set<string>>; // ausdrücklich abwesend (aus den Spielen)
  onClose: () => void;
  onSave: (teams: EveningRoster['teams'], minutes: number) => void;
}) {
  useBackClose(true, onClose);
  const minutes = roster[rk]?.minutes ?? 7;
  const [sel, setSel] = useState<Record<string, { present: Set<string>; keeper?: string }>>(() => {
    const init: Record<string, { present: Set<string>; keeper?: string }> = {};
    teamIds.forEach((tid) => {
      const squad = resolveTeam(tid)?.spielerliste ?? [];
      const rt = roster[rk]?.teams?.[tid];
      const present = rt?.present && rt.present.length ? new Set(rt.present) : new Set(squad.map((p) => p.name));
      // Erst nach dem Speichern in den Kader gekommen (nicht als abwesend
      // eingetragen) ⇒ als „da" vorbelegen, genau wie im Tracker angezeigt.
      if (rt?.present && rt.present.length && absentByTeam) {
        squad.forEach((p) => {
          if (!present.has(p.name) && !absentByTeam[tid]?.has(p.name)) present.add(p.name);
        });
      }
      // Abend-Torwart; sonst der erste markierte Torwart, der da ist (mehrere möglich).
      const keeper = rt?.goalkeeper ?? squad.find((p) => p.goalkeeper && present.has(p.name))?.name;
      init[tid] = { present, keeper: keeper && present.has(keeper) ? keeper : undefined };
    });
    return init;
  });

  const toggle = (tid: string, name: string) =>
    setSel((s) => {
      const present = new Set(s[tid].present);
      if (present.has(name)) present.delete(name);
      else present.add(name);
      let keeper = s[tid].keeper;
      if (keeper && !present.has(keeper)) keeper = undefined;
      return { ...s, [tid]: { present, keeper } };
    });

  const setKeeper = (tid: string, name: string) =>
    setSel((s) => {
      const present = new Set(s[tid].present);
      present.add(name); // Torwart ist zwingend anwesend
      return { ...s, [tid]: { present, keeper: s[tid].keeper === name ? undefined : name } };
    });

  const save = () => {
    const teams: EveningRoster['teams'] = {};
    teamIds.forEach((tid) => {
      const cur = sel[tid];
      teams[tid] = { present: [...cur.present], ...(cur.keeper ? { goalkeeper: cur.keeper } : {}) };
    });
    onSave(teams, minutes);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="hl-modal-card relative w-full sm:max-w-2xl max-h-[90vh] rounded-t-3xl sm:rounded-3xl border border-white/10 overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div>
            <h2 className="font-display font-black uppercase tracking-tight text-lg">Wer ist heute da?</h2>
            <p className="text-[11px] text-hl-dim">Abwesende werden im Tracker ausgeblendet · TW = Torwart</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 grid place-items-center rounded-lg hover:bg-white/10 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 space-y-6">
          {teamIds.map((tid) => {
            const team = resolveTeam(tid);
            const squad = team?.spielerliste ?? [];
            const cur = sel[tid];
            return (
              <section key={tid}>
                <div className="flex items-center gap-2 mb-2">
                  <TeamBadge team={team} />
                  <span className="font-display font-black uppercase tracking-tight">{team?.name ?? tid}</span>
                  <span className="text-[11px] text-hl-dim">
                    {cur.present.size}/{squad.length} da
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {squad.map((p) => {
                    const on = cur.present.has(p.name);
                    const isK = cur.keeper === p.name;
                    return (
                      <div
                        key={p.name}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 min-w-0 ${
                          on ? 'border-white/10 bg-white/[.04]' : 'border-white/[.06] opacity-55'
                        }`}
                      >
                        <button onClick={() => toggle(tid, p.name)} className="flex-1 min-w-0 text-left text-sm font-semibold break-words cursor-pointer">
                          <span className={on ? 'text-hl-green' : 'text-hl-faint'}>{on ? '✓' : '–'}</span> {p.name}
                        </button>
                        <button
                          onClick={() => setKeeper(tid, p.name)}
                          title="Als Torwart"
                          className={`shrink-0 text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider cursor-pointer border ${
                            isK ? 'bg-hl-gold/15 border-hl-gold/40 text-hl-gold' : 'bg-white/5 border-white/10 text-hl-faint'
                          }`}
                        >
                          TW
                        </button>
                      </div>
                    );
                  })}
                  {squad.length === 0 && <div className="text-xs text-hl-mute">Kein Kader hinterlegt.</div>}
                </div>
              </section>
            );
          })}
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-white/10">
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider text-hl-mute hover:text-hl-text cursor-pointer">
            Abbrechen
          </button>
          <button
            onClick={save}
            className="px-5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider bg-brand-accent text-brand-dark hover:bg-brand-accent-light transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" /> Übernehmen
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Beispiel-Spieler für die Live-Vorschau der FIFA-Karte. Bewusst drei typische
// Fälle, damit man beim Drehen sofort sieht, ob die Rechnung fair ist:
// ein Top-Spieler, ein Durchschnitt und einer mit ganz wenigen Aktionen
// (letzterer zeigt, ob die Verlässlichkeits-Dämpfung greift).
const PREVIEW_PLAYERS: { name: string; hint: string; games: number; counts: Partial<ActionCounts> }[] = [
  {
    name: 'Top Spieler',
    hint: 'starke Quoten, viel Volumen',
    games: 5,
    counts: {
      pass_ok: 78, pass_fail: 12, key_pass: 6, assist: 2,
      goal: 4, shot_on: 6, shot_miss: 6, shot_blocked_off: 2,
      dribble_won: 14, dribble_lost: 4,
      duel_won: 22, duel_lost: 8, interception: 6, shot_blocked_def: 2,
    },
  },
  {
    name: 'Mittel Kicker',
    hint: 'solider Durchschnitt',
    games: 5,
    counts: {
      pass_ok: 40, pass_fail: 15, key_pass: 2,
      goal: 1, shot_on: 2, shot_miss: 5, shot_blocked_off: 1,
      dribble_won: 5, dribble_lost: 6,
      duel_won: 10, duel_lost: 12, interception: 3,
    },
  },
  {
    name: 'Kurz Drin',
    hint: 'nur wenige Aktionen, alle erfolgreich',
    games: 1,
    counts: {
      pass_ok: 6, pass_fail: 1,
      goal: 1,
      dribble_won: 2,
      duel_won: 2,
    },
  },
];

// Live-Vorschau: rechnet die Beispiel-Spieler mit den GERADE eingestellten
// Werten durch und zeigt echte Karten. So sieht man jede Änderung sofort.
function CardPreview({ cfg, eventMode }: { cfg: ScoringConfig; eventMode: boolean }) {
  const cards = useMemo(
    () =>
      PREVIEW_PLAYERS.map((p) => ({
        ...p,
        card: playerCard({ ...emptyCounts(), ...p.counts }, p.games, 'field', cfg, eventMode),
      })),
    [cfg, eventMode]
  );

  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      {cards.map((c) => (
        <div key={c.name} className="min-w-0">
          <FifaCard card={c.card} name={c.name} />
          <div className="mt-1.5 text-center">
            <div className="text-[10px] font-bold text-hl-soft truncate">{c.name}</div>
            <div className="text-[9px] text-hl-faint leading-tight">{c.hint}</div>
            <div className="text-[9px] text-hl-dim mt-0.5 tabular-nums">
              {c.games} {c.games === 1 ? 'Spiel' : 'Spiele'}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// Schieberegler mit Zahlenfeld – zum Spielen viel angenehmer als nur tippen.
function SliderField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[.03] px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-[11px] font-bold text-hl-soft">{label}</span>
        <input
          type="number"
          step={step}
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
          className="hl-input w-16 text-right px-1.5 py-1 rounded-md text-sm tabular-nums shrink-0"
        />
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full accent-brand-accent cursor-pointer"
      />
      {hint && <div className="text-[10px] text-hl-faint mt-1 leading-snug">{hint}</div>}
    </div>
  );
}

// Aufklappbare Gruppe – hält das Fenster aufgeräumt, Details nur bei Bedarf.
function Collapse({
  title,
  subtitle,
  defaultOpen = false,
  children,
}: {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl border border-white/10 bg-white/[.02] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left cursor-pointer hover:bg-white/[.03]"
      >
        <span className="min-w-0">
          <span className="block text-[12px] font-black uppercase tracking-wider text-hl-soft truncate">{title}</span>
          {subtitle && <span className="block text-[10px] text-hl-faint truncate">{subtitle}</span>}
        </span>
        <ChevronDown className={`w-4 h-4 shrink-0 text-hl-dim transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-3 pb-3 pt-0.5">{children}</div>}
    </div>
  );
}

// Eine Zeile „Elite-Ziel" für einen Kartenwert: Ziel-Quote, Ziel-Menge und die
// beiden Gewichte — alles frei einstellbar.
function AttrTargetRow({
  label,
  t,
  onChange,
}: {
  label: string;
  t: CardAttrTarget;
  onChange: (key: keyof CardAttrTarget, v: number) => void;
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[.03] px-2.5 py-2">
      <div className="text-[11px] font-bold text-hl-soft mb-1.5">{label}</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <NumField label="Ziel-Quote" value={t.zielQuote} step={0.01} onChange={(v) => onChange('zielQuote', v)} />
        <NumField label="Ziel-Menge" value={t.zielMenge} step={0.5} onChange={(v) => onChange('zielMenge', v)} />
        <NumField label="Gew. Quote" value={t.gewQuote} step={0.05} onChange={(v) => onChange('gewQuote', v)} />
        <NumField label="Gew. Menge" value={t.gewMenge} step={0.05} onChange={(v) => onChange('gewMenge', v)} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// FIFA-Karten-Rechnung – eigenes Fenster mit Live-Vorschau
// ---------------------------------------------------------------------------
function CardTuningPanel({ cfg, onSave, onClose }: { cfg: ScoringConfig; onSave: (c: ScoringConfig) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<ScoringConfig>(cfg);
  const [previewEvent, setPreviewEvent] = useState(true);
  useBackClose(true, onClose);

  type CardNumKey = 'basis' | 'elite' | 'spanne' | 'mengeMax' | 'fullGames' | 'totsStart' | 'neutral';
  const setCard = (key: CardNumKey, v: number) => setDraft((d) => ({ ...d, card: { ...d.card, [key]: v } }));
  const setVoll = (key: keyof ScoringConfig['card']['vollAktionen'], v: number) =>
    setDraft((d) => ({ ...d, card: { ...d.card, vollAktionen: { ...d.card.vollAktionen, [key]: v } } }));
  const setCap = (key: keyof ScoringConfig['card']['caps'], v: number) =>
    setDraft((d) => ({ ...d, card: { ...d.card, caps: { ...d.card.caps, [key]: v } } }));
  const setAttr = (attr: 'sch' | 'dri' | 'def' | 'par' | 'sic' | 'stl', key: keyof CardAttrTarget, v: number) =>
    setDraft((d) => ({ ...d, card: { ...d.card, [attr]: { ...d.card[attr], [key]: v } } }));
  const setPas = (key: keyof ScoringConfig['card']['pas'], v: number) =>
    setDraft((d) => ({ ...d, card: { ...d.card, pas: { ...d.card.pas, [key]: v } } }));

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="hl-modal-card relative w-full sm:max-w-2xl max-h-[92vh] rounded-t-3xl sm:rounded-3xl border border-white/10 overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="min-w-0">
            <h2 className="font-display font-black uppercase tracking-tight text-lg leading-none">FIFA-Karten-Rechnung</h2>
            <p className="text-[11px] text-hl-faint mt-1">Dreh an den Reglern – die Karten oben ändern sich sofort.</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 grid place-items-center rounded-lg hover:bg-white/10 cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {/* Live-Vorschau bleibt beim Scrollen oben stehen */}
          <div className="sticky -top-4 z-10 -mx-5 px-5 pt-1 pb-3 bg-[color:var(--hl-modal-bg,#0c0f0e)]/95 backdrop-blur-sm border-b border-white/10">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="text-[11px] uppercase tracking-[2px] text-hl-dim">Live-Vorschau</h3>
              <div className="flex gap-1">
                {([
                  [true, 'Testspiel'],
                  [false, 'Liga'],
                ] as const).map(([v, l]) => (
                  <button
                    key={l}
                    onClick={() => setPreviewEvent(v)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider cursor-pointer border ${
                      previewEvent === v
                        ? 'bg-white/10 border-white/20 text-hl-text'
                        : 'bg-transparent border-white/10 text-hl-faint hover:text-hl-soft'
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <CardPreview cfg={draft} eventMode={previewEvent} />
            <p className="text-[10px] text-hl-faint mt-2 leading-snug">
              Drei Beispiel-Spieler, gerechnet mit deinen aktuellen Werten. Dreh unten an den Reglern — die
              Karten ändern sich sofort mit.
            </p>
          </div>

          <Collapse
            title="Wie großzügig?"
            subtitle="Die zwei wichtigsten Regler"
            defaultOpen
          >
            <div className="grid sm:grid-cols-2 gap-2">
              <SliderField
                label="Spanne"
                value={draft.card.spanne}
                min={20}
                max={60}
                step={1}
                onChange={(v) => setCard('spanne', v)}
                hint={`„Ziel erreicht" ergibt ${Math.round(draft.card.basis + draft.card.spanne)}. Höher = großzügiger.`}
              />
              <SliderField
                label="Mengen-Deckel"
                value={draft.card.mengeMax}
                min={1}
                max={3}
                step={0.1}
                onChange={(v) => setCard('mengeMax', v)}
                hint={`Volumen zählt bis zum ${draft.card.mengeMax.toFixed(1)}-fachen des Ziels. 1,0 = gar kein Bonus.`}
              />
            </div>
            <p className="text-[11px] text-hl-dim mt-2 leading-relaxed">
              <span className="text-hl-soft font-semibold">Leistung = Basis + Index × Spanne.</span>{' '}
              Bei wenig Aktionen wird der Wert Richtung Neutralwert gezogen (ohne Aktion = Neutralwert).{' '}
              Der Index ist 1,00, wenn ein Spieler das Elite-Ziel genau erreicht. Höchstwert {draft.card.elite}{' '}
              gibt's ab Index{' '}
              <span className="text-hl-soft font-semibold">
                {draft.card.spanne > 0 ? ((draft.card.elite - draft.card.basis) / draft.card.spanne).toFixed(2) : '–'}
              </span>
              .
            </p>
            <div className="grid grid-cols-2 gap-2 mt-2">
              <NumField label="Basis" value={draft.card.basis} step={1} onChange={(v) => setCard('basis', v)} />
              <NumField label="Höchstwert" value={draft.card.elite} step={1} onChange={(v) => setCard('elite', v)} />
              <NumField label="Neutralwert (wenig Daten)" value={draft.card.neutral} step={1} onChange={(v) => setCard('neutral', v)} />
            </div>
          </Collapse>

          <Collapse title="Elite-Ziele je Kartenwert" subtitle="Ab welcher Quote gilt jemand als Weltklasse">
            <div className="space-y-2">
              <AttrTargetRow label="Abschluss (SCH)" t={draft.card.sch} onChange={(k, v) => setAttr('sch', k, v)} />
              <AttrTargetRow label="Dribbling (DRI)" t={draft.card.dri} onChange={(k, v) => setAttr('dri', k, v)} />
              <AttrTargetRow label="Defensive (DEF)" t={draft.card.def} onChange={(k, v) => setAttr('def', k, v)} />
              <AttrTargetRow label="TW Paraden (PAR)" t={draft.card.par} onChange={(k, v) => setAttr('par', k, v)} />
              <AttrTargetRow label="TW Sicherheit (SIC)" t={draft.card.sic} onChange={(k, v) => setAttr('sic', k, v)} />
              <AttrTargetRow label="TW Stellung (STL)" t={draft.card.stl} onChange={(k, v) => setAttr('stl', k, v)} />
            </div>
            <p className="text-[11px] text-hl-dim mt-2 leading-relaxed">
              <b>Ziel-Quote</b> = welche Quote als Weltklasse gilt (0,70 = 70 %). <b>Ziel-Menge</b> = wie viele
              Aktionen pro Spiel dazugehören. <b>Gew.</b> = wie stark Quote bzw. Menge zählt (zusammen
              idealerweise 1,00). <span className="text-hl-soft">Zu streng?</span> Ziel-Quote senken.
            </p>
          </Collapse>

          <Collapse title="Verlässlichkeit" subtitle="Ab wie vielen Aktionen zählt ein Wert voll">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <NumField label="Pässe" value={draft.card.vollAktionen.pas} step={1} onChange={(v) => setVoll('pas', v)} />
              <NumField label="Abschluss" value={draft.card.vollAktionen.sch} step={1} onChange={(v) => setVoll('sch', v)} />
              <NumField label="Dribbling" value={draft.card.vollAktionen.dri} step={1} onChange={(v) => setVoll('dri', v)} />
              <NumField label="Defensive" value={draft.card.vollAktionen.def} step={1} onChange={(v) => setVoll('def', v)} />
              <NumField label="TW Paraden" value={draft.card.vollAktionen.par} step={1} onChange={(v) => setVoll('par', v)} />
              <NumField label="TW Sicherheit" value={draft.card.vollAktionen.sic} step={1} onChange={(v) => setVoll('sic', v)} />
              <NumField label="TW Stellung" value={draft.card.vollAktionen.stl} step={1} onChange={(v) => setVoll('stl', v)} />
            </div>
            <p className="text-[11px] text-hl-dim mt-2 leading-relaxed">
              Schutz gegen kleine Stichproben (siehe „Kurz Drin" in der Vorschau). Bei Dribbling{' '}
              {draft.card.vollAktionen.dri} zählt „2 von 2" nur zu{' '}
              <span className="text-hl-soft font-semibold">
                {Math.round(Math.min(1, Math.sqrt(2 / Math.max(1, draft.card.vollAktionen.dri))) * 100)} %
              </span>
              . <b>Kleiner = großzügiger.</b>
            </p>
          </Collapse>

          <Collapse title="Passspiel (PAS) im Detail" subtitle="Pass-Index, Schlüsselpässe und Assists mischen">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <NumField label="Ziel-Passquote" value={draft.card.pas.zielPassquote} step={0.01} onChange={(v) => setPas('zielPassquote', v)} />
              <NumField label="Pässe/Spiel" value={draft.card.pas.zielPaesseSpiel} step={1} onChange={(v) => setPas('zielPaesseSpiel', v)} />
              <NumField label="Schlüsselp./Sp." value={draft.card.pas.zielKeySpiel} step={0.1} onChange={(v) => setPas('zielKeySpiel', v)} />
              <NumField label="Assists/Spiel" value={draft.card.pas.zielAssistsSpiel} step={0.05} onChange={(v) => setPas('zielAssistsSpiel', v)} />
              <NumField label="Gew. Passindex" value={draft.card.pas.gewPassindex} step={0.05} onChange={(v) => setPas('gewPassindex', v)} />
              <NumField label="Gew. Schlüsselp." value={draft.card.pas.gewKey} step={0.05} onChange={(v) => setPas('gewKey', v)} />
              <NumField label="Gew. Assists" value={draft.card.pas.gewAssist} step={0.05} onChange={(v) => setPas('gewAssist', v)} />
              <NumField label="Gew. Quote" value={draft.card.pas.indexGewQuote} step={0.05} onChange={(v) => setPas('indexGewQuote', v)} />
              <NumField label="Gew. Menge" value={draft.card.pas.indexGewMenge} step={0.05} onChange={(v) => setPas('indexGewMenge', v)} />
            </div>
          </Collapse>

          <Collapse title="Spiele-Deckel (nur Liga)" subtitle="Obergrenze je nach Anzahl Spiele">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <NumField label="1–2 Sp." value={draft.card.caps.g1_2} step={1} onChange={(v) => setCap('g1_2', v)} />
              <NumField label="3–4 Sp." value={draft.card.caps.g3_4} step={1} onChange={(v) => setCap('g3_4', v)} />
              <NumField label="5–7 Sp." value={draft.card.caps.g5_7} step={1} onChange={(v) => setCap('g5_7', v)} />
              <NumField label="ab 8 Sp." value={draft.card.caps.g8plus} step={1} onChange={(v) => setCap('g8plus', v)} />
              <NumField label="voll ab Sp." value={draft.card.fullGames} step={1} onChange={(v) => setCard('fullGames', v)} />
            </div>
            <p className="text-[11px] text-hl-dim mt-2 leading-relaxed">
              Gilt <b>nur in der Liga</b> — beim Testspieltag zählen die echten Stats ohne Spiele-Deckel. Oben in
              der Vorschau umschaltbar.
            </p>
          </Collapse>

          <Collapse title="Kartenstufen" subtitle="Ab welchem Gesamtwert Silber, Gold, Hero">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <NumField label="Silber" value={draft.tiers.silber} step={1} onChange={(v) => setDraft((d) => ({ ...d, tiers: { ...d.tiers, silber: v } }))} />
              <NumField label="Gold" value={draft.tiers.gold} step={1} onChange={(v) => setDraft((d) => ({ ...d, tiers: { ...d.tiers, gold: v } }))} />
              <NumField label="Hero" value={draft.tiers.hero} step={1} onChange={(v) => setDraft((d) => ({ ...d, tiers: { ...d.tiers, hero: v } }))} />
              <NumField label="TOTS" value={draft.tiers.tots} step={1} onChange={(v) => setDraft((d) => ({ ...d, tiers: { ...d.tiers, tots: v } }))} />
            </div>
            <p className="text-[11px] text-hl-dim mt-2 leading-relaxed">
              Bronze ist die Standardstufe. TOTS vergebt ihr manuell — automatisch erreicht niemand mehr als den
              Höchstwert.
            </p>
          </Collapse>

          <button
            onClick={() => {
              if (!window.confirm('Alle FIFA-Karten-Werte auf die Standardwerte zurücksetzen?')) return;
              setDraft((d) => ({ ...d, card: DEFAULT_SCORING.card, tiers: DEFAULT_SCORING.tiers }));
            }}
            className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-hl-mute hover:text-hl-text cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Auf Standard zurücksetzen
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-4 border-t border-white/10">
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider text-hl-mute hover:text-hl-text cursor-pointer">
            Abbrechen
          </button>
          <button
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="px-5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider bg-brand-accent text-brand-dark hover:bg-brand-accent-light transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" /> Speichern
          </button>
        </div>
      </div>
    </div>
  );
}

// Score-Einstellungen
// ---------------------------------------------------------------------------
function ScoringPanel({ cfg, onSave, onClose }: { cfg: ScoringConfig; onSave: (c: ScoringConfig) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<ScoringConfig>(cfg);
  const [exporting, setExporting] = useState(false);
  useBackClose(true, onClose);

  const setPoint = (key: keyof ActionCounts, v: number) => setDraft((d) => ({ ...d, points: { ...d.points, [key]: v } }));

  // --- FIFA-Karten-Regler ---------------------------------------------------
  type CardNumKey = 'basis' | 'elite' | 'spanne' | 'mengeMax' | 'fullGames' | 'totsStart';
  const setCard = (key: CardNumKey, v: number) => setDraft((d) => ({ ...d, card: { ...d.card, [key]: v } }));
  const setVoll = (key: keyof ScoringConfig['card']['vollAktionen'], v: number) =>
    setDraft((d) => ({ ...d, card: { ...d.card, vollAktionen: { ...d.card.vollAktionen, [key]: v } } }));
  const setCap = (key: keyof ScoringConfig['card']['caps'], v: number) =>
    setDraft((d) => ({ ...d, card: { ...d.card, caps: { ...d.card.caps, [key]: v } } }));
  const setAttr = (attr: 'sch' | 'dri' | 'def' | 'par' | 'sic' | 'stl', key: keyof CardAttrTarget, v: number) =>
    setDraft((d) => ({ ...d, card: { ...d.card, [attr]: { ...d.card[attr], [key]: v } } }));
  const setPas = (key: keyof ScoringConfig['card']['pas'], v: number) =>
    setDraft((d) => ({ ...d, card: { ...d.card, pas: { ...d.card.pas, [key]: v } } }));

  // Diese Einstellungen zusätzlich ins Google Sheet („Score-Einstellungen") kopieren,
  // damit die Excel-Rechnung mit unserer übereinstimmt. Speichert vorher für die Website.
  const pushToSheet = async () => {
    if (!window.confirm('Diese Score-Einstellungen ins Google Sheet („Score-Einstellungen") übernehmen?\n\nDie Punkte, Rating-Regler und Mindestwerte werden dort überschrieben.')) return;
    setExporting(true);
    try {
      onSave(draft); // gleiche Werte auch für die Website übernehmen
      const r = await exportScoringToSheet(draft);
      let msg = `✅ In Excel übernommen (Blatt „${r.sheet}").\n\nGesetzte Zellen: ${r.written}\nZugeordnete Werte: ${r.matched}`;
      if (r.unmatched?.length) msg += `\n\n⚠️ Nicht gefunden: ${r.unmatched.join(', ')}`;
      window.alert(msg);
    } catch (e) {
      window.alert('❌ ' + (e instanceof Error ? e.message : 'Übernahme fehlgeschlagen'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="hl-modal-card relative w-full sm:max-w-2xl max-h-[90vh] rounded-t-3xl sm:rounded-3xl border border-white/10 overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h2 className="font-display font-black uppercase tracking-tight text-lg">Score-Einstellungen</h2>
          <button onClick={onClose} className="w-8 h-8 grid place-items-center rounded-lg hover:bg-white/10 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>


        <div className="overflow-y-auto px-5 py-4 space-y-6">
          {/* Vorschlag (Dez. 2026): positive Aktionen +30 %, Torhüter neu ausbalanciert –
              Spieler des Tages ~9, Ø-Spiel ~7. Füllt nur aus, gespeichert wird erst mit „Speichern". */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E9C46A]/35 bg-[#E9C46A]/[.06] px-3 py-2.5">
            <span className="min-w-0 flex-1 text-[11.5px] text-hl-soft">Vorschlag: positive Aktionen +30 %, Paraden deutlich stärker. „Stand Spieltag 2" = alles wie vorher (ohne Bremse/Hattrick).</span>
            <button
              type="button"
              onClick={() =>
                setDraft((d) => ({
                  ...d,
                  cleanSheetBonus: 0.25,
                  points: {
                    ...d.points,
                    goal: 0.96,
                    assist: 0.52,
                    key_pass: 0.2,
                    pass_ok: 0.1,
                    shot_on: 0.13,
                    dribble_won: 0.17,
                    duel_won: 0.1,
                    interception: 0.17,
                    shot_blocked_def: 0.21,
                    penalty_goal: 0.26,
                    penalty_save: 0.52,
                    save: 0.22,
                    save_top: 0.08,
                    gk_position_save: 0.08,
                    gk_goal_against: -0.2,
                  },
                }))
              }
              className="shrink-0 px-3 py-1.5 rounded-lg border border-[#E9C46A]/50 bg-[#E9C46A]/15 text-[#E9C46A] text-[11px] font-black uppercase tracking-wider cursor-pointer hover:bg-[#E9C46A]/25"
            >
              Vorschlag einsetzen
            </button>
            {/* Zurück auf den kompletten Stand nach Spieltag 2 (gespeicherte Werte bis
                30.11.2026): alte Punkte, Zu-null 0,40, KEINE Bremse, KEIN Hattrick-Bonus. */}
            <button
              type="button"
              onClick={() =>
                setDraft((d) => ({
                  ...d,
                  cleanSheetBonus: 0.4,
                  hattrickBonus: 0,
                  rating: { ...d.rating, knee: d.rating.max, tenAt: 12.5 },
                  points: {
                    ...d.points,
                    goal: 0.74,
                    assist: 0.4,
                    key_pass: 0.15,
                    pass_ok: 0.08,
                    shot_on: 0.1,
                    dribble_won: 0.13,
                    duel_won: 0.08,
                    interception: 0.13,
                    shot_blocked_def: 0.16,
                    penalty_goal: 0.2,
                    penalty_save: 0.4,
                    save: 0.06,
                    save_top: 0.03,
                    gk_position_save: 0.06,
                    gk_goal_against: -0.11,
                  },
                }))
              }
              className="shrink-0 px-3 py-1.5 rounded-lg border border-white/15 bg-white/[.04] text-hl-soft text-[11px] font-black uppercase tracking-wider cursor-pointer hover:bg-white/10"
            >
              Stand Spieltag 2
            </button>
          </div>
          <section>
            <h3 className="text-[11px] uppercase tracking-[2px] text-hl-dim mb-2">Note je Aktion</h3>
            <p className="text-[11px] text-hl-dim mb-2 leading-relaxed">
              Jeder Wert ist direkt die Änderung der Note: Tor <b>+1,00</b> heißt, die Note steigt um 1,00. Verlorener Zweikampf
              <b> −0,06</b> heißt, sie sinkt um 0,06. Kein Faktor, nichts Verstecktes.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {ACTION_META.map((a) => (
                <label key={a.key} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[.03] px-2.5 py-1.5 min-w-0">
                  <span className="text-[11px] text-hl-soft truncate min-w-0" title={a.label}>
                    {a.label}
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    value={draft.points[a.key]}
                    onChange={(e) => setPoint(a.key, parseFloat(e.target.value) || 0)}
                    className="hl-input w-16 text-right px-1.5 py-1 rounded-md text-sm tabular-nums"
                  />
                </label>
              ))}
            </div>
          </section>

          <section>
            <h3 className="text-[11px] uppercase tracking-[2px] text-hl-dim mb-2">Note</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <NumField label="Start" value={draft.rating.base} step={0.1} onChange={(v) => setDraft((d) => ({ ...d, rating: { ...d.rating, base: v } }))} />
              <NumField label="Minimum" value={draft.rating.min} step={0.5} onChange={(v) => setDraft((d) => ({ ...d, rating: { ...d.rating, min: v } }))} />
              <NumField label="Maximum" value={draft.rating.max} step={0.5} onChange={(v) => setDraft((d) => ({ ...d, rating: { ...d.rating, max: v } }))} />
              <NumField label="Ab hier schwerer" value={draft.rating.knee ?? 8.5} step={0.5} onChange={(v) => setDraft((d) => ({ ...d, rating: { ...d.rating, knee: v } }))} />
              <NumField label="10,0 ab (linear)" value={draft.rating.tenAt ?? 12.5} step={0.5} onChange={(v) => setDraft((d) => ({ ...d, rating: { ...d.rating, tenAt: v } }))} />
              <NumField label="Hattrick-Bonus" value={draft.hattrickBonus ?? 0.8} step={0.1} onChange={(v) => setDraft((d) => ({ ...d, hattrickBonus: v }))} />
            </div>
            <p className="text-[11px] text-hl-dim mt-2 leading-relaxed">
              Note eines Spiels = <b>Start</b> + Summe aller Aktionen oben (+ <b>Hattrick-Bonus</b> ab 3 Toren), begrenzt auf
              Minimum–Maximum. Über <b>„Ab hier schwerer"</b> zählt jede Aktion nur noch anteilig: die 10,0 gibt es erst ab der linearen
              Note <b>„10,0 ab"</b> (z. B. 4 Tore + 1 Vorlage). „Ab hier schwerer" = Maximum: Bremse aus.
              Wirkt sofort auf alle Noten – auch rückwirkend.
            </p>
          </section>

          <section>
            <h3 className="text-[11px] uppercase tracking-[2px] text-hl-dim mb-2">Mindestwerte fürs Leaderboard</h3>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <NumField label="Spiele" value={draft.minimums.apps} step={1} onChange={(v) => setDraft((d) => ({ ...d, minimums: { ...d.minimums, apps: v } }))} />
              <NumField label="Pässe" value={draft.minimums.passes} step={1} onChange={(v) => setDraft((d) => ({ ...d, minimums: { ...d.minimums, passes: v } }))} />
              <NumField label="Schüsse" value={draft.minimums.shots} step={1} onChange={(v) => setDraft((d) => ({ ...d, minimums: { ...d.minimums, shots: v } }))} />
              <NumField label="Zweik." value={draft.minimums.duels} step={1} onChange={(v) => setDraft((d) => ({ ...d, minimums: { ...d.minimums, duels: v } }))} />
              <NumField label="Torwart" value={draft.minimums.gk} step={1} onChange={(v) => setDraft((d) => ({ ...d, minimums: { ...d.minimums, gk: v } }))} />
            </div>
          </section>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-4 border-t border-white/10">
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider text-hl-mute hover:text-hl-text cursor-pointer">
            Abbrechen
          </button>
          <button
            onClick={pushToSheet}
            disabled={exporting}
            title="Diese Einstellungen ins Google Sheet kopieren"
            className="px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider border border-white/10 bg-white/5 text-hl-soft hover:text-white transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> {exporting ? 'Übernehme…' : 'In Excel übernehmen'}
          </button>
          <button
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="px-5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider bg-brand-accent text-brand-dark hover:bg-brand-accent-light transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" /> Speichern
          </button>
        </div>
      </div>
    </div>
  );
}

function NumField({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wider text-hl-dim">{label}</span>
      <input type="number" step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value) || 0)} className="hl-input px-2 py-1.5 rounded-lg text-sm tabular-nums" />
    </label>
  );
}

// --- Helfer -----------------------------------------------------------------
function anyCount(c: ActionCounts): boolean {
  return Object.values(c).some((v) => v > 0);
}

function noteColor(note: number, cfg: ScoringConfig): string {
  const span = cfg.rating.max - cfg.rating.min || 1;
  const t = Math.max(0, Math.min(1, (note - cfg.rating.min) / span));
  if (t < 0.5) return '#FF5442';
  if (t < 0.7) return '#E9C46A';
  return '#43E5A0';
}
