import React, { useEffect, useMemo, useState } from 'react';
import { usePolling } from '../lib/usePolling';
import { AnimatePresence, motion } from 'motion/react';
import { Shield, ArrowLeft, LogOut, Plus, X, Play, Pause, Square, Users, Star, Check, RefreshCw } from 'lucide-react';
import { EveningRoster, EventProtocolEntry, EventProtocolType, Match, RefereeMatchPatch, RosterMap, SessionUser, Team } from '../types';
import { useCountdown, formatClock } from './ui';
import { GAME_MINUTES } from '../lib/matchTiming';
import { useBackClose } from '../lib/backStack';
import { logLeagueProtocol } from '../lib/leagueProtocol';

interface RefereeModeProps {
  user: SessionUser;
  teams: Team[];
  matches: Match[]; // Spiele der aktuellen Saison
  seasonId: string;
  roster: RosterMap;
  onUpdateMatch: (matchId: string, patch: Partial<Match>) => Promise<boolean>;
  onSaveRoster: (
    seasonId: string,
    matchday: number,
    minutes: number,
    teams: EveningRoster['teams'],
    numbers?: Record<string, Record<string, number | null>>
  ) => Promise<boolean>;
  onRefresh: () => Promise<unknown> | void;
  onLogout: () => void;
  onExit?: () => void; // nur für Admins: Schiedsrichtermodus verlassen (zurück zur Seite)
  // Optional: aktives Testspiel/Event (synthetische Teams/Matches wie die Liga),
  // damit Schiedsrichter auch Event-Spiele live pfeifen können.
  eventTeams?: Team[];
  eventMatches?: Match[];
  eventLabel?: string;
  onUpdateEventMatch?: (matchId: string, patch: RefereeMatchPatch) => Promise<boolean>;
  // Anwesenheit + Spieldauer fürs Testspiel setzen (schreibt Abwesende/Torwart/
  // Dauer auf die Event-Spiele – wirkt auch im Statistik-Center).
  onSaveEventAttendance?: (minutes: number, teams: EveningRoster['teams']) => Promise<boolean>;
}

const DEFAULT_MINUTES = GAME_MINUTES;

// Auswahl-Eintrag im Spieler-Picker: Name + optionale Trikotnummer.
type PickPlayer = { name: string; number?: number };

