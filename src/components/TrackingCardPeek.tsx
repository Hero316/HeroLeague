import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, IdCard, Search, X } from 'lucide-react';
import type { ActionCounts, Match, MatchPlayerStat, ScoringConfig, StatRole, Team } from '../types';
import type { TrackStatusMap } from '../lib/stats';
import { fetchPublicStats } from '../lib/stats';
import { cardForPlayer } from '../lib/playerCards';
import { matchNote } from '../lib/rating';
import FifaCard from './FifaCard';
import { goBackLayer, useBackClose } from '../lib/backStack';

// ===========================================================================
// Statistik-Center → Spieltag: „Karte anzeigen". Spieler suchen → seine Karte
// so, wie sie MIT den bisher fertig ausgewerteten Spielen dieses Spieltages
// aussieht, dazu der Wert vorher (veröffentlichte Spieltage) und die Änderung.
// So sieht man nach jedem ausgewerteten Spiel, wie sich die Karte bewegt –
// auch bei neuen Spielern, die noch gar keine Karte hatten. Liest nur.
// ===========================================================================

interface Row {
  teamId: string;
  teamName: string;
  playerName: string;
  role: StatRole;
  counts: ActionCounts;
  out?: boolean;
  imageUrl?: string;
}

const any = (c: ActionCounts) => Object.values(c).some((v) => v > 0);
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const note = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export default function TrackingCardPeek({
  rows,
  dayKey,
  seasonId,
  dayMatches,
  statusOf,
  cfg,
  resolveTeam,
}: {
  rows: Record<string, Row>; // Schlüssel: `${matchId}::${teamId}::${name}`
  dayKey: string;
  seasonId: string;
  dayMatches: Match[];
  statusOf?: (matchId: string) => TrackStatusMap[string] | undefined;
  cfg: ScoringConfig;
  resolveTeam: (key: string) => Team | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pick, setPick] = useState<{ teamId: string; name: string } | null>(null);
  const [published, setPublished] = useState<MatchPlayerStat[] | null>(null);
  useBackClose(open, () => setOpen(false));

  // Veröffentlichte Spieltage = „bisheriger" Kartenwert (wie auf der Website).
  useEffect(() => {
    if (!open || published) return;
    let alive = true;
    fetchPublicStats(seasonId)
      .then((r) => alive && setPublished((r.rows ?? []).filter((x) => x.dayKey !== dayKey)))
      .catch(() => alive && setPublished([]));
    return () => {
      alive = false;
    };
  }, [open, published, seasonId, dayKey]);

  // Alle Spieler dieses Spieltages (aus den Spielen des Abends) – für die Suche.
  const players = useMemo(() => {
    const m = new Map<string, { teamId: string; name: string; teamName: string; imageUrl?: string }>();
    for (const r of Object.values(rows)) {
      const k = `${r.teamId}::${r.playerName}`;
      if (!m.has(k)) m.set(k, { teamId: r.teamId, name: r.playerName, teamName: r.teamName, imageUrl: r.imageUrl });
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const hits = useMemo(() => {
    const q = norm(query);
    if (!q) return [];
    return players.filter((p) => norm(p.name).includes(q) || norm(p.teamName).includes(q)).slice(0, 8);
  }, [players, query]);

  const view = useMemo(() => {
    if (!pick || !published) return null;
    const done = new Set(dayMatches.filter((m) => statusOf?.(m.id)?.status === 'done').map((m) => m.id));
    const teamMatches = dayMatches.filter((m) => m.homeTeamId === pick.teamId || m.awayTeamId === pick.teamId);
    const doneTeam = teamMatches.filter((m) => done.has(m.id)).length;
    // Fertige Spiele dieses Abends – gleiche Regel wie überall: „Spielt nicht" nie,
    // Feldspieler nur mit Aktion, Torwart immer.
    const today: MatchPlayerStat[] = [];
    for (const [k, r] of Object.entries(rows)) {
      const matchId = k.split('::')[0];
      if (!done.has(matchId) || r.teamId !== pick.teamId || r.playerName !== pick.name) continue;
      if (r.out || (r.role !== 'keeper' && !any(r.counts))) continue;
      today.push({ dayKey, matchId, teamId: r.teamId, playerName: r.playerName, role: r.role, counts: r.counts });
    }
    const before = cardForPlayer(pick.name, pick.teamId, published, cfg);
    const now = cardForPlayer(pick.name, pick.teamId, [...published, ...today], cfg);
    const dayNote = today.length ? today.reduce((s, r) => s + matchNote(r.counts, cfg, r.role), 0) / today.length : null;
    return { before, now, played: today.length, doneTeam, teamGames: teamMatches.length, dayNote };
  }, [pick, published, rows, dayMatches, statusOf, cfg, dayKey]);

  const team = pick ? resolveTeam(pick.teamId) : undefined;
  const image = pick
    ? players.find((p) => p.teamId === pick.teamId && p.name === pick.name)?.imageUrl ??
      team?.spielerliste?.find((p) => p.name === pick.name)?.imageUrl
    : undefined;
  const delta = view?.before && view.now ? view.now.card.ges - view.before.card.ges : null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mb-5 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs font-bold uppercase tracking-wider cursor-pointer"
      >
        <IdCard className="w-4 h-4" /> Karte anzeigen
      </button>
    );
  }

  return (
    <div className="mb-5 hl-card p-3 sm:p-4 min-w-0">
      <div className="flex items-center gap-2 mb-3">
        <IdCard className="w-4 h-4 text-hl-gold shrink-0" />
        <div className="font-display font-black uppercase tracking-tight text-[15px] text-hl-gold flex-1 min-w-0">Karte anzeigen</div>
        <button type="button" onClick={goBackLayer} aria-label="Schließen" className="w-8 h-8 grid place-items-center rounded-lg hover:bg-white/10 cursor-pointer shrink-0">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="relative z-30 max-w-md">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-hl-dim pointer-events-none" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Spieler oder Team suchen …"
          className="hl-input w-full pl-9 pr-3 py-2 rounded-xl text-sm"
        />
        {hits.length > 0 && (
          <ul className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-white/10 bg-[#0b1415] shadow-2xl overflow-hidden">
            {hits.map((p) => (
              <li key={`${p.teamId}::${p.name}`}>
                <button
                  type="button"
                  onClick={() => {
                    setPick({ teamId: p.teamId, name: p.name });
                    setQuery('');
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-white/10 cursor-pointer flex items-center gap-2 min-w-0"
                >
                  <span className="font-semibold truncate">{p.name}</span>
                  <span className="text-hl-faint text-xs truncate">· {p.teamName}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {pick && (
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-[190px_1fr] items-start gap-5">
          <div className="w-[190px] mx-auto sm:mx-0">
            {!published ? (
              <div className="aspect-[0.7] rounded-3xl bg-white/5 grid place-items-center text-xs text-hl-dim">Lade …</div>
            ) : view?.now ? (
              <FifaCard card={view.now.card} name={pick.name} imageUrl={image} team={team} delta={delta || null} />
            ) : (
              <div className="aspect-[0.7] rounded-3xl bg-white/5 grid place-items-center text-center px-4 text-xs text-hl-dim">Noch keine Karte – kein ausgewertetes Spiel.</div>
            )}
          </div>
          {view && (
            <div className="min-w-0 space-y-3 pt-1 text-center sm:text-left">
              <div>
                <div className="font-display font-black uppercase tracking-tight text-lg leading-tight">{pick.name}</div>
                <div className="text-xs text-hl-faint">{team?.name ?? pick.teamId}</div>
              </div>
              <div className="flex items-end justify-center sm:justify-start gap-4 flex-wrap">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-hl-dim">Vorher</div>
                  <div className="font-display font-black text-3xl tabular-nums leading-none mt-1">{view.before ? view.before.card.ges : '–'}</div>
                </div>
                <div className="text-hl-dim pb-1">→</div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-hl-dim">Jetzt</div>
                  <div className="font-display font-black text-3xl tabular-nums leading-none mt-1">{view.now ? view.now.card.ges : '–'}</div>
                </div>
                {delta !== null && delta !== 0 && (
                  <div className={`pb-1 inline-flex items-center font-display font-black text-xl ${delta > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {delta > 0 ? <ArrowUp className="w-5 h-5" /> : <ArrowDown className="w-5 h-5" />}
                    {delta > 0 ? `+${delta}` : delta}
                  </div>
                )}
                {!view.before && view.now && <div className="pb-1 text-[11px] font-black uppercase tracking-wider text-brand-accent-light">Neue Karte</div>}
              </div>
              <div className="text-[12.5px] text-hl-soft space-y-1">
                <div>
                  <b className="text-white">{view.doneTeam} von {view.teamGames}</b> Spielen ausgewertet
                  {view.played !== view.doneTeam && <span className="text-hl-faint"> · {view.played} {view.played === 1 ? 'Einsatz' : 'Einsätze'}</span>}
                </div>
                {view.dayNote !== null && (
                  <div>
                    Spieltagsnote bisher: <b className="text-white">{note(view.dayNote)}</b>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