export default function RefereeMode({
  user,
  teams,
  matches,
  seasonId,
  roster,
  onUpdateMatch,
  onSaveRoster,
  onRefresh,
  onLogout,
  onExit,
  eventTeams,
  eventMatches,
  eventLabel,
  onUpdateEventMatch,
  onSaveEventAttendance,
}: RefereeModeProps) {
  const hasEvent = !!(eventMatches && eventMatches.length && onUpdateEventMatch);
  const [mode, setMode] = useState<'liga' | 'event'>('liga');
  const isEvent = mode === 'event' && hasEvent;

  // Aktive Datenquelle je nach Modus (Liga oder Testspiel).
  const curTeams = isEvent ? (eventTeams ?? []) : teams;
  const curMatches = isEvent ? (eventMatches ?? []) : matches;
  const curUpdate = isEvent ? onUpdateEventMatch! : onUpdateMatch;

  const teamById = useMemo(() => new Map(curTeams.map((t) => [t.id, t])), [curTeams]);
  const teamName = (id: string) => teamById.get(id)?.name ?? id;

  // Vorhandene Spieltage/Blöcke aufsteigend (1 → n), damit die Leiste von links
  // nach rechts ansteigt. Vorausgewählt bleibt der neueste (höchste).
  const matchdays = useMemo(
    () => [...new Set(curMatches.map((m) => m.matchday))].sort((a, b) => a - b),
    [curMatches]
  );
  // Standard-Auswahl: der erste Spieltag/Block, der noch NICHT komplett gespielt
  // ist (aufsteigend – Block 1 vor Block 5), sonst der erste überhaupt. So landet
  // man logisch bei den nächsten zu pfeifenden Spielen, nicht ganz hinten.
  const defaultMatchday = useMemo(() => {
    const open = matchdays.find((d) => curMatches.some((m) => m.matchday === d && m.status !== 'beendet'));
    return open ?? matchdays[0] ?? 1;
  }, [matchdays, curMatches]);
  const [matchday, setMatchday] = useState<number>(defaultMatchday);
  useEffect(() => {
    if (matchdays.length && !matchdays.includes(matchday)) setMatchday(defaultMatchday);
  }, [matchdays, matchday, defaultMatchday]);

  const [fieldFilter, setFieldFilter] = useState<number | 'all'>('all');
  const [openMatchId, setOpenMatchId] = useState<string | null>(null);
  const [showRoster, setShowRoster] = useState(false);

  // Beim Wechsel von Spieltag/Block oder Liga/Testspiel den Feld-Filter auf „Alle"
  // zurücksetzen – sonst bliebe man evtl. auf einem Feld hängen, das es in der
  // neuen Auswahl gar nicht gibt (leere Liste).
  useEffect(() => {
    setFieldFilter('all');
  }, [matchday, mode]);

  // Handy-„Zurück": schließt erst die offene Ebene (Spiel-Detail bzw. Aufstellung),
  // statt sofort den ganzen Schiedsrichtermodus zu verlassen. So kommt man immer
  // dorthin zurück, wo man war.
  useBackClose(!!openMatchId, () => setOpenMatchId(null));
  useBackClose(showRoster, () => setShowRoster(false));

  // Regelmäßig aktualisieren, damit parallele Änderungen (z. B. zweites Feld)
  // erscheinen. Popups bleiben davon unberührt (lokaler State).
  // Nur im sichtbaren Tab (usePolling pausiert im Hintergrund).
  usePolling(() => onRefresh(), 15_000, { immediate: false });

  const rosterKey = `${seasonId}:${matchday}`;
  const leagueEveningRoster: EveningRoster | undefined = roster[rosterKey];

  // Anwesenheit/Torwart/Dauer fürs Testspiel aus den Event-Daten ableiten
  // (Abwesende sind in den Event-Spielen hinterlegt).
  const eventEveningRoster = useMemo<EveningRoster | undefined>(() => {
    if (!isEvent) return undefined;
    const teamsMap: EveningRoster['teams'] = {};
    for (const t of curTeams) {
      const rosterNames = (t.spielerliste ?? []).map((p) => p.name).filter(Boolean);
      const absent = new Set(
        curMatches.flatMap((m) => m.absentees ?? []).filter((a) => a.teamId === t.id).map((a) => a.playerName)
      );
      const present = rosterNames.filter((n) => !absent.has(n));
      const keeper = curMatches.flatMap((m) => m.goalkeepers ?? []).find((g) => g.teamId === t.id)?.playerName;
      teamsMap[t.id] = { present, ...(keeper ? { goalkeeper: keeper } : {}) };
    }
    const minutes = curMatches.find((m) => m.durationMinutes)?.durationMinutes ?? DEFAULT_MINUTES;
    return { minutes, teams: teamsMap };
  }, [isEvent, curTeams, curMatches]);

  const eveningRoster = isEvent ? eventEveningRoster : leagueEveningRoster;
  const minutesFor = eveningRoster?.minutes ?? DEFAULT_MINUTES;

  // Anwesende Spieler eines Teams: aus der Aufstellung, sonst kompletter Kader.
  const presentFor = (teamId: string): string[] => {
    const fromRoster = eveningRoster?.teams?.[teamId]?.present;
    if (fromRoster && fromRoster.length) return fromRoster;
    return (teamById.get(teamId)?.spielerliste ?? []).map((p) => p.name);
  };

  // Anwesende Spieler samt Trikotnummer (für die großen Auswahl-Tasten: Nummer
  // groß, Name klein daneben – so geht das Eintragen schnell).
  const presentPlayersFor = (teamId: string): PickPlayer[] => {
    const numByName = new Map((teamById.get(teamId)?.spielerliste ?? []).map((p) => [p.name, p.number]));
    return presentFor(teamId).map((name) => ({ name, number: numByName.get(name) }));
  };

  const dayMatches = useMemo(
    () =>
      curMatches
        .filter((m) => m.matchday === matchday)
        .filter((m) => (fieldFilter === 'all' ? true : (m.field ?? 0) === fieldFilter))
        // Streng chronologisch: erst Uhrzeit, dann Zeitblock, dann Feld –
        // damit die beiden Felder nicht durcheinandergewürfelt sind.
        .sort((a, b) => a.time.localeCompare(b.time) || (a.slot ?? 0) - (b.slot ?? 0) || (a.field ?? 0) - (b.field ?? 0)),
    [curMatches, matchday, fieldFilter]
  );

  const fieldsAvailable = useMemo(
    () => [...new Set(curMatches.filter((m) => m.matchday === matchday).map((m) => m.field).filter((f): f is number => !!f))].sort(),
    [curMatches, matchday]
  );

  const openMatch = openMatchId ? curMatches.find((m) => m.id === openMatchId) ?? null : null;

  // ---- Detail-Ansicht eines Spiels ----------------------------------------
  if (openMatch) {
    return (
      <MatchScreen
        match={openMatch}
        teamName={teamName}
        presentPlayers={presentPlayersFor}
        minutes={minutesFor}
        onBack={() => setOpenMatchId(null)}
        onUpdateMatch={curUpdate}
        isEvent={isEvent}
      />
    );
  }

  // ---- Aufstellungs-Editor -------------------------------------------------
  if (showRoster) {
    return (
      <RosterEditor
        matchday={matchday}
        seasonId={seasonId}
        isEvent={isEvent}
        matches={isEvent ? curMatches : matches.filter((m) => m.matchday === matchday)}
        teams={curTeams}
        eveningRoster={eveningRoster}
        onBack={() => setShowRoster(false)}
        onSave={
          isEvent && onSaveEventAttendance
            ? (_sid, _md, mins, teamsPayload) => onSaveEventAttendance(mins, teamsPayload)
            : onSaveRoster
        }
      />
    );
  }

  // ---- Übersicht: Spieltag, Feld-Filter, Spiel-Liste -----------------------
  return (
    <div className="min-h-screen bg-brand-dark text-white font-sans flex flex-col">
      <header className="sticky top-0 z-10 bg-brand-dark/95 backdrop-blur border-b border-white/10 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Shield className="w-6 h-6 text-brand-accent-light shrink-0" />
          <div className="min-w-0">
            <div className="font-display font-bold text-lg uppercase tracking-tight leading-none">Schiedsrichter</div>
            <div className="text-[11px] text-hl-dim truncate">{user.name || user.email}</div>
          </div>
        </div>
        {onExit ? (
          <button
            type="button"
            onClick={onExit}
            className="flex items-center gap-1.5 text-xs font-semibold text-hl-dim hover:text-white bg-white/5 hover:bg-white/10 rounded-lg px-3 py-2 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Zur Website
          </button>
        ) : (
          <button
            type="button"
            onClick={onLogout}
            className="flex items-center gap-1.5 text-xs font-semibold text-hl-dim hover:text-white bg-white/5 hover:bg-white/10 rounded-lg px-3 py-2 transition-colors"
          >
            <LogOut className="w-4 h-4" /> Abmelden
          </button>
        )}
      </header>

      <main className="flex-1 px-4 py-4 space-y-4 max-w-2xl w-full mx-auto pb-24">
        {/* Liga / Testspiel umschalten (nur wenn ein Testspiel aktiv ist) */}
        {hasEvent && (
          <div className="flex items-center gap-2 p-1 rounded-2xl bg-white/[.04] border border-white/10">
            <button
              type="button"
              onClick={() => { setMode('liga'); setOpenMatchId(null); setShowRoster(false); }}
              className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-bold transition-colors ${!isEvent ? 'bg-brand-accent text-white' : 'text-hl-dim hover:text-white'}`}
            >
              Liga
            </button>
            <button
              type="button"
              onClick={() => { setMode('event'); setOpenMatchId(null); setShowRoster(false); }}
              className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-bold transition-colors ${isEvent ? 'bg-[#E6238E] text-white' : 'text-hl-dim hover:text-white'}`}
            >
              {eventLabel || 'Testspiel'}
            </button>
          </div>
        )}

        {/* Spieltag-/Block-Auswahl */}
        {matchdays.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {matchdays.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setMatchday(d)}
                className={`shrink-0 px-4 py-2 rounded-xl text-sm font-bold transition-colors ${
                  d === matchday ? 'bg-brand-accent text-white' : 'bg-white/5 text-hl-dim hover:bg-white/10'
                }`}
              >
                {isEvent ? `Block ${d}` : `${d}. Spieltag`}
              </button>
            ))}
          </div>
        )}

        {/* Feld-Filter */}
        {fieldsAvailable.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFieldFilter('all')}
              className={`flex-1 px-4 py-3 rounded-xl text-base font-bold transition-colors ${
                fieldFilter === 'all' ? 'bg-brand-accent-light text-brand-dark' : 'bg-white/5 text-hl-dim'
              }`}
            >
              Alle
            </button>
            {fieldsAvailable.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFieldFilter(f)}
                className={`flex-1 px-4 py-3 rounded-xl text-base font-bold transition-colors ${
                  fieldFilter === f ? 'bg-brand-accent-light text-brand-dark' : 'bg-white/5 text-hl-dim'
                }`}
              >
                Feld {f}
              </button>
            ))}
          </div>
        )}

        {/* Anwesenheit + Spieldauer – für Liga UND Testspiel. Beim Testspiel wirkt
            das direkt auf die Event-Spiele (und damit auch im Statistik-Center). */}
        {(!isEvent || !!onSaveEventAttendance) && (
          <button
            type="button"
            onClick={() => setShowRoster(true)}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-semibold transition-colors"
          >
            <Users className="w-5 h-5 text-brand-accent-light" />
            {isEvent ? 'Kader & Zeit' : 'Aufstellung des Abends'} (Anwesende · Torwart · Spieldauer {minutesFor} Min)
          </button>
        )}

        {/* Spiel-Liste */}
        <div className="space-y-3">
          {dayMatches.length === 0 ? (
            <p className="text-center text-hl-dim py-10">Keine Spiele für diese Auswahl.</p>
          ) : (
            dayMatches.map((m) => (
              <MatchRow key={m.id} match={m} teamName={teamName} onOpen={() => setOpenMatchId(m.id)} />
            ))
          )}
        </div>
      </main>
    </div>
  );
}

// Eine Spielkarte in der Übersicht (großflächig antippbar).
function MatchRow({ match, teamName, onOpen }: { match: Match; teamName: (id: string) => string; onOpen: () => void }) {
  // Auch in der Übersicht läuft die Zeit ins Minus (Schiedsrichter-Werkzeug).
  // Fallback-Dauer, damit der Timer auch ohne gespeicherte Dauer läuft.
  const remaining = useCountdown(match.liveStartedAt, match.durationMinutes || DEFAULT_MINUTES, match.pausedAt, true);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full text-left bg-white/[.04] hover:bg-white/[.07] active:bg-white/10 border border-white/10 rounded-2xl p-4 transition-colors"
    >
      <div className="flex items-center justify-between mb-2 text-[11px] font-semibold uppercase tracking-wider text-hl-dim">
        <span>{match.field ? `Feld ${match.field}` : match.time + ' Uhr'}</span>
        {match.status === 'live' ? (
          <span className={`flex items-center gap-1.5 ${match.pausedAt ? 'text-amber-400' : 'text-hl-red-soft'}`}>
            <span className={`w-2 h-2 rounded-full inline-block ${match.pausedAt ? 'bg-amber-400' : 'bg-hl-red hl-pulse'}`} />
            {match.pausedAt ? 'PAUSE' : 'LIVE'} {remaining !== null ? formatClock(remaining) : ''}
          </span>
        ) : match.status === 'beendet' ? (
          <span className="text-emerald-400">Beendet</span>
        ) : (
          <span className="text-brand-accent-light">Anstoß {match.time}</span>
        )}
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="text-right font-bold text-lg leading-tight truncate">{teamName(match.homeTeamId)}</div>
        <div className="font-mono font-extrabold text-2xl tabular-nums">
          {match.homeScore ?? 0}<span className="text-hl-dim mx-1">:</span>{match.awayScore ?? 0}
        </div>
        <div className="text-left font-bold text-lg leading-tight truncate">{teamName(match.awayTeamId)}</div>
      </div>
    </button>
  );
}

// --------------------------------------------------------------------------
// Detail-Ansicht: anpfeifen, Tore/Torschützen erfassen, abpfeifen.
// --------------------------------------------------------------------------
function MatchScreen({
  match,
  teamName,
  presentPlayers,
  minutes,
  onBack,
  onUpdateMatch,
  isEvent = false,
}: {
  match: Match;
  teamName: (id: string) => string;
  presentPlayers: (teamId: string) => PickPlayer[];
  minutes: number;
  onBack: () => void;
  onUpdateMatch: (matchId: string, patch: RefereeMatchPatch) => Promise<boolean>;
  isEvent?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  // Popup nur noch für „Spieler des Spiels".
  const [motmTeam, setMotmTeam] = useState<string | null>(null);

  const home = match.homeTeamId;
  const away = match.awayTeamId;
  const homeScore = match.homeScore ?? 0;
  const awayScore = match.awayScore ?? 0;
  const bestPlayers = match.bestPlayers ?? [];
  const isPaused = !!match.pausedAt;
  // Spieldauer für den Countdown: bevorzugt die am Spiel gespeicherte, sonst die
  // eingestellte/Standard-Dauer. So bleibt der Timer NIE leer – auch wenn ein
  // Spiel „live" ist, aber (noch) keine Dauer am Spiel hängt.
  const dur = match.durationMinutes || minutes || DEFAULT_MINUTES;
  // allowNegative: der Countdown läuft bei 0 rot ins Minus weiter (Nachspielzeit),
  // es wird NICHT automatisch abgepfiffen – der Schiedsrichter pfeift selbst ab.
  const remaining = useCountdown(match.liveStartedAt, dur, match.pausedAt, true);
  const isNeg = remaining !== null && remaining < 0;

  const bestOf = (teamId: string) => bestPlayers.find((b) => b.teamId === teamId)?.playerName ?? null;

  const save = async (patch: RefereeMatchPatch) => {
    setBusy(true);
    // Liga: Protokoll NICHT mit dem Spiel speichern, sondern erst nach dem
    // erfolgreichen Speichern getrennt im Hintergrund senden (leagueProtocol.ts).
    // Klappt das Protokoll nicht, merkt die Schiri-App davon nichts.
    const { protocolAdd, ...rest } = patch;
    const ok = await onUpdateMatch(match.id, isEvent ? patch : rest);
    setBusy(false);
    if (!isEvent && ok && protocolAdd?.length) logLeagueProtocol(match.id, protocolAdd);
  };

  // Schiri-Protokoll: jeder Tipp bekommt die echte Uhrzeit des Geräts. Daraus
  // entsteht später die Schnittliste für die Spiel-Videos. Testspiel: im SELBEN
  // Speichervorgang. Liga: getrennt im Hintergrund (siehe save).
  const proto = (
    ...items: { type: EventProtocolType; team?: 'home' | 'away'; field?: number }[]
  ): Pick<RefereeMatchPatch, 'protocolAdd'> => {
    const at = new Date().toISOString();
    return {
      protocolAdd: items.map(
        (it): EventProtocolEntry => ({ type: it.type, at, field: it.field ?? match.field ?? undefined, ...(it.team ? { team: it.team } : {}) })
      ),
    };
  };
  const side = (teamId: string): 'home' | 'away' => (teamId === home ? 'home' : 'away');

  const kickoff = () =>
    save({
      status: 'live',
      durationMinutes: minutes,
      pausedAt: null,
      homeScore: match.homeScore ?? 0,
      awayScore: match.awayScore ?? 0,
      ...proto({ type: 'kickoff' }),
    });

  const pause = () => save({ pausedAt: new Date().toISOString(), ...proto({ type: 'pause' }) });
  const resume = () => save({ pausedAt: null, ...proto({ type: 'resume' }) });
  const finalize = () => save({ status: 'beendet', ...proto({ type: 'end' }) });

  // Tor +1 – bewusst OHNE Torschützen-/Vorlagen-Auswahl. Der Schiedsrichter setzt
  // nur den Spielstand; die einzelnen Torschützen ergeben sich aus dem Tracking.
  // Tor vor dem Anpfiff = Spiel startet automatisch → im Protokoll erst Anpfiff, dann Tor.
  const addGoal = (teamId: string) =>
    save({
      status: match.status === 'geplant' ? 'live' : match.status,
      durationMinutes: match.durationMinutes ?? minutes,
      homeScore: teamId === home ? homeScore + 1 : homeScore,
      awayScore: teamId === away ? awayScore + 1 : awayScore,
      ...(match.status === 'geplant'
        ? proto({ type: 'kickoff' }, { type: 'goal', team: side(teamId) })
        : proto({ type: 'goal', team: side(teamId) })),
    });

  // Tor −1 (falls verklickt).
  const removeGoal = (teamId: string) =>
    save({
      homeScore: teamId === home ? Math.max(0, homeScore - 1) : homeScore,
      awayScore: teamId === away ? Math.max(0, awayScore - 1) : awayScore,
      ...proto({ type: 'goal_undo', team: side(teamId) }),
    });

  // Bester Spieler je Team (max. einer) setzen / entfernen.
  const setBestPlayer = (teamId: string, playerName: string | null) => {
    const others = bestPlayers.filter((b) => b.teamId !== teamId);
    save({ bestPlayers: playerName ? [...others, { playerName, teamId }] : others });
  };

  const TeamColumn = ({ teamId }: { teamId: string }) => {
    const score = teamId === home ? homeScore : awayScore;
    return (
      <div className="space-y-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => addGoal(teamId)}
          className="w-full min-h-[84px] rounded-2xl bg-brand-accent hover:bg-brand-accent-light active:scale-[.99] disabled:opacity-50 text-white font-extrabold text-xl flex flex-col items-center justify-center gap-1 transition-all"
        >
          <Plus className="w-8 h-8" />
          <span className="text-sm uppercase tracking-wide text-center px-2 leading-tight">Tor {teamName(teamId)}</span>
        </button>

        {/* Tor zurücknehmen (falls verklickt) */}
        <button
          type="button"
          disabled={busy || score <= 0}
          onClick={() => removeGoal(teamId)}
          className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl px-3 py-2.5 border border-white/10 bg-white/[.03] hover:bg-white/[.07] disabled:opacity-40"
        >
          <X className="w-4 h-4 text-hl-dim" /> Tor zurücknehmen
        </button>

        {/* Spieler des Spiels */}
        <button
          type="button"
          disabled={busy}
          onClick={() => setMotmTeam(teamId)}
          className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold rounded-xl px-3 py-2.5 border border-white/10 bg-white/[.03] hover:bg-white/[.07] disabled:opacity-50"
        >
          <Star className={`w-4 h-4 shrink-0 ${bestOf(teamId) ? 'text-amber-400 fill-amber-400' : 'text-hl-dim'}`} />
          <span className="truncate">{bestOf(teamId) ? `Spieler d. Spiels: ${bestOf(teamId)}` : 'Spieler des Spiels'}</span>
        </button>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-brand-dark text-white font-sans flex flex-col">
      <header className="sticky top-0 z-10 bg-brand-dark/95 backdrop-blur border-b border-white/10 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="flex items-center gap-1.5 text-sm font-semibold text-hl-dim hover:text-white">
          <ArrowLeft className="w-5 h-5" /> Zurück
        </button>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-hl-dim">
          {match.matchday}. Spieltag{match.field ? ` · Feld ${match.field}` : ''}
        </div>
        {busy ? <RefreshCw className="w-4 h-4 text-brand-accent-light animate-spin" /> : <span className="w-4" />}
      </header>

      <main className="flex-1 px-4 py-4 flex flex-col max-w-2xl w-full mx-auto pb-6">
        {/* OBEN: Anzeigetafel + Anpfiff/Abpfiff – bleiben oben stehen */}
        <div className="space-y-3 shrink-0">
          {/* Anzeigetafel */}
          <div className="bg-white/[.04] border border-white/10 rounded-2xl p-4">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              <div className="text-right font-extrabold text-xl leading-tight">{teamName(home)}</div>
              <div className="font-mono font-black text-4xl tabular-nums">
                {homeScore}<span className="text-hl-dim mx-1">:</span>{awayScore}
              </div>
              <div className="text-left font-extrabold text-xl leading-tight">{teamName(away)}</div>
            </div>
            {/* Status-Wort (der große Timer läuft in der Lücke darunter) */}
            <div className="text-center mt-2">
              {match.status === 'live' ? (
                <span className={`font-bold uppercase tracking-wider text-sm ${isPaused ? 'text-amber-400' : isNeg ? 'text-hl-red-soft' : 'text-emerald-400'}`}>
                  {isPaused ? 'Pausiert' : isNeg ? 'Nachspielzeit' : 'Läuft'}
                </span>
              ) : match.status === 'beendet' ? (
                <span className="text-emerald-400 font-bold uppercase tracking-wider text-sm">Beendet</span>
              ) : (
                <span className="text-brand-accent-light font-bold uppercase tracking-wider text-sm">Bereit zum Anpfiff</span>
              )}
            </div>
          </div>

          {/* Anpfiff / Pause / Abpfiff */}
          {match.status !== 'live' ? (
            <button
              type="button"
              disabled={busy}
              onClick={kickoff}
              className="w-full min-h-[60px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 active:scale-[.99] disabled:opacity-50 text-white font-extrabold text-xl flex items-center justify-center gap-2 transition-all"
            >
              <Play className="w-7 h-7" /> {match.status === 'beendet' ? 'Erneut anpfeifen' : 'Anpfiff'}
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={isPaused ? resume : pause}
                className={`min-h-[60px] rounded-2xl active:scale-[.99] disabled:opacity-50 text-white font-extrabold text-lg flex items-center justify-center gap-2 transition-all ${
                  isPaused ? 'bg-emerald-500 hover:bg-emerald-400' : 'bg-amber-500 hover:bg-amber-400'
                }`}
              >
                {isPaused ? <><Play className="w-6 h-6" /> Weiter</> : <><Pause className="w-6 h-6" /> Pause</>}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={finalize}
                className="min-h-[60px] rounded-2xl bg-hl-red hover:brightness-110 active:scale-[.99] disabled:opacity-50 text-white font-extrabold text-lg flex items-center justify-center gap-2 transition-all"
              >
                <Square className="w-6 h-6" /> Abpfiff
              </button>
            </div>
          )}
          {/* Feld verlegen: Overlay & Stream folgen sofort dem neuen Feld. */}
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <span className="text-[11px] font-sans font-semibold uppercase tracking-wider text-hl-dim">Feld</span>
            {[...new Set([1, 2, match.field ?? 1])].sort((a, b) => a - b).map((f) => {
              const cur = (match.field ?? 1) === f;
              return (
                <button
                  key={f}
                  type="button"
                  disabled={busy || cur}
                  onClick={() => {
                    if (window.confirm(`Spiel auf Feld ${f} verlegen?`)) save({ field: f, ...proto({ type: 'field', field: f }) });
                  }}
                  className={`min-w-[64px] rounded-xl px-3 py-2 text-sm font-extrabold transition-all ${
                    cur ? 'bg-brand-accent text-white' : 'bg-white/[.05] border border-white/10 text-hl-dim hover:bg-white/10 active:scale-95'
                  }`}
                >
                  {cur ? `Feld ${f}` : `→ Feld ${f}`}
                </button>
              );
            })}
          </div>
        </div>

        {/* MITTE (Lücke): der große Countdown. Läuft nach 0 rot ins Minus weiter –
            KEIN Auto-Abpfiff. Vor dem Anpfiff steht dezent die eingestellte Zeit. */}
        <div className="flex-1 flex items-center justify-center py-6 min-h-[110px]">
          {match.status === 'live' && remaining !== null ? (
            <div className="text-center">
              <div className={`font-mono font-black tabular-nums leading-none text-7xl sm:text-8xl ${isPaused ? 'text-amber-400' : isNeg ? 'text-hl-red' : 'text-white'}`}>
                {formatClock(remaining)}
              </div>
              {isNeg && !isPaused && (
                <div className="mt-2 text-xs font-sans font-semibold uppercase tracking-wider text-hl-red-soft">Nachspielzeit – selbst abpfeifen</div>
              )}
            </div>
          ) : match.status === 'geplant' ? (
            <div className="text-center">
              <div className="font-mono font-black tabular-nums leading-none text-6xl sm:text-7xl text-white/20">
                {formatClock(minutes * 60)}
              </div>
              <div className="mt-2 text-[11px] font-sans uppercase tracking-wider text-hl-dim">Spieldauer · startet beim Anpfiff</div>
            </div>
          ) : null}
        </div>

        {/* UNTEN: Tore je Team – ganz unten im Daumen-Bereich */}
        <div className="grid grid-cols-2 gap-3 shrink-0">
          <TeamColumn teamId={home} />
          <TeamColumn teamId={away} />
        </div>
      </main>

      {/* Spieler-des-Spiels-Popup */}
      <AnimatePresence>
        {motmTeam && (
          <PlayerPicker
            title="Spieler des Spiels"
            teamLabel={teamName(motmTeam)}
            players={presentPlayers(motmTeam)}
            current={bestOf(motmTeam)}
            noneLabel={bestOf(motmTeam) ? 'Auswahl entfernen' : undefined}
            onPick={(name) => {
              setBestPlayer(motmTeam, name);
              setMotmTeam(null);
            }}
            onClose={() => setMotmTeam(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// --------------------------------------------------------------------------
// Großes Auswahl-Popup (Bottom-Sheet) für Spieler – dicke Tasten.
// --------------------------------------------------------------------------
function PlayerPicker({
  title,
  subtitle,
  teamLabel,
  players,
  current,
  noneLabel,
  onPick,
  onClose,
}: {
  title: string;
  subtitle?: string;
  teamLabel: string;
  players: PickPlayer[];
  current?: string | null;
  /** Text der neutralen Taste ganz unten (z. B. „Ohne Vorlage"). Fehlt sie, wird keine gezeigt. */
  noneLabel?: string;
  onPick: (name: string | null) => void;
  onClose: () => void;
}) {
  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        className="w-full max-w-2xl bg-brand-dark border-t border-white/15 rounded-t-3xl p-4 pb-8 max-h-[85vh] overflow-y-auto"
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-1">
          <div className="min-w-0">
            <h3 className="font-display font-bold text-xl uppercase tracking-tight">{title}</h3>
            {subtitle && <p className="text-xs text-hl-dim font-semibold mt-0.5 truncate">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="p-2 text-hl-dim hover:text-white shrink-0">
            <X className="w-6 h-6" />
          </button>
        </div>
        <p className="text-sm text-brand-accent-light font-semibold mb-4">{teamLabel}</p>

        <div className="grid grid-cols-1 gap-2.5">
          {players.length === 0 && (
            <p className="text-hl-dim text-center py-4">Keine Spieler hinterlegt. Bitte Aufstellung/Kader pflegen.</p>
          )}
          {players.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => onPick(p.name)}
              className={`w-full min-h-[60px] rounded-2xl pl-2 pr-4 py-2 flex items-center justify-between gap-2 transition-colors ${
                current === p.name ? 'bg-brand-accent text-white' : 'bg-white/[.06] hover:bg-white/[.12] text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                {/* Trikotnummer groß, Name klein daneben – schnelles Eintragen */}
                <span
                  className={`w-12 shrink-0 text-center font-display font-black text-3xl leading-none tabular-nums ${
                    current === p.name ? 'text-white' : 'text-brand-accent-light'
                  } ${typeof p.number === 'number' ? '' : 'opacity-30'}`}
                >
                  {typeof p.number === 'number' ? p.number : '–'}
                </span>
                <span className="truncate text-base font-bold text-left">{p.name}</span>
              </span>
              {current === p.name && <Check className="w-6 h-6 shrink-0" />}
            </button>
          ))}

          {noneLabel && (
            <button
              type="button"
              onClick={() => onPick(null)}
              className="w-full min-h-[52px] rounded-2xl px-4 text-base font-semibold bg-white/[.03] border border-white/10 text-hl-dim hover:text-white hover:bg-white/[.07]"
            >
              {noneLabel}
            </button>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

// --------------------------------------------------------------------------
// Aufstellung des Abends: Anwesende + Torwart je Team, plus Spieldauer.
// --------------------------------------------------------------------------
function RosterEditor({
  matchday,
  seasonId,
  isEvent,
  matches,
  teams,
  eveningRoster,
  onBack,
  onSave,
}: {
  matchday: number;
  seasonId: string;
  isEvent?: boolean;
  matches: Match[];
  teams: Team[];
  eveningRoster: EveningRoster | undefined;
  onBack: () => void;
  onSave: (
    seasonId: string,
    matchday: number,
    minutes: number,
    teams: EveningRoster['teams'],
    numbers?: Record<string, Record<string, number | null>>
  ) => Promise<boolean>;
}) {
  // Teams, die an diesem Spieltag spielen.
  const teamIds = useMemo(() => {
    const ids = new Set<string>();
    matches.forEach((m) => {
      ids.add(m.homeTeamId);
      ids.add(m.awayTeamId);
    });
    return [...ids];
  }, [matches]);

  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const kaderOf = (teamId: string) => (teamById.get(teamId)?.spielerliste ?? []).map((p) => p.name);

  // Lokaler Bearbeitungsstand: Anwesende (Standard: alle im Kader) + Torwart.
  const [minutes, setMinutes] = useState<number>(eveningRoster?.minutes ?? DEFAULT_MINUTES);
  const [state, setState] = useState<Record<string, { present: Set<string>; goalkeeper: string }>>(() => {
    const init: Record<string, { present: Set<string>; goalkeeper: string }> = {};
    teamIds.forEach((id) => {
      const stored = eveningRoster?.teams?.[id];
      const kader = kaderOf(id);
      const present = stored?.present && stored.present.length ? stored.present : kader;
      const presentSet = new Set(present);
      // Wer erst nach dem Speichern in den Kader kam (in keinem Spiel als
      // abwesend eingetragen), gilt als „da" – wie im Tracking Center.
      if (stored?.present && stored.present.length) {
        const absent = new Set(
          matches.flatMap((m) => (m.absentees || []).filter((a) => a.teamId === id).map((a) => a.playerName))
        );
        kader.forEach((n) => {
          if (!presentSet.has(n) && !absent.has(n)) presentSet.add(n);
        });
      }
      // Torwart aus dem Kader als Vorauswahl, solange für diesen Abend noch keiner
      // gesetzt wurde: der erste markierte Torwart, der da ist (ein Team kann
      // mehrere haben). Bleibt änderbar (kann jederzeit überschrieben werden).
      const fixedGk = (teamById.get(id)?.spielerliste ?? []).find((p) => p.goalkeeper && presentSet.has(p.name))?.name;
      const goalkeeper = stored?.goalkeeper ?? fixedGk ?? '';
      init[id] = { present: presentSet, goalkeeper };
    });
    return init;
  });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  // Trikotnummern (optional, „notfalls" hier änderbar). Eingabe als String je
  // teamId → Spielername; leer = keine Nummer.
  const [numbers, setNumbers] = useState<Record<string, Record<string, string>>>(() => {
    const init: Record<string, Record<string, string>> = {};
    teamIds.forEach((id) => {
      const map: Record<string, string> = {};
      (teamById.get(id)?.spielerliste ?? []).forEach((p) => {
        map[p.name] = typeof p.number === 'number' ? String(p.number) : '';
      });
      init[id] = map;
    });
    return init;
  });
  const setNumber = (teamId: string, name: string, val: string) =>
    setNumbers((prev) => ({
      ...prev,
      [teamId]: { ...prev[teamId], [name]: val.replace(/[^0-9]/g, '').slice(0, 3) },
    }));

  const togglePresent = (teamId: string, name: string) =>
    setState((prev) => {
      const cur = prev[teamId];
      const present = new Set(cur.present);
      if (present.has(name)) present.delete(name);
      else present.add(name);
      // War der Torwart abwesend, Torwart zurücksetzen.
      const goalkeeper = present.has(cur.goalkeeper) ? cur.goalkeeper : '';
      return { ...prev, [teamId]: { present, goalkeeper } };
    });

  const setGoalkeeper = (teamId: string, name: string) =>
    setState((prev) => ({ ...prev, [teamId]: { ...prev[teamId], goalkeeper: prev[teamId].goalkeeper === name ? '' : name } }));

  const handleSave = async () => {
    setBusy(true);
    const payload: EveningRoster['teams'] = {};
    teamIds.forEach((id) => {
      payload[id] = { present: [...state[id].present], goalkeeper: state[id].goalkeeper || undefined };
    });
    // Trikotnummern-Änderungen (optional): je Team eine Karte Name → Nummer|null.
    const numbersPayload: Record<string, Record<string, number | null>> = {};
    teamIds.forEach((id) => {
      const map: Record<string, number | null> = {};
      Object.entries(numbers[id] ?? {}).forEach(([name, val]) => {
        map[name] = val.trim() === '' ? null : Math.max(0, Math.min(999, parseInt(val, 10) || 0));
      });
      if (Object.keys(map).length) numbersPayload[id] = map;
    });
    const ok = await onSave(
      seasonId,
      matchday,
      Math.max(1, Math.min(120, minutes || DEFAULT_MINUTES)),
      payload,
      numbersPayload
    );
    setBusy(false);
    if (ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    }
  };

  return (
    <div className="min-h-screen bg-brand-dark text-white font-sans flex flex-col">
      <header className="sticky top-0 z-10 bg-brand-dark/95 backdrop-blur border-b border-white/10 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="flex items-center gap-1.5 text-sm font-semibold text-hl-dim hover:text-white">
          <ArrowLeft className="w-5 h-5" /> Zurück
        </button>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-hl-dim">{isEvent ? 'Testspiel · Kader & Zeit' : `${matchday}. Spieltag · Aufstellung`}</div>
        <span className="w-4" />
      </header>

      <main className="flex-1 px-4 py-4 space-y-5 max-w-2xl w-full mx-auto pb-32">
        {/* Spieldauer */}
        <div className="bg-white/[.04] border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <div className="font-bold">Spieldauer</div>
            <div className="text-xs text-hl-dim">Countdown pro Spiel (Minuten)</div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setMinutes((m) => Math.max(1, m - 1))} className="w-11 h-11 rounded-xl bg-white/10 text-2xl font-bold">−</button>
            <span className="w-12 text-center font-mono font-black text-2xl tabular-nums">{minutes}</span>
            <button type="button" onClick={() => setMinutes((m) => Math.min(120, m + 1))} className="w-11 h-11 rounded-xl bg-white/10 text-2xl font-bold">+</button>
          </div>
        </div>

        {teamIds.length === 0 && <p className="text-center text-hl-dim py-8">Keine Teams für diesen Spieltag.</p>}

        {teamIds.map((teamId) => {
          const kader = kaderOf(teamId);
          const cur = state[teamId];
          return (
            <div key={teamId} className="bg-white/[.04] border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="font-display font-bold text-lg uppercase tracking-tight">{teamById.get(teamId)?.name ?? teamId}</div>
              {kader.length === 0 ? (
                <p className="text-sm text-hl-dim">Kein Kader hinterlegt. Bitte im Hauptadmin pflegen.</p>
              ) : (
                <>
                  <div className="text-xs font-semibold uppercase tracking-wider text-hl-dim">Anwesend antippen</div>
                  <div className="flex flex-wrap gap-2">
                    {kader.map((name) => {
                      const on = cur.present.has(name);
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => togglePresent(teamId, name)}
                          className={`px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                            on ? 'bg-brand-accent text-white' : 'bg-white/5 text-hl-dim line-through'
                          }`}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>

                  {/* Torwart */}
                  <div className="text-xs font-semibold uppercase tracking-wider text-hl-dim pt-1">Torwart des Abends</div>
                  <div className="flex flex-wrap gap-2">
                    {[...cur.present].map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setGoalkeeper(teamId, name)}
                        className={`px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-1.5 transition-colors ${
                          cur.goalkeeper === name ? 'bg-amber-500 text-brand-dark' : 'bg-white/5 text-hl-dim'
                        }`}
                      >
                        {cur.goalkeeper === name && <Check className="w-4 h-4" />}
                        {name}
                      </button>
                    ))}
                    {cur.present.size === 0 && <span className="text-sm text-hl-dim">Erst Anwesende wählen.</span>}
                  </div>

                  {/* Trikotnummern – nur im Notfall hier ändern (sonst im Backoffice-Kader) */}
                  <details className="pt-1">
                    <summary className="text-xs font-semibold uppercase tracking-wider text-hl-dim cursor-pointer select-none list-none marker:hidden hover:text-white">
                      Trikotnummern anpassen (optional)
                    </summary>
                    <div className="grid grid-cols-2 gap-2 pt-2">
                      {kader.map((name) => (
                        <div key={name} className="flex items-center gap-2 bg-white/[.03] rounded-xl px-2.5 py-1.5">
                          <input
                            type="number"
                            min={0}
                            max={999}
                            inputMode="numeric"
                            value={numbers[teamId]?.[name] ?? ''}
                            onChange={(e) => setNumber(teamId, name, e.target.value)}
                            placeholder="#"
                            aria-label={`Trikotnummer ${name}`}
                            className="w-12 shrink-0 bg-brand-dark border border-white/10 rounded-lg px-1 py-1 text-center font-mono text-brand-accent-light text-sm focus:outline-none focus:border-brand-accent-light [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <span className="text-sm text-white truncate">{name}</span>
                        </div>
                      ))}
                    </div>
                  </details>
                </>
              )}
            </div>
          );
        })}
      </main>

      {/* Speichern-Leiste */}
      <div className="fixed bottom-0 inset-x-0 bg-brand-dark/95 backdrop-blur border-t border-white/10 p-4">
        <div className="max-w-2xl mx-auto">
          <button
            type="button"
            disabled={busy}
            onClick={handleSave}
            className="w-full min-h-[56px] rounded-2xl bg-brand-accent hover:bg-brand-accent-light disabled:opacity-50 text-white font-extrabold text-lg flex items-center justify-center gap-2 transition-colors"
          >
            {saved ? <><Check className="w-6 h-6" /> Gespeichert</> : busy ? 'Speichert…' : 'Aufstellung speichern'}
          </button>
        </div>
      </div>
    </div>
  );
}
