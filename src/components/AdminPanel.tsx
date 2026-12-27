import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowLeft, ArrowRight, Shield, Plus, Check, Upload, Award, Trash2, CalendarPlus, Camera, X, Radio, Sparkles, Share2, Zap, Image as ImageIcon, Timer, Megaphone, Handshake, ChevronUp, ChevronDown, Star, Landmark, BarChart3, Footprints, Users, Crown } from 'lucide-react';
import { HeroImages, Player, Team, Match, MatchPlayerStat, ScoringConfig, EventConfig, EventArchive, NewsItem, Partner, TeamSponsor, TeamSponsorsMap, SponsorClicksMap, Season } from '../types';
import { apiFetch, uploadImage } from '../lib/api';
import { fetchSponsorClicks } from '../lib/sponsors';
import { ticketAdminList, type TicketAdminConfig } from '../lib/register';
import { calculateEventStandings, calculateEventAwards } from '../lib/eventStandings';
import HomeVideoAdmin from './HomeVideoAdmin';
import HomeMemorialAdmin from './HomeMemorialAdmin';
import PlayerAvatar from './PlayerAvatar';
import { CutoutBatch, CutoutButton } from './CutoutTools';
import PlayerPhotoStudio from './PlayerPhotoStudio';
import { listPortrait, validCutout } from '../lib/playerPhoto';
import { HERO_SLIDE_LABELS, normalizeHeroOrder } from '../lib/heroSlides';
import { AccordionSection, TeamCrest } from './ui';
import { GAME_MINUTES, BREAK_MINUTES, slotTimes, isHHMM } from '../lib/matchTiming';
import { fetchPublicStats, fetchScoring } from '../lib/stats';
import { fetchManagers, saveManagers, fetchManagerConfig, saveManagerConfig, type ManagerConfigView } from '../lib/manager';
import { rankDay, trackedMatchdays, fmtNote, fmtGlove, type DayCandidate } from '../lib/awards';

// Teamnamen tolerant vergleichen (für den Abgleich Event-Team <-> echter Verein).
const normTeamName = (s: string) => s.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();

function ImageUploader({
  label,
  value,
  onChange,
  maxDimension,
}: {
  label: string;
  value: string;
  onChange: (url: string) => void;
  maxDimension?: number;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  const handleFile = async (file: File) => {
    setIsUploading(true);
    try {
      onChange(await uploadImage(file, maxDimension ? { maxDimension } : undefined));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Bild-Upload.');
    } finally {
      setIsUploading(false);
    }
  };

  const pickFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) handleFile(file);
    };
    input.click();
  };

  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-mono text-gray-400 uppercase tracking-wider">{label}</label>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) handleFile(file);
        }}
        className={`relative border-2 border-dashed rounded-xl p-4 transition-all flex flex-col items-center justify-center cursor-pointer ${
          isDragging ? 'border-brand-accent-light bg-brand-accent/10' : 'border-white/10 hover:border-white/20 bg-[#060E0F]/40'
        }`}
        onClick={pickFile}
      >
        {isUploading ? (
          <div className="flex flex-col items-center py-2">
            <div className="animate-spin rounded-full h-5 w-5 border-2 border-brand-accent-light border-t-transparent mb-1.5" />
            <span className="text-[10px] text-gray-400 font-mono">Lädt hoch...</span>
          </div>
        ) : value ? (
          <div className="flex items-center gap-3 w-full">
            <img src={value} alt="Vorschau" loading="lazy" decoding="async" className="w-10 h-10 rounded object-contain bg-white/5 border border-white/10 shrink-0" referrerPolicy="no-referrer" />
            <div className="flex-1 min-w-0">
              <span className="text-[10px] text-gray-400 font-mono block truncate">{value}</span>
              <span className="text-[9px] text-brand-accent-light hover:underline block mt-0.5">Anderes Bild wählen</span>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              title="Bild entfernen"
              aria-label="Bild entfernen"
              className="shrink-0 p-1.5 rounded-md text-gray-400 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="text-center py-1.5 flex flex-col items-center justify-center">
            <Upload className="w-4 h-4 text-brand-accent-light mb-1" />
            <span className="text-brand-accent-light text-[11px] block font-semibold">Bild hochladen</span>
            <span className="text-[9px] text-gray-500 block mt-0.5">Drag & Drop oder Klick (max. 3 MB)</span>
          </div>
        )}
      </div>
    </div>
  );
}

// Kader-Editor: Spieler mit Name + optionalem Foto
function RosterEditor({
  roster,
  teamColor,
  onChange,
  cutouts = false,
  team,
}: {
  roster: Player[];
  teamColor: string;
  onChange: (roster: Player[]) => void;
  cutouts?: boolean; // Foto-Studio + Freisteller (Schere) – nur Liga-Kader
  team?: { name?: string; logoUrl?: string; logoColor?: string }; // für die Vorschau im Foto-Studio
}) {
  const [uploadingIndex, setUploadingIndex] = useState<number | null>(null);
  // Foto-Studio: mit file = neues Foto, ohne = vorhandene Bilder bearbeiten
  const [studio, setStudio] = useState<{ index: number; file?: File; player: Player } | null>(null);
  // Immer den NEUESTEN Kader ändern – Uploads/Freistellen dauern ein paar
  // Sekunden, in denen sich der Kader schon geändert haben kann.
  const rosterRef = React.useRef(roster);
  rosterRef.current = roster;

  const updatePlayer = (index: number, patch: Partial<Player>) => {
    onChange(rosterRef.current.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  };

  // Kapitän setzen/entfernen – höchstens einer pro Team.
  const toggleCaptain = (index: number) => {
    onChange(roster.map((p, i) => ({ ...p, captain: i === index ? !p.captain : false })));
  };

  // Torwart markieren/entfernen – ein Team kann mehrere Torhüter haben. Unabhängig
  // vom Kapitän. Ist nur eine Vorauswahl; wer an einem Abend wirklich im Tor
  // steht, wird im Schiedsrichtermodus festgelegt.
  const toggleGoalkeeper = (index: number) => {
    onChange(roster.map((p, i) => (i === index ? { ...p, goalkeeper: !p.goalkeeper } : p)));
  };

  const handlePhoto = (index: number) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      // Liga-Kader: Foto-Studio – freistellen, Kartenbild und/oder Porträt
      // zuschneiden, Vorschau. Erst „Übernehmen" lädt hoch.
      if (cutouts) {
        const current = rosterRef.current[index];
        if (current) setStudio({ index, file, player: current });
        return;
      }
      setUploadingIndex(index);
      try {
        const imageUrl = await uploadImage(file);
        updatePlayer(index, { imageUrl, cutoutUrl: undefined, cutoutSrc: undefined });
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Fehler beim Bild-Upload.');
      } finally {
        setUploadingIndex(null);
      }
    };
    input.click();
  };

  return (
    <div className="space-y-2">
      {roster.map((player, index) => (
        <div key={index} className="flex items-center gap-2 bg-[#060E0F]/60 border border-white/5 rounded-lg px-2.5 py-2">
          {cutouts && (player.imageUrl || player.portraitUrl) ? (
            // Liga-Kader: Porträt (sonst Kartenbild) – Klick öffnet das Foto-Studio
            // zum Bearbeiten der vorhandenen Bilder.
            <button
              type="button"
              onClick={() => setStudio({ index, player })}
              title="Bilder bearbeiten (Kartenbild / Porträt)"
              className="shrink-0 w-8 h-8 grid place-items-end overflow-hidden rounded-md bg-[repeating-conic-gradient(#ffffff14_0_25%,transparent_0_50%)] bg-[length:8px_8px] cursor-pointer ring-1 ring-white/10 hover:ring-brand-accent-light transition-shadow"
            >
              {listPortrait(player) ? (
                <img src={listPortrait(player)} alt="" className="max-w-full max-h-full object-contain object-bottom" />
              ) : (
                <img src={player.imageUrl} alt="" className="w-full h-full object-cover" />
              )}
            </button>
          ) : validCutout(player) ? (
            // Vorschau der Freistellung
            <span className="shrink-0 w-8 h-8 grid place-items-end overflow-hidden rounded-md bg-[repeating-conic-gradient(#ffffff14_0_25%,transparent_0_50%)] bg-[length:8px_8px]" title="Freigestellt">
              <img src={validCutout(player)} alt="" className="max-w-full max-h-full object-contain object-bottom" />
            </span>
          ) : (
            <PlayerAvatar name={player.name || '?'} imageUrl={player.imageUrl} color={teamColor} size="sm" />
          )}
          <input
            type="number"
            min={0}
            max={999}
            inputMode="numeric"
            value={player.number ?? ''}
            placeholder="#"
            title="Trikotnummer"
            onChange={(e) => {
              const raw = e.target.value.trim();
              const n = raw === '' ? undefined : Math.max(0, Math.min(999, parseInt(raw, 10) || 0));
              updatePlayer(index, { number: n });
            }}
            className="w-12 shrink-0 bg-transparent border-b border-white/10 focus:border-brand-accent-light px-1 py-1 text-sm text-center font-mono text-brand-accent-light focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
          <input
            type="text"
            value={player.name}
            placeholder="Spielername"
            onChange={(e) => updatePlayer(index, { name: e.target.value })}
            className="flex-1 min-w-0 bg-transparent border-b border-white/10 focus:border-brand-accent-light px-1 py-1 text-sm text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => toggleCaptain(index)}
            title={player.captain ? 'Kapitän entfernen' : 'Als Kapitän festlegen'}
            className={`shrink-0 grid place-items-center w-7 h-7 rounded-md text-xs font-display font-black transition-colors cursor-pointer ${
              player.captain
                ? 'bg-brand-accent-light text-[#0b0f10]'
                : 'text-gray-500 hover:text-brand-accent-light hover:bg-white/5'
            }`}
          >
            C
          </button>
          <button
            type="button"
            onClick={() => toggleGoalkeeper(index)}
            title={player.goalkeeper ? 'Torwart entfernen' : 'Als Torwart markieren (mehrere möglich)'}
            className={`shrink-0 grid place-items-center w-7 h-7 rounded-md text-xs font-display font-black transition-colors cursor-pointer ${
              player.goalkeeper
                ? 'bg-amber-500 text-[#0b0f10]'
                : 'text-gray-500 hover:text-amber-400 hover:bg-white/5'
            }`}
          >
            T
          </button>
          <button
            type="button"
            onClick={() => handlePhoto(index)}
            disabled={uploadingIndex === index}
            title="Spielerfoto hochladen"
            className="shrink-0 p-1.5 text-gray-400 hover:text-brand-accent-light hover:bg-white/5 rounded-md transition-colors cursor-pointer disabled:opacity-40"
          >
            {uploadingIndex === index ? (
              <span className="block w-4 h-4 border-2 border-brand-accent-light border-t-transparent rounded-full animate-spin" />
            ) : (
              <Camera className="w-4 h-4" />
            )}
          </button>
          {cutouts && <CutoutButton player={player} onDone={(patch) => updatePlayer(index, patch)} />}
          {(player.imageUrl || player.portraitUrl) && (
            <button
              type="button"
              onClick={() => updatePlayer(index, { imageUrl: undefined, cutoutUrl: undefined, cutoutSrc: undefined, portraitUrl: undefined })}
              title="Fotos entfernen (Kartenbild und Porträt)"
              className="shrink-0 p-1.5 text-gray-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onChange(roster.filter((_, i) => i !== index))}
            title="Spieler entfernen"
            className="shrink-0 p-1.5 text-gray-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-md transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...roster, { name: '' }])}
        className="w-full flex items-center justify-center gap-1.5 border border-dashed border-white/15 hover:border-brand-accent-light/50 text-gray-400 hover:text-brand-accent-light rounded-lg py-2 text-xs font-mono uppercase tracking-wider transition-colors cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5" />
        Spieler hinzufügen
      </button>
      {studio && (
        <PlayerPhotoStudio
          file={studio.file}
          player={studio.player}
          team={team}
          onClose={() => setStudio(null)}
          onDone={(patch) => updatePlayer(studio.index, patch)}
        />
      )}
    </div>
  );
}

interface AdminPanelProps {
  teams: Team[];
  matches: Match[];
  currentSeasonLabel: string;
  nextSeasonLabel: string;
  // Alle verwaltbaren Saisons (aktuell + Entwurf/Season 2), damit Vereine gezielt
  // einer Saison zugeordnet werden können. `currentSeasonId` = die aktive Saison.
  seasons: Season[];
  currentSeasonId: string;
  isSuperadmin: boolean;
  // Granulare Sichtbarkeit einzelner Sektionen (Spiel-Admin sieht nur einen Teil).
  canManageClubs: boolean; // Klubs/Kader
  canManageSeason: boolean; // Saison verwalten
  canEditHomepage: boolean; // Startseite (Hero/Countdown), News-Ticker
  canManagePartners: boolean; // Partner-Logos & Sponsoren-Klicks
  canManagePom: boolean; // Spieler des Monats
  canManageChannels: boolean; // Twitch/Social, Event/Testspiel
  onAddTeam: (team: Omit<Team, 'id'>) => Promise<boolean>;
  onEditTeam: (teamId: string, updatedData: Partial<Team>) => Promise<boolean>;
  onDeleteTeam: (teamId: string) => Promise<boolean>;
  onStartSeason: (label: string) => Promise<boolean>;
  // Season-Verwaltung direkt in der Klubs-Sektion (Umschalter oben).
  onCreateDraftSeason: (label: string) => Promise<boolean>;
  onPublishSeason: (id: string) => Promise<boolean>;
  onSetCurrentSeason: (id: string) => Promise<boolean>;
  onRenameSeason: (id: string, label: string) => Promise<boolean>;
  onDeleteDraftSeason: (id: string) => Promise<boolean>;
  onCopySeasonTeams: (fromSeasonId: string, toSeasonId: string) => Promise<boolean>;
  demoActive: boolean;
  onToggleDemo: () => Promise<boolean>;
}

const MONTH_NAMES = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

// Pro-Spieler-Monatswerte (Tore/Vorlagen) aus den Torschützen-/Vorlagendaten.
// Nutzt den aktuellen Kalendermonat; gibt es dort keine Daten, den jüngsten Monat mit Spielen.
function monthPlayerStats(matches: Match[]) {
  const withGoals = matches.filter(
    (m) => (m.status === 'beendet' || m.status === 'live') && Array.isArray(m.scorers) && m.scorers.length > 0
  );
  if (withGoals.length === 0) return null;

  const monthOf = (d: string) => (d || '').slice(0, 7); // 'YYYY-MM'
  const now = new Date();
  const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthKeys = Array.from(new Set(withGoals.map((m) => monthOf(m.date))));
  const key = monthKeys.includes(currentKey) ? currentKey : monthKeys.sort().reverse()[0];

  const monthMatches = withGoals.filter((m) => monthOf(m.date) === key);
  // Verschlüsselt nach Team UND Name, damit gleiche Namen in verschiedenen Teams
  // nicht verschmelzen (Schlüssel: `teamId::name`).
  const byName: Record<string, { name: string; teamId: string; goals: number; assists: number }> = {};
  const bump = (name: string, teamId: string, field: 'goals' | 'assists') => {
    if (!name || name === 'Eigentor' || name === 'Unbekannt') return;
    const k = `${teamId}::${name}`;
    if (!byName[k]) byName[k] = { name, teamId, goals: 0, assists: 0 };
    byName[k][field] += 1;
  };

  monthMatches.forEach((m) =>
    (m.scorers || []).forEach((s) => {
      bump(s.playerName, s.teamId, 'goals');
      if (s.assistName) bump(s.assistName, s.teamId, 'assists');
    })
  );

  const [y, mm] = key.split('-');
  return { byName, key, monthLabel: `${MONTH_NAMES[parseInt(mm, 10) - 1]} ${y}` };
}

export default function AdminPanel({
  teams,
  matches,
  currentSeasonLabel,
  nextSeasonLabel,
  seasons,
  currentSeasonId,
  isSuperadmin,
  canManageClubs,
  canManageSeason,
  canEditHomepage,
  canManagePartners,
  canManagePom,
  canManageChannels,
  onAddTeam,
  onEditTeam,
  onDeleteTeam,
  onStartSeason,
  onCreateDraftSeason,
  onPublishSeason,
  onSetCurrentSeason,
  onRenameSeason,
  onDeleteDraftSeason,
  onCopySeasonTeams,
  demoActive,
  onToggleDemo,
}: AdminPanelProps) {
  const [isTogglingDemo, setIsTogglingDemo] = useState(false);
  const colors = [
    { name: 'Blau', hex: '#3B82F6' },
    { name: 'Gelb', hex: '#F59E0B' },
    { name: 'Rot', hex: '#EF4444' },
    { name: 'Grün', hex: '#10B981' },
    { name: 'Lila', hex: '#8B5CF6' },
    { name: 'Cyan', hex: '#06B6D4' },
    { name: 'Pink', hex: '#EC4899' },
    { name: 'Teal', hex: '#14B8A6' },
    { name: 'Orange', hex: '#F97316' },
  ];
  // Wappen-Emoji (logoIcon) wird nicht mehr im Formular gewählt – es wird im
  // öffentlichen Kern-Wappen ohnehin nicht angezeigt (dort zählt Logo/Kürzel).
  // Neue Clubs bekommen einen neutralen Default; bestehende behalten ihr Emoji.
  const DEFAULT_CREST = '🛡️';

  // Verwaltbare Saisons: aus diesem Pool wählt man beim Anlegen/Bearbeiten, zu
  // welcher Saison ein Verein gehört (Liga 1 / Liga 2). Chronologisch, aktuelle
  // zuerst dann Entwürfe – für den Umschalter oben in der Klubs-Sektion.
  const manageableSeasons = seasons;
  // Welche Saison wird gerade bearbeitet (steuert die ganze Klubs-Sektion).
  const [workingSeasonId, setWorkingSeasonId] = useState(currentSeasonId);
  const workingSeason =
    manageableSeasons.find((s) => s.id === workingSeasonId) ??
    manageableSeasons.find((s) => s.id === currentSeasonId) ??
    manageableSeasons[0] ??
    null;
  const effectiveWorkingId = workingSeason?.id ?? currentSeasonId;
  // Season-Verwaltungs-Aktionen (anlegen/umbenennen/live/übernehmen).
  const [seasonBusy, setSeasonBusy] = useState(false);
  const [renamingSeasonId, setRenamingSeasonId] = useState<string | null>(null);
  const [renameSeasonText, setRenameSeasonText] = useState('');
  const runSeason = async (fn: () => Promise<boolean>) => {
    setSeasonBusy(true);
    try {
      await fn();
    } finally {
      setSeasonBusy(false);
    }
  };
  // Ein Verein gehört zur bearbeiteten Saison, wenn seine seasonIds sie enthalten
  // (oder leer sind = Altbestand, zählt zu allen Saisons).
  const belongsToWorking = (t: Team) =>
    !Array.isArray(t.seasonIds) || t.seasonIds.length === 0 || t.seasonIds.includes(effectiveWorkingId);
  const workingTeams = teams.filter(belongsToWorking);
  // Andere Saison, aus der man Teams übernehmen kann (bevorzugt die aktuelle).
  const copySourceSeason =
    manageableSeasons.find((s) => s.id !== effectiveWorkingId && s.id === currentSeasonId) ??
    manageableSeasons.find((s) => s.id !== effectiveWorkingId) ??
    null;

  // Neuen Club anlegen
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamShort, setNewTeamShort] = useState('');
  const [newTeamColor, setNewTeamColor] = useState('#3B82F6');
  const [formSuccess, setFormSuccess] = useState(false);

  // Club bearbeiten
  const [selectedEditTeamId, setSelectedEditTeamId] = useState('');
  const [editTeamName, setEditTeamName] = useState('');
  const [editTeamShort, setEditTeamShort] = useState('');
  const [editTeamColor, setEditTeamColor] = useState('#3B82F6');
  const [editTeamLogoUrl, setEditTeamLogoUrl] = useState('');
  // Saison-Zugehörigkeit des bearbeiteten Vereins (welche Saisons zeigen ihn).
  const [editTeamSeasonIds, setEditTeamSeasonIds] = useState<string[]>([]);
  const [editTeamRoster, setEditTeamRoster] = useState<Player[]>([]);
  const [editSuccess, setEditSuccess] = useState(false);
  // Team-/Trikot-Sponsoren: globale Map (einmal geladen) + Sponsoren des aktuell
  // bearbeiteten Teams.
  const [teamSponsorsMap, setTeamSponsorsMap] = useState<TeamSponsorsMap>({});
  const [editTeamSponsors, setEditTeamSponsors] = useState<TeamSponsor[]>([]);
  // Team-Manager (Captains): E-Mails, die auf /kader den Abend-Kader melden dürfen.
  const [managersMap, setManagersMap] = useState<Record<string, string[]>>({});
  const [editTeamManagers, setEditTeamManagers] = useState('');
  // Freigabe der Kader-Meldung (/kader) + Übersicht, wer schon gemeldet hat.
  const [mgrCfg, setMgrCfg] = useState<ManagerConfigView | null>(null);
  const [mgrDay, setMgrDay] = useState(0);
  const [mgrBusy, setMgrBusy] = useState(false);
  const loadMgrCfg = () =>
    fetchManagerConfig()
      .then((c) => {
        setMgrCfg(c);
        setMgrDay(c.matchday ?? c.suggested ?? 0);
      })
      .catch(() => setMgrCfg(null));
  useEffect(() => {
    if (canManageClubs) void loadMgrCfg();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageClubs]);
  const setMgrOpen = async (open: boolean) => {
    if (open && !mgrDay) {
      alert('Bitte zuerst den Spieltag wählen.');
      return;
    }
    setMgrBusy(true);
    try {
      await saveManagerConfig(open, mgrDay || null);
      await loadMgrCfg();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.');
    } finally {
      setMgrBusy(false);
    }
  };

  // Spieler des Monats
  const [pomName, setPomName] = useState('');
  const [pomClub, setPomClub] = useState('');
  const [pomTeamId, setPomTeamId] = useState('');
  const [pomGoals, setPomGoals] = useState(0);
  const [pomAssists, setPomAssists] = useState(0);
  const [pomImage, setPomImage] = useState('');
  const [pomMatchday, setPomMatchday] = useState(0); // Spieltag-Nummer für „Spieler des Spieltages N"
  const [pomSponsorId, setPomSponsorId] = useState(''); // Partner-ID des Sponsors
  const [pomSuccess, setPomSuccess] = useState(false);
  // Ist gerade eine „Nur Super-Admins"-Vorschau der Auszeichnung aktiv?
  const [pomPreview, setPomPreview] = useState(false);
  const [pomAutoNote, setPomAutoNote] = useState('');
  const [pomAutoBusy, setPomAutoBusy] = useState(false);
  // Torwart des Spieltages (optional – leer = nur der Spieler wird gezeigt)
  const [keeperTeamId, setKeeperTeamId] = useState('');
  const [keeperName, setKeeperName] = useState('');
  const [keeperImage, setKeeperImage] = useState('');

  // Monatswerte pro Spieler (für automatische Tore/Vorlagen bei Spielerauswahl)
  const pomMonth = useMemo(() => monthPlayerStats(matches), [matches]);
  const pomTeam = useMemo(() => teams.find((t) => t.id === pomTeamId) ?? null, [teams, pomTeamId]);
  const keeperTeam = useMemo(() => teams.find((t) => t.id === keeperTeamId) ?? null, [teams, keeperTeamId]);

  const handleSelectKeeperTeam = (teamId: string) => {
    setKeeperTeamId(teamId);
    setKeeperName('');
    setKeeperImage('');
  };
  const handleSelectKeeper = (name: string) => {
    setKeeperName(name);
    setKeeperImage(keeperTeam?.spielerliste?.find((p) => p.name === name)?.imageUrl ?? '');
  };

  // Verein wählen: setzt Team + Vereinsname, Spieler wird zurückgesetzt
  const handleSelectPomTeam = (teamId: string) => {
    setPomTeamId(teamId);
    setPomClub(teams.find((t) => t.id === teamId)?.name ?? '');
    setPomName('');
    setPomAutoNote('');
  };

  // Spieler aus dem Kader wählen: Name + Foto + Monats-Tore/-Vorlagen automatisch
  const handleSelectPomPlayer = (name: string) => {
    setPomName(name);
    const rosterImg = pomTeam?.spielerliste?.find((p) => p.name === name)?.imageUrl;
    if (rosterImg) setPomImage(rosterImg);
    const stat = pomMonth?.byName[`${pomTeamId}::${name}`];
    setPomGoals(stat?.goals ?? 0);
    setPomAssists(stat?.assists ?? 0);
    setPomAutoNote('');
  };

  // Twitch-Livestream (manueller Schalter)
  const [twitchChannel, setTwitchChannel] = useState('');
  const [twitchLive, setTwitchLive] = useState(false);
  const [twitchSuccess, setTwitchSuccess] = useState(false);

  // Social-Media-Links (Instagram / TikTok / YouTube)
  const [socialInstagram, setSocialInstagram] = useState('');
  const [socialTiktok, setSocialTiktok] = useState('');
  const [socialYoutube, setSocialYoutube] = useState('');
  const [socialSuccess, setSocialSuccess] = useState(false);

  // Partner / Sponsoren-Logos (Sektion unten auf jeder Seite) – nur Super-Admin
  const [partners, setPartners] = useState<Partner[]>([]);
  const [partnersSuccess, setPartnersSuccess] = useState(false);
  const [partnersSaving, setPartnersSaving] = useState(false);

  // Eigene Hero-Hintergrundbilder (Startseite)
  const [heroImages, setHeroImages] = useState<HeroImages>({ match: '', pom: '', table: '' });
  const [heroSuccess, setHeroSuccess] = useState(false);

  // Countdown (Startseite)
  const [countdownActive, setCountdownActive] = useState(false);
  const [countdownTarget, setCountdownTarget] = useState('2026-10-04T19:00');
  const [countdownTitle, setCountdownTitle] = useState('Till Season begins');
  const [countdownKicker, setCountdownKicker] = useState(''); // kleine Zeile oben (leer = wie Text dahinter)
  // Opening Night: goldene Farbwelt + Anmelde-Taste unter dem Timer.
  const [countdownBackdrop, setCountdownBackdrop] = useState(''); // großes Wort hinter den Zahlen
  const [countdownGold, setCountdownGold] = useState(false);
  const [countdownCtaLabel, setCountdownCtaLabel] = useState('');
  const [countdownCtaKey, setCountdownCtaKey] = useState('');
  // Ticket-Veranstaltungen, damit der Countdown direkt mit einer verknüpft
  // werden kann (Datum, Schlüssel und Tastentext kommen dann von dort).
  const [ticketEvents, setTicketEvents] = useState<TicketAdminConfig[]>([]);
  useEffect(() => {
    ticketAdminList().then((d) => setTicketEvents(d.events ?? [])).catch(() => setTicketEvents([]));
  }, []);
  const [countdownSuccess, setCountdownSuccess] = useState(false);

  // News-Laufband (Ticker unter der Navigation)
  const [news, setNews] = useState<NewsItem[]>([]);
  const [newsActive, setNewsActive] = useState(true); // Schalter: eigene Nachrichten im Ticker an/aus
  const [newsSuccess, setNewsSuccess] = useState(false);
  const [newsSaving, setNewsSaving] = useState(false);

  // Sonder-Events (Testspiel-Archiv)
  const [eventArchive, setEventArchive] = useState<EventArchive | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [eventSuccess, setEventSuccess] = useState(false);
  const [openEventMatch, setOpenEventMatch] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [retimeStart, setRetimeStart] = useState('');
  const [openRosterTeam, setOpenRosterTeam] = useState<string | null>(null);
  const [addTeamMode, setAddTeamMode] = useState<'menu' | 'copy' | 'new' | null>(null);
  const [newEventTeamName, setNewEventTeamName] = useState('');
  // Beim Kopieren eines Liga-Vereins ins Testspiel: nach Saison filtern
  // ('' = alle Saisons). So kann man gezielt Season-1- oder Season-2-Teams wählen.
  const [eventCopySeasonId, setEventCopySeasonId] = useState<string>('');

  // Neue Saison starten
  const [seasonModalOpen, setSeasonModalOpen] = useState(false);
  const [newSeasonLabel, setNewSeasonLabel] = useState('');
  const [isStartingSeason, setIsStartingSeason] = useState(false);

  useEffect(() => {
    apiFetch<{ name: string; club: string; teamId?: string; goals: number; assists: number; image: string; matchday?: number; sponsorId?: string; keeper?: { name: string; teamId: string; image: string } | null; preview?: boolean }>('/api/player-of-the-month?admin=1')
      .then((data) => {
        setPomPreview(!!data.preview);
        setPomName(data.name || '');
        setPomClub(data.club || '');
        setPomTeamId(data.teamId || '');
        setPomGoals(data.goals || 0);
        setPomAssists(data.assists || 0);
        setPomImage(data.image || '');
        setPomMatchday(data.matchday || 0);
        setPomSponsorId(data.sponsorId || '');
        setKeeperTeamId(data.keeper?.teamId || '');
        setKeeperName(data.keeper?.name || '');
        setKeeperImage(data.keeper?.image || '');
      })
      .catch(() => {
        // Noch kein Spieler des Spieltages gepflegt
      });
  }, []);

  // mode 'preview' = nur Super-Admins sehen es auf der Website; 'public' = alle.
  const handleSavePom = async (mode: 'public' | 'preview' = 'public') => {
    if (!pomName.trim()) {
      alert('Bitte einen Spieler-Namen eingeben.');
      return;
    }
    if (mode === 'public' && !window.confirm('Auszeichnung jetzt für ALLE auf der Website zeigen?')) return;
    try {
      await apiFetch('/api/player-of-the-month', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          name: pomName.trim(),
          club: pomClub.trim(),
          teamId: pomTeamId,
          goals: Number(pomGoals),
          assists: Number(pomAssists),
          image: pomImage,
          matchday: Number(pomMatchday),
          sponsorId: pomSponsorId,
          keeper: keeperName.trim()
            ? {
                name: keeperName.trim(),
                teamId: keeperTeamId,
                club: teams.find((t) => t.id === keeperTeamId)?.name ?? '',
                image: keeperImage,
              }
            : null,
        }),
      });
      setPomPreview(mode === 'preview');
      setPomSuccess(true);
      setTimeout(() => setPomSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    }
  };

  // Neuer Spieltag, noch ohne Sieger: Startseite zeigt „Spieler/Torwart des
  // N. Spieltages" mit leeren Wartekarten + Ladebalken, bis ausgewertet ist.
  const handleWaitPom = async () => {
    if (!window.confirm(`Auf den ${waitDay}. Spieltag umstellen?\n\nDie Startseite zeigt dann „Spieler/Torwart des ${waitDay}. Spieltages" mit leeren Karten und Ladebalken, bis ihr die Sieger eintragt.`)) return;
    try {
      await apiFetch('/api/player-of-the-month', {
        method: 'POST',
        body: JSON.stringify({ waiting: true, name: '', matchday: waitDay, sponsorId: pomSponsorId }),
      });
      setPomName('');
      setPomClub('');
      setPomTeamId('');
      setPomGoals(0);
      setPomAssists(0);
      setPomImage('');
      setPomMatchday(waitDay);
      setKeeperName('');
      setKeeperTeamId('');
      setKeeperImage('');
      setPomPreview(false);
      setPomSuccess(true);
      setTimeout(() => setPomSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    }
  };

  // Vorschau verwerfen: die öffentliche Auszeichnung (falls vorhanden) bleibt.
  const handleDiscardPomPreview = async () => {
    if (!window.confirm('Vorschau verwerfen? Die öffentliche Auszeichnung bleibt unverändert.')) return;
    try {
      await apiFetch('/api/player-of-the-month?preview=1', { method: 'DELETE' });
      setPomPreview(false);
      setPomSuccess(true);
      setTimeout(() => setPomSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Verwerfen.');
    }
  };

  // Auszeichnung komplett entfernen: leert Formular + Datenbank -> Karte verschwindet von der Startseite.
  const handleClearPom = async () => {
    if (!window.confirm('Spieler des Spieltages wirklich entfernen? Die Karte verschwindet dann von der Startseite.')) return;
    try {
      await apiFetch('/api/player-of-the-month', { method: 'DELETE' });
      setPomName('');
      setPomClub('');
      setPomTeamId('');
      setPomGoals(0);
      setPomAssists(0);
      setPomImage('');
      setPomMatchday(0);
      setPomSponsorId('');
      setKeeperTeamId('');
      setKeeperName('');
      setKeeperImage('');
      setPomAutoNote('');
      setPomSuccess(true);
      setTimeout(() => setPomSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Entfernen.');
    }
  };

  // Spieler + Torwart des Spieltages aus den GETRACKTEN Werten: Ranglisten je
  // Spieltag (beste Spieltagsnote zuerst). „Automatisch übernehmen" setzt jeweils
  // Platz 1, ein Klick auf einen Kandidaten übernimmt diesen. Erst „Speichern"
  // bringt es auf die Startseite – dort bleibt es, bis der nächste Spieltag
  // gespeichert wird.
  const [awardRows, setAwardRows] = useState<MatchPlayerStat[]>([]);
  const [awardCfg, setAwardCfg] = useState<ScoringConfig | null>(null);
  const [awardDay, setAwardDay] = useState(0);

  const loadAwardData = async () => {
    setPomAutoBusy(true);
    try {
      const [{ rows }, cfg] = await Promise.all([fetchPublicStats(currentSeasonId), fetchScoring()]);
      setAwardRows(rows);
      setAwardCfg(cfg);
      const days = trackedMatchdays(rows, currentSeasonId);
      setAwardDay((d) => (d && days.includes(d) ? d : 0)); // 0 → neuester Spieltag (siehe awardDays)
    } catch {
      /* keine Tracking-Daten erreichbar */
    } finally {
      setPomAutoBusy(false);
    }
  };
  useEffect(() => {
    if (canManagePom && currentSeasonId) void loadAwardData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManagePom, currentSeasonId]);

  // Auswählbar: alle getrackten Spieltage UND alle schon gespielten – auch wenn
  // noch kein Spiel davon im Tracking angefasst ist (dann: „Auf N. Spieltag umstellen").
  const trackedDays = useMemo(() => trackedMatchdays(awardRows, currentSeasonId), [awardRows, currentSeasonId]);
  const awardDays = useMemo(() => {
    const set = new Set(trackedDays);
    for (const m of matches) {
      if (m.seasonId === currentSeasonId && m.matchday > 0 && (m.status === 'beendet' || m.status === 'live')) set.add(m.matchday);
    }
    return [...set].sort((a, b) => a - b);
  }, [trackedDays, matches, currentSeasonId]);
  useEffect(() => {
    if (awardDays.length && !awardDays.includes(awardDay)) setAwardDay(awardDays[awardDays.length - 1]);
  }, [awardDays, awardDay]);
  const awardDayTracked = trackedDays.includes(awardDay);
  // Spieltag für „Auf N. Spieltag umstellen" (siehe handleWaitPom): der gewählte,
  // wenn er noch keine Tracking-Daten hat – sonst der nächste nach dem letzten.
  const waitDay =
    awardDay && !awardDayTracked
      ? awardDay
      : pomName.trim()
        ? Math.max(pomMatchday, trackedDays[trackedDays.length - 1] ?? 0) + 1
        : Math.max(pomMatchday, 1);
  const awardField = useMemo(
    () => (awardCfg && awardDay ? rankDay(awardRows, currentSeasonId, awardCfg, awardDay, 'field') : []),
    [awardRows, awardCfg, awardDay, currentSeasonId]
  );
  const awardKeeper = useMemo(
    () => (awardCfg && awardDay ? rankDay(awardRows, currentSeasonId, awardCfg, awardDay, 'keeper') : []),
    [awardRows, awardCfg, awardDay, currentSeasonId]
  );

  const rosterImage = (teamId: string, name: string) =>
    teams.find((t) => t.id === teamId)?.spielerliste?.find((p) => p.name === name)?.imageUrl ?? '';
  const pickField = (c: DayCandidate) => {
    setPomTeamId(c.teamId);
    setPomClub(teams.find((t) => t.id === c.teamId)?.name ?? '');
    setPomName(c.name);
    setPomGoals(c.counts.goal);
    setPomAssists(c.counts.assist);
    setPomImage(rosterImage(c.teamId, c.name));
    setPomMatchday(awardDay);
  };
  const pickKeeper = (c: DayCandidate) => {
    setKeeperTeamId(c.teamId);
    setKeeperName(c.name);
    setKeeperImage(rosterImage(c.teamId, c.name));
    setPomMatchday(awardDay);
  };

  const handleAutoPom = () => {
    if (!awardDay || (!awardField[0] && !awardKeeper[0])) {
      alert('Für diesen Spieltag gibt es noch keine live geschalteten Tracking-Daten.');
      return;
    }
    const parts: string[] = [];
    if (awardField[0]) {
      pickField(awardField[0]);
      parts.push(`Spieler: ${awardField[0].name} (${fmtNote(awardField[0].note)})`);
    }
    if (awardKeeper[0]) {
      pickKeeper(awardKeeper[0]);
      parts.push(`Torwart: ${awardKeeper[0].name} (${fmtGlove(awardKeeper[0].glove ?? 0)} Handschuh-Pkt. pro Spiel)`);
    }
    setPomMatchday(awardDay);
    setPomAutoNote(`${awardDay}. Spieltag übernommen – ${parts.join(' · ')}. Jetzt noch „Speichern" drücken.`);
  };

  // Twitch-Konfiguration laden
  useEffect(() => {
    apiFetch<{ channel: string; isLive: boolean }>('/api/twitch')
      .then((data) => {
        setTwitchChannel(data.channel || '');
        setTwitchLive(Boolean(data.isLive));
      })
      .catch(() => {
        /* noch nicht konfiguriert */
      });
  }, []);

  const handleSaveTwitch = async (nextLive?: boolean) => {
    const isLive = typeof nextLive === 'boolean' ? nextLive : twitchLive;
    try {
      const saved = await apiFetch<{ channel: string; isLive: boolean }>('/api/twitch', {
        method: 'POST',
        body: JSON.stringify({ channel: twitchChannel.trim(), isLive }),
      });
      setTwitchChannel(saved.channel || '');
      setTwitchLive(Boolean(saved.isLive));
      setTwitchSuccess(true);
      setTimeout(() => setTwitchSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    }
  };

  // Social-Media-Links laden
  useEffect(() => {
    apiFetch<{ instagram: string; tiktok: string; youtube: string }>('/api/twitch?resource=social')
      .then((data) => {
        setSocialInstagram(data.instagram || '');
        setSocialTiktok(data.tiktok || '');
        setSocialYoutube(data.youtube || '');
      })
      .catch(() => {
        /* noch nicht konfiguriert */
      });
  }, []);

  const handleSaveSocial = async () => {
    try {
      const saved = await apiFetch<{ instagram: string; tiktok: string; youtube: string }>('/api/twitch?resource=social', {
        method: 'POST',
        body: JSON.stringify({
          instagram: socialInstagram.trim(),
          tiktok: socialTiktok.trim(),
          youtube: socialYoutube.trim(),
        }),
      });
      setSocialInstagram(saved.instagram || '');
      setSocialTiktok(saved.tiktok || '');
      setSocialYoutube(saved.youtube || '');
      setSocialSuccess(true);
      setTimeout(() => setSocialSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    }
  };

  // Sponsoren-Klick-Statistik – gehört zum Bereich „Partner".
  const [sponsorClicks, setSponsorClicks] = useState<SponsorClicksMap>({});
  const loadSponsorClicks = React.useCallback(() => {
    if (!canManagePartners) return;
    fetchSponsorClicks()
      .then((data) => setSponsorClicks(data && typeof data === 'object' ? data : {}))
      .catch(() => { /* noch keine Klicks / kein Zugriff */ });
  }, [canManagePartners]);
  useEffect(() => { loadSponsorClicks(); }, [loadSponsorClicks]);

  // Klick-Zeilen für die Übersicht: bekannte Partner (auch mit 0 Klicks) +
  // alle sonst getrackten Sponsoren (z.B. Team-Sponsoren), nach Klicks sortiert.
  const sponsorRows = useMemo(() => {
    const labelFor = (k: string) =>
      (({
        partners: 'Partner-Leiste (unten)',
        'spieler-des-spieltages': 'Spieler des Spieltages',
        'team-sponsor': 'Team-Seite',
        unbekannt: 'Sonstige',
      }) as Record<string, string>)[k] || k;
    const rows: { id: string; name: string; total: number; placements: { label: string; count: number }[]; lastAt: string }[] = [];
    const seen = new Set<string>();
    const push = (id: string, fallbackName: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      const e = sponsorClicks[id];
      const placements = e && e.placements
        ? Object.entries(e.placements).map(([k, v]) => ({ label: labelFor(k), count: Number(v) || 0 })).sort((a, b) => b.count - a.count)
        : [];
      rows.push({ id, name: e?.name || fallbackName || 'Sponsor', total: Number(e?.total) || 0, placements, lastAt: e?.lastAt || '' });
    };
    partners.forEach((p) => push(p.id, p.name));
    Object.keys(sponsorClicks).forEach((id) => push(id, sponsorClicks[id]?.name || ''));
    rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    return rows;
  }, [sponsorClicks, partners]);
  const sponsorClicksTotal = useMemo(() => sponsorRows.reduce((s, r) => s + r.total, 0), [sponsorRows]);

  // Partner laden (nur relevant für Super-Admin, schadet sonst aber nicht).
  // Altdaten mit `main:true` (statt `tier`) werden auf die neue Stufe migriert.
  // Partner werden für die Partner-Sektion (Super-Admin) UND für die
  // Sponsor-Auswahl beim „Spieler des Spieltages" (auch Spiel-Admins) gebraucht.
  useEffect(() => {
    if (!canManagePartners && !canManagePom) return;
    apiFetch<{ items: Partner[] }>('/api/twitch?resource=partners')
      .then((data) => {
        const items = (Array.isArray(data.items) ? data.items : []).map((p) => ({
          ...p,
          tier: p.tier ?? ((p as unknown as { main?: boolean }).main ? 'main' : 'normal'),
          label: p.label ?? '',
        }));
        setPartners(items);
      })
      .catch(() => {
        /* noch nicht konfiguriert */
      });
  }, [canManagePartners, canManagePom]);

  const addPartner = () => {
    setPartners((prev) => [
      ...prev,
      { id: `p-${Date.now()}`, name: '', logoUrl: '', linkUrl: '', tier: 'normal', label: '' },
    ]);
  };

  const updatePartner = (id: string, patch: Partial<Partner>) => {
    setPartners((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const removePartner = (id: string) => {
    setPartners((prev) => prev.filter((p) => p.id !== id));
  };

  // Reihenfolge per Hoch/Runter tauschen (bestimmt die Anzeige-Reihenfolge)
  const movePartner = (index: number, dir: -1 | 1) => {
    setPartners((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleSavePartners = async () => {
    setPartnersSaving(true);
    try {
      const saved = await apiFetch<{ items: Partner[] }>('/api/twitch?resource=partners', {
        method: 'POST',
        body: JSON.stringify({ items: partners }),
      });
      setPartners(Array.isArray(saved.items) ? saved.items : []);
      setPartnersSuccess(true);
      setTimeout(() => setPartnersSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    } finally {
      setPartnersSaving(false);
    }
  };

  // Hero-Hintergrundbilder laden
  useEffect(() => {
    apiFetch<HeroImages>('/api/twitch?resource=hero')
      .then((data) => setHeroImages({ match: data.match || '', pom: data.pom || '', table: data.table || '', order: normalizeHeroOrder(data.order) }))
      .catch(() => {
        /* noch nicht konfiguriert */
      });
  }, []);

  const handleSaveHero = async () => {
    try {
      const saved = await apiFetch<HeroImages>('/api/twitch?resource=hero', {
        method: 'POST',
        body: JSON.stringify({ ...heroImages, order: normalizeHeroOrder(heroImages.order) }),
      });
      setHeroImages({ match: saved.match || '', pom: saved.pom || '', table: saved.table || '', order: normalizeHeroOrder(saved.order) });
      setHeroSuccess(true);
      setTimeout(() => setHeroSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    }
  };

  // Countdown laden
  useEffect(() => {
    apiFetch<{ active: boolean; target: string; title: string; kicker?: string; backdrop?: string; gold?: boolean; ctaLabel?: string; ctaTicketKey?: string }>('/api/twitch?resource=countdown')
      .then((data) => {
        setCountdownActive(!!data.active);
        setCountdownTarget(data.target || '2026-10-04T19:00');
        setCountdownTitle(typeof data.title === 'string' ? data.title : 'Till Season begins');
        setCountdownKicker(typeof data.kicker === 'string' ? data.kicker : '');
        setCountdownBackdrop(typeof data.backdrop === 'string' ? data.backdrop : '');
        setCountdownGold(!!data.gold);
        setCountdownCtaLabel(typeof data.ctaLabel === 'string' ? data.ctaLabel : '');
        setCountdownCtaKey(typeof data.ctaTicketKey === 'string' ? data.ctaTicketKey : '');
      })
      .catch(() => {
        /* noch nicht konfiguriert */
      });
  }, []);

  // Countdown speichern (optional mit überschriebenem active-Wert für den Schalter)
  const saveCountdown = async (nextActive = countdownActive) => {
    try {
      const saved = await apiFetch<{ active: boolean; target: string; title: string }>('/api/twitch?resource=countdown', {
        method: 'POST',
        body: JSON.stringify({
          active: nextActive, target: countdownTarget.trim(), title: countdownTitle.trim(), kicker: countdownKicker.trim(),
          backdrop: countdownBackdrop.trim(), gold: countdownGold, ctaLabel: countdownCtaLabel.trim(), ctaTicketKey: countdownCtaKey.trim(),
        }),
      });
      setCountdownActive(!!saved.active);
      setCountdownTarget(saved.target || '2026-10-04T19:00');
      setCountdownTitle(typeof saved.title === 'string' ? saved.title : '');
      setCountdownSuccess(true);
      setTimeout(() => setCountdownSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    }
  };

  // News-Laufband laden
  useEffect(() => {
    apiFetch<{ active?: boolean; items: NewsItem[] }>('/api/twitch?resource=news')
      .then((data) => {
        setNews(Array.isArray(data?.items) ? data.items : []);
        setNewsActive(data?.active !== false);
      })
      .catch(() => {
        /* noch keine News gepflegt */
      });
  }, []);

  // Ein leeres News-Feld anhängen
  const addNews = () =>
    setNews((list) => [...list, { id: `news-${Date.now()}-${list.length}`, text: '' }]);

  // Text eines News-Eintrags ändern
  const updateNews = (id: string, text: string) =>
    setNews((list) => list.map((n) => (n.id === id ? { ...n, text } : n)));

  // Einen News-Eintrag entfernen
  const removeNews = (id: string) => setNews((list) => list.filter((n) => n.id !== id));

  // News speichern (leere Einträge werden serverseitig verworfen)
  // `active` optional: der Schalter oben speichert sofort mit (Nachrichten bleiben erhalten).
  const saveNews = async (active: boolean = newsActive) => {
    setNewsSaving(true);
    try {
      const saved = await apiFetch<{ active?: boolean; items: NewsItem[] }>('/api/twitch?resource=news', {
        method: 'POST',
        body: JSON.stringify({ active, items: news }),
      });
      setNews(Array.isArray(saved?.items) ? saved.items : []);
      setNewsActive(saved?.active !== false);
      setNewsSuccess(true);
      setTimeout(() => setNewsSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    } finally {
      setNewsSaving(false);
    }
  };

  // Sonder-Event-Archiv laden
  useEffect(() => {
    apiFetch<EventArchive>('/api/twitch?resource=event')
      .then((data) => {
        setEventArchive(data);
        setSelectedEventId(data.activeId ?? data.events?.[0]?.id ?? '');
      })
      .catch(() => {
        /* noch nichts hinterlegt */
      });
  }, []);

  type EMatch = EventConfig['matches'][number];
  const selectedEvent = eventArchive?.events?.find((e) => e.id === selectedEventId) ?? null;

  // Schreibgeschützte Tabelle + Abend-Statistik des AUSGEWÄHLTEN Testspiels –
  // rein aus dessen eigenen Ergebnissen berechnet (wie auf /testspiel), völlig
  // unabhängig davon, welches Event gerade live ist (activeId). So kann ein
  // Super-Admin ein vergangenes Testspiel (z.B. Testspiel 1) einsehen und Daten
  // ziehen, ohne das laufende live-Event anzufassen.
  const selectedStandings = useMemo(
    () => (selectedEvent ? calculateEventStandings(selectedEvent.teams, selectedEvent.matches) : []),
    [selectedEvent]
  );
  const selectedAwards = useMemo(
    () => (selectedEvent ? calculateEventAwards(selectedEvent.matches) : null),
    [selectedEvent]
  );
  const selectedPlayedCount = useMemo(
    () => (selectedEvent ? selectedEvent.matches.filter((m) => m.homeScore !== null && m.awayScore !== null).length : 0),
    [selectedEvent]
  );
  // Wappen zu einem Event-Teamnamen: gleichnamiger Verein (Logo/Farbe/Kürzel),
  // sonst die Event-Magenta-Welt (#E6238E) mit Monogramm. Rein optisch.
  const eventCrestProps = (teamName: string) => {
    const league = teams.find((t) => normTeamName(t.name) === normTeamName(teamName));
    return {
      name: teamName,
      shortName: league?.shortName || teamName,
      color: league?.logoColor || '#E6238E',
      logoUrl: league?.logoUrl,
    };
  };

  const updateArchive = (updater: (a: EventArchive) => EventArchive) =>
    setEventArchive((a) => (a ? updater(a) : a));

  // Änderungen betreffen immer das aktuell ausgewählte Event.
  const patchEvent = (patch: Partial<EventConfig>) =>
    updateArchive((a) => ({ ...a, events: a.events.map((e) => (e.id === selectedEventId ? { ...e, ...patch } : e)) }));
  const updateEventMatch = (id: string, updater: (m: EMatch) => EMatch) =>
    updateArchive((a) => ({
      ...a,
      events: a.events.map((e) =>
        e.id === selectedEventId ? { ...e, matches: e.matches.map((m) => (m.id === id ? updater(m) : m)) } : e
      ),
    }));

  // Bester Spieler / Torwart je Team (max. einer pro Team)
  const setAward = (id: string, key: 'bestPlayers' | 'goalkeepers', team: string, player: string) =>
    updateEventMatch(id, (m) => {
      const others = (m[key] ?? []).filter((a) => a.team !== team);
      return { ...m, [key]: player.trim() ? [...others, { player: player.trim(), team }] : others };
    });
  const getAward = (m: EMatch, key: 'bestPlayers' | 'goalkeepers', team: string) =>
    (m[key] ?? []).find((a) => a.team === team)?.player ?? '';

  // Abwesende Kaderspieler je Team an-/abwählen
  const toggleAbsent = (id: string, team: string, player: string) =>
    updateEventMatch(id, (m) => {
      const list = m.absentees ?? [];
      const exists = list.some((a) => a.team === team && a.player === player);
      return { ...m, absentees: exists ? list.filter((a) => !(a.team === team && a.player === player)) : [...list, { player, team }] };
    });
  const isAbsent = (m: EMatch, team: string, player: string) =>
    (m.absentees ?? []).some((a) => a.team === team && a.player === player);

  // Kader eines Event-Team-Namens holen: zuerst der EIGENE Event-Kader, sonst
  // (als Startvorlage/Fallback) der gleichnamige Liga-Verein.
  const eventRosterOf = (teamName: string): Player[] =>
    selectedEvent?.rosters?.find((r) => normTeamName(r.team) === normTeamName(teamName))?.players ?? [];
  const leagueRosterOf = (teamName: string): Player[] =>
    teams.find((t) => normTeamName(t.name) === normTeamName(teamName))?.spielerliste ?? [];
  const rosterOf = (teamName: string): Player[] => {
    const own = eventRosterOf(teamName);
    return own.length ? own : leagueRosterOf(teamName);
  };

  // Spieler-Auswahl streng aus dem Kader EINES Teams (wie im Original). Ohne
  // hinterlegten Kader Freitext. `exclude` blendet z.B. den Torschützen bei der
  // Vorlage aus. Ein bereits gespeicherter, nicht (mehr) im Kader stehender Name
  // bleibt als Option erhalten, damit nichts verloren geht.
  const evFieldClass =
    'w-full bg-[#060E0F]/60 border border-white/10 rounded-md px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#E6238E]';
  const rosterField = (
    teamName: string,
    value: string,
    onChange: (v: string) => void,
    placeholder: string,
    exclude?: string
  ) => {
    const roster = rosterOf(teamName);
    if (roster.length === 0) {
      return (
        <input
          type="text"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={evFieldClass}
        />
      );
    }
    const names = roster.map((p) => p.name).filter((n) => n && n !== exclude);
    const missing = Boolean(value) && !names.includes(value) && value !== exclude;
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${evFieldClass} cursor-pointer`}>
        <option value="">— {placeholder} —</option>
        {missing && <option value={value}>{value} (nicht im Kader)</option>}
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    );
  };

  const saveEventArchive = async (override?: EventArchive) => {
    const archive = override ?? eventArchive;
    if (!archive) return;
    try {
      const saved = await apiFetch<EventArchive>('/api/twitch?resource=event', {
        method: 'POST',
        body: JSON.stringify(archive),
      });
      setEventArchive(saved);
      setEventSuccess(true);
      setTimeout(() => setEventSuccess(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    }
  };

  // Sichtbarkeit des ausgewählten Events setzen – speichert sofort.
  //  • 'public' = für ALLE live · 'staff' = nur für Super-Admins (Test) · 'hidden' = versteckt.
  const setEventVisibility = (mode: 'public' | 'staff' | 'hidden') => {
    if (!eventArchive || !selectedEventId) return;
    if (mode === 'public') saveEventArchive({ ...eventArchive, activeId: selectedEventId, previewId: null });
    else if (mode === 'staff') saveEventArchive({ ...eventArchive, activeId: null, previewId: selectedEventId });
    else saveEventArchive({ ...eventArchive, activeId: null, previewId: null });
  };

  // Testspiel-Demo befüllen/entfernen (nur Super-Admin) – legt ein separates
  // Demo-Event an (nur für Super-Admins sichtbar), lässt das echte in Ruhe.
  const [demoBusy, setDemoBusy] = useState(false);
  const hasEventDemo = !!eventArchive?.events?.some((e) => e.id.startsWith('event-demo-'));
  const runEventDemo = async (action: 'create' | 'remove') => {
    if (action === 'create' && !window.confirm('Demo für dieses Testspiel erstellen?\n\nEs entsteht ein separates Demo-Event – NUR für Super-Admins sichtbar – mit Zufalls-Kadern, -Ergebnissen und getrackten Werten. Dein echtes Testspiel bleibt unangetastet.')) return;
    if (action === 'remove' && !window.confirm('Testspiel-Demo restlos entfernen?')) return;
    setDemoBusy(true);
    try {
      const updated = await apiFetch<EventArchive>('/api/twitch?resource=event-demo', {
        method: 'POST',
        body: JSON.stringify({ action, sourceEventId: selectedEventId }),
      });
      setEventArchive(updated);
      if (action === 'create') {
        if (updated.previewId) setSelectedEventId(updated.previewId);
        alert('Demo erstellt. Öffne die Website – unter „Testspiel" siehst nur du (Super-Admin) jetzt das voll gefüllte Demo-Event.');
      } else {
        alert('Testspiel-Demo entfernt.');
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler bei der Demo.');
    } finally {
      setDemoBusy(false);
    }
  };

  // Neues Testspiel anlegen (leer) und direkt auswählen.
  const addNewEvent = () => {
    if (!eventArchive) return;
    const n = eventArchive.events.length + 1;
    const fresh: EventConfig = {
      id: `testspiel-${Date.now()}`,
      label: `Testspiel ${n}`,
      title: 'Testspieltag',
      tagline: '',
      dateLabel: '',
      date: '',
      location: '',
      teams: [],
      matches: [],
    };
    setEventArchive({ ...eventArchive, events: [...eventArchive.events, fresh] });
    setSelectedEventId(fresh.id);
  };

  const deleteSelectedEvent = () => {
    if (!eventArchive || !selectedEvent) return;
    if (!window.confirm(`„${selectedEvent.label}" mit allen Daten wirklich löschen?`)) return;
    const events = eventArchive.events.filter((e) => e.id !== selectedEventId);
    const activeId = eventArchive.activeId === selectedEventId ? null : eventArchive.activeId;
    const previewId = eventArchive.previewId === selectedEventId ? null : eventArchive.previewId;
    const next = { activeId, previewId, events };
    setSelectedEventId(events[0]?.id ?? '');
    saveEventArchive(next);
  };

  const clearEventResults = () => {
    if (!selectedEvent) return;
    if (!window.confirm('Alle eingetragenen Ergebnisse dieses Events zurücksetzen?')) return;
    patchEvent({
      matches: selectedEvent.matches.map((m) => ({ ...m, homeScore: null, awayScore: null, scorers: [], bestPlayers: [], goalkeepers: [], status: 'geplant', liveStartedAt: null })),
    });
  };

  // Anstoßzeiten des Testspiels nach fester Taktung neu setzen: 8 Min Spiel +
  // 3 Min Pause. Block 1 startet zur angegebenen Uhrzeit, jeder weitere Block
  // 11 Minuten später. Ergebnisse bleiben unangetastet; gespeichert wird wie
  // gewohnt über „Speichern".
  const retimeEvent = () => {
    if (!selectedEvent) return;
    const blocks = Array.from(new Set(selectedEvent.matches.map((m) => m.block))).sort((a, b) => a - b);
    const first = [...selectedEvent.matches].sort((a, b) => a.block - b.block)[0]?.start ?? '';
    const start = (retimeStart || first).trim();
    if (!isHHMM(start)) {
      alert('Bitte eine gültige Startzeit angeben, z. B. 20:30.');
      return;
    }
    const idx = new Map(blocks.map((b, i) => [b, i]));
    const last = slotTimes(start, blocks.length - 1);
    if (!window.confirm(`Zeiten neu setzen: ${blocks.length} Blöcke à ${GAME_MINUTES} Min + ${BREAK_MINUTES} Min Pause.\nStart ${start} · letztes Spiel ${last.start}–${last.end} Uhr.\n\nDanach unten „Speichern" drücken.`)) return;
    patchEvent({
      matches: selectedEvent.matches.map((m) => ({ ...m, ...slotTimes(start, idx.get(m.block) ?? 0), durationMinutes: GAME_MINUTES })),
    });
  };

  // Kompletten Spielplan als Text (JSON) in das ausgewählte Testspiel laden.
  // Erwartet ein Objekt mit `matches` (und optional title/tagline/dateLabel/
  // date/location/teams). Ersetzt Spiele & Teams des Events, Ergebnisse werden
  // bewusst geleert (neuer Spielplan startet ungespielt). activeId bleibt, d.h.
  // nichts geht ungewollt live – Sichtbarkeit wie gehabt per Schalter.
  const importEventPlan = () => {
    if (!eventArchive || !selectedEvent) return;
    let data: unknown;
    try {
      data = JSON.parse(importText);
    } catch {
      alert('Konnte den Text nicht lesen. Bitte den kompletten Spielplan-Text unverändert einfügen.');
      return;
    }
    const src = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
    const rawMatches = Array.isArray(src.matches) ? src.matches : Array.isArray(data) ? (data as unknown[]) : [];
    if (rawMatches.length === 0) {
      alert('Im eingefügten Text wurden keine Spiele gefunden.');
      return;
    }
    const matches: EMatch[] = rawMatches.map((raw, i) => {
      const m = (raw ?? {}) as Record<string, unknown>;
      return {
        id: String(m.id ?? `m${i + 1}`),
        block: Number(m.block) || 0,
        field: Number(m.field) || 0,
        start: String(m.start ?? ''),
        end: String(m.end ?? ''),
        home: String(m.home ?? '').trim(),
        away: String(m.away ?? '').trim(),
        homeScore: null,
        awayScore: null,
        status: 'geplant',
      };
    });
    const derivedTeams = Array.from(new Set(matches.flatMap((m) => [m.home, m.away]).filter(Boolean)));
    const teams =
      Array.isArray(src.teams) && src.teams.length
        ? src.teams.map((t) => String(t).trim()).filter(Boolean)
        : derivedTeams;
    const patch: Partial<EventConfig> = { matches, teams };
    (['title', 'tagline', 'dateLabel', 'date', 'location'] as const).forEach((k) => {
      if (typeof src[k] === 'string' && (src[k] as string).trim()) patch[k] = (src[k] as string).trim();
    });
    if (!window.confirm(`Spielplan mit ${matches.length} Spielen in „${selectedEvent.label}" laden?\n\nBestehende Spiele & Ergebnisse dieses Testspiels werden ersetzt.`)) return;
    saveEventArchive({
      ...eventArchive,
      events: eventArchive.events.map((e) => (e.id === selectedEventId ? { ...e, ...patch } : e)),
    });
    setImportText('');
    setImportOpen(false);
  };

  // --- Event-Kader (eigene Spielerlisten je Event-Team) ---
  const setEventRoster = (teamName: string, players: Player[]) => {
    const existing = selectedEvent?.rosters ?? [];
    const has = existing.some((r) => normTeamName(r.team) === normTeamName(teamName));
    const next = has
      ? existing.map((r) => (normTeamName(r.team) === normTeamName(teamName) ? { team: teamName, players } : r))
      : [...existing, { team: teamName, players }];
    patchEvent({ rosters: next });
  };
  const prefillRosterFromLeague = (teamName: string) => {
    const league = leagueRosterOf(teamName);
    if (league.length === 0) {
      alert('Kein gleichnamiger Liga-Verein mit hinterlegtem Kader gefunden.');
      return;
    }
    if (eventRosterOf(teamName).length && !window.confirm('Vorhandenen Event-Kader durch den Liga-Kader ersetzen?')) return;
    setEventRoster(teamName, league.map((p) => ({ ...p })));
  };

  // Event-Team umbenennen – ändert den Namen ÜBERALL im Event: Team-Liste,
  // Kader, alle Paarungen sowie Torschützen/Bester/Torwart/Abwesende. So passt
  // z.B. „FOCUS AC" → „FOCUS FC" wieder zum echten Verein (Wappen + Kader).
  const renameEventTeam = (oldName: string, rawNew: string) => {
    if (!selectedEvent) return;
    const newName = rawNew.trim();
    if (!newName || normTeamName(newName) === normTeamName(oldName)) return;
    if (selectedEvent.teams.some((t) => normTeamName(t) === normTeamName(newName))) {
      alert('Ein Team mit diesem Namen ist bereits im Testspiel.');
      return;
    }
    const same = (a: string) => normTeamName(a) === normTeamName(oldName);
    const renameTeamField = <T extends { team: string }>(arr?: T[]): T[] =>
      (arr ?? []).map((x) => (same(x.team) ? { ...x, team: newName } : x));
    patchEvent({
      teams: selectedEvent.teams.map((t) => (same(t) ? newName : t)),
      rosters: (selectedEvent.rosters ?? []).map((r) => (same(r.team) ? { ...r, team: newName } : r)),
      matches: selectedEvent.matches.map((m) => ({
        ...m,
        home: same(m.home) ? newName : m.home,
        away: same(m.away) ? newName : m.away,
        scorers: renameTeamField(m.scorers),
        bestPlayers: renameTeamField(m.bestPlayers),
        goalkeepers: renameTeamField(m.goalkeepers),
        absentees: renameTeamField(m.absentees),
      })),
    });
    setOpenRosterTeam(newName);
  };

  // Neues (leeres) Event-Team hinzufügen.
  const addNewEventTeam = (name: string) => {
    const nm = name.trim();
    if (!nm || !selectedEvent) return;
    if (selectedEvent.teams.some((t) => normTeamName(t) === normTeamName(nm))) {
      alert('Dieses Team ist bereits dabei.');
      return;
    }
    patchEvent({ teams: [...selectedEvent.teams, nm] });
    setOpenRosterTeam(nm);
  };

  // Verein komplett aus der Liga-Website übernehmen (Name + Kader inkl. Fotos).
  // Das Logo/Wappen wird auf der Website automatisch über den Namen aufgelöst.
  const copyLeagueTeamIntoEvent = (league: Team) => {
    if (!selectedEvent) return;
    const exists = selectedEvent.teams.some((t) => normTeamName(t) === normTeamName(league.name));
    const teamsNext = exists ? selectedEvent.teams : [...selectedEvent.teams, league.name];
    const others = (selectedEvent.rosters ?? []).filter((r) => normTeamName(r.team) !== normTeamName(league.name));
    const rostersNext = [...others, { team: league.name, players: (league.spielerliste ?? []).map((p) => ({ ...p })) }];
    patchEvent({ teams: teamsNext, rosters: rostersNext });
    setOpenRosterTeam(league.name);
  };

  // Ein Team komplett aus dem Event entfernen (inkl. Kader).
  const removeEventTeam = (teamName: string) => {
    if (!selectedEvent) return;
    if (!window.confirm(`„${teamName}" aus diesem Testspiel entfernen? Der hinterlegte Event-Kader geht verloren.`)) return;
    patchEvent({
      teams: selectedEvent.teams.filter((t) => normTeamName(t) !== normTeamName(teamName)),
      rosters: (selectedEvent.rosters ?? []).filter((r) => normTeamName(r.team) !== normTeamName(teamName)),
    });
  };

  // Bequemlichkeit: für ALLE Event-Teams ohne eigenen Kader den gleichnamigen
  // Liga-Kader übernehmen (ein Klick statt Team für Team).
  const fillAllRostersFromLeague = () => {
    if (!selectedEvent) return;
    const existing = selectedEvent.rosters ?? [];
    let filled = 0;
    const rosters = [...existing];
    selectedEvent.teams.forEach((name) => {
      const has = existing.find((r) => normTeamName(r.team) === normTeamName(name));
      if (has && has.players.length) return; // eigener Kader bleibt unangetastet
      const league = leagueRosterOf(name);
      if (!league.length) return;
      const idx = rosters.findIndex((r) => normTeamName(r.team) === normTeamName(name));
      const entry = { team: name, players: league.map((p) => ({ ...p })) };
      if (idx >= 0) rosters[idx] = entry;
      else rosters.push(entry);
      filled++;
    });
    if (!filled) {
      alert('Nichts zu übernehmen: Es gibt keine leeren Teams mit gleichnamigem Liga-Verein.');
      return;
    }
    patchEvent({ rosters });
    alert(`${filled} Kader aus der Liga übernommen. Nicht vergessen: unten „Speichern".`);
  };

  // Liga-Vereine, die noch nicht im Event sind (für die Kopier-Auswahl).
  const leagueTeamsNotInEvent = teams.filter(
    (t) => !(selectedEvent?.teams ?? []).some((n) => normTeamName(n) === normTeamName(t.name))
  );

  // --- Verwalten-Popup (wie bei den echten Spielen) ---
  const managedMatch = selectedEvent?.matches.find((m) => m.id === openEventMatch) ?? null;

  // Änderung am Spiel updaten UND sofort speichern (persistiert direkt, kein Datenverlust).
  const updateAndSaveMatch = (id: string, updater: (m: EMatch) => EMatch) => {
    if (!eventArchive) return;
    const next: EventArchive = {
      ...eventArchive,
      events: eventArchive.events.map((e) =>
        e.id === selectedEventId ? { ...e, matches: e.matches.map((m) => (m.id === id ? updater(m) : m)) } : e
      ),
    };
    setEventArchive(next);
    saveEventArchive(next);
  };

  // Ergebnis setzen: passt die Anzahl der Torschützen-Felder automatisch an.
  const setEventScore = (id: string, side: 'home' | 'away', val: string) =>
    updateEventMatch(id, (m) => {
      const n = val === '' ? null : Math.max(0, Math.floor(Number(val)) || 0);
      const team = side === 'home' ? m.home : m.away;
      let scorers = m.scorers ?? [];
      if (n !== null) {
        const mine = scorers.filter((s) => s.team === team).slice(0, n);
        const others = scorers.filter((s) => s.team !== team);
        scorers = [...others, ...mine];
      }
      return side === 'home' ? { ...m, homeScore: n, scorers } : { ...m, awayScore: n, scorers };
    });

  const teamScorers = (m: EMatch, team: string) => (m.scorers ?? []).filter((s) => s.team === team);
  const scorerAt = (m: EMatch, team: string, index: number) => teamScorers(m, team)[index] ?? { player: '', team, assist: '' };
  const setScorerAt = (id: string, team: string, index: number, patch: Partial<{ player: string; assist: string }>) =>
    updateEventMatch(id, (m) => {
      const mine = (m.scorers ?? []).filter((s) => s.team === team);
      const others = (m.scorers ?? []).filter((s) => s.team !== team);
      const copy = [...mine];
      while (copy.length <= index) copy.push({ player: '', team, assist: '' });
      copy[index] = { ...copy[index], ...patch, team };
      return { ...m, scorers: [...others, ...copy] };
    });

  // Status setzen und sofort speichern (Live/Beendet bleibt auch nach Neuladen erhalten).
  const setMatchStatusSaved = (id: string, status: 'geplant' | 'live' | 'beendet') =>
    updateAndSaveMatch(id, (m) => ({
      ...m,
      status,
      liveStartedAt: status === 'live' ? m.liveStartedAt ?? new Date().toISOString() : status === 'geplant' ? null : m.liveStartedAt ?? null,
    }));

  // Spiel komplett zurücksetzen (Ergebnis, Torschützen, Status) – speichert sofort.
  const resetEventMatch = (id: string) => {
    if (!window.confirm('Dieses Spiel zurücksetzen? Ergebnis, Torschützen, Vorlagen, Torwart, Abwesende und Status werden gelöscht.')) return;
    updateAndSaveMatch(id, (m) => ({
      ...m,
      homeScore: null,
      awayScore: null,
      status: 'geplant',
      liveStartedAt: null,
      scorers: [],
      bestPlayers: [],
      goalkeepers: [],
      absentees: [],
    }));
  };

  // Popup schließen und dabei alles sichern.
  const closeManage = async () => {
    await saveEventArchive();
    setOpenEventMatch(null);
  };

  const handleSubmitTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeamName.trim() || !newTeamShort.trim()) {
      alert('Bitte alle Felder ausfüllen.');
      return;
    }
    // Kürzel-Prüfung gilt pro Saison: derselbe Verein darf in einer anderen Saison
    // als eigene Kopie existieren. In DIESER (bearbeiteten) Saison muss es eindeutig sein.
    if (workingTeams.some((t) => t.shortName.toUpperCase() === newTeamShort.trim().toUpperCase())) {
      alert('In dieser Saison gibt es bereits einen Club mit diesem Kürzel!');
      return;
    }

    const ok = await onAddTeam({
      name: newTeamName.trim(),
      shortName: newTeamShort.trim().toUpperCase(),
      logoColor: newTeamColor,
      logoIcon: DEFAULT_CREST,
      logoUrl: '',
      spielerliste: [],
      // Neuer Verein gehört zur gerade bearbeiteten Saison (Umschalter oben).
      seasonIds: [effectiveWorkingId],
    });

    if (ok) {
      setNewTeamName('');
      setNewTeamShort('');
      setFormSuccess(true);
      setTimeout(() => setFormSuccess(false), 3000);
    }
  };

  const handleSelectTeamToEdit = (teamId: string) => {
    setSelectedEditTeamId(teamId);
    const team = teams.find((t) => t.id === teamId);
    setEditTeamName(team?.name ?? '');
    setEditTeamShort(team?.shortName ?? '');
    setEditTeamColor(team?.logoColor ?? '#3B82F6');
    setEditTeamLogoUrl(team?.logoUrl ?? '');
    setEditTeamSeasonIds(Array.isArray(team?.seasonIds) ? [...team!.seasonIds!] : []);
    setEditTeamRoster(team?.spielerliste ? [...team.spielerliste] : []);
    setEditTeamSponsors(teamSponsorsMap[teamId] ? teamSponsorsMap[teamId].map((s) => ({ ...s })) : []);
    setEditTeamManagers((managersMap[teamId] ?? []).join(', '));
  };

  // Manager-E-Mails einmal laden (privat – nur fürs Backend).
  useEffect(() => {
    if (!canManageClubs) return;
    fetchManagers()
      .then((m) => setManagersMap(m && typeof m === 'object' ? m : {}))
      .catch(() => {
        /* noch keine hinterlegt */
      });
  }, [canManageClubs]);

  // Team-Sponsoren einmal laden (wer „Klubs & Kader" darf). Erst NACH dem Laden
  // wird beim Speichern die ganze Map zurückgeschrieben – sonst könnte ein
  // fehlgeschlagener Abruf die Sponsoren der anderen Teams löschen.
  const teamSponsorsLoaded = React.useRef(false);
  useEffect(() => {
    if (!canManageClubs) return;
    apiFetch<TeamSponsorsMap>('/api/twitch?resource=team-sponsors')
      .then((data) => {
        setTeamSponsorsMap(data && typeof data === 'object' ? data : {});
        teamSponsorsLoaded.current = true;
      })
      .catch(() => {
        /* noch nicht konfiguriert */
      });
  }, [canManageClubs]);

  const addTeamSponsor = () => {
    setEditTeamSponsors((prev) => [...prev, { id: `s-${Date.now()}`, name: '', logoUrl: '', linkUrl: '', bg: '#ffffff' }]);
  };
  const updateTeamSponsor = (id: string, patch: Partial<TeamSponsor>) => {
    setEditTeamSponsors((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };
  const removeTeamSponsor = (id: string) => {
    setEditTeamSponsors((prev) => prev.filter((s) => s.id !== id));
  };

  const handleSaveTeamEdit = async () => {
    if (!selectedEditTeamId || !editTeamName.trim() || !editTeamShort.trim()) {
      alert('Bitte Name und Kürzel ausfüllen.');
      return;
    }

    const roster = editTeamRoster
      .map((p) => ({ ...p, name: p.name.trim() }))
      .filter((p) => p.name.length > 0);

    const ok = await onEditTeam(selectedEditTeamId, {
      name: editTeamName.trim(),
      shortName: editTeamShort.trim().toUpperCase(),
      logoColor: editTeamColor,
      // Bestehendes Wappen-Emoji unverändert beibehalten (nicht mehr im Formular wählbar).
      logoIcon: teams.find((t) => t.id === selectedEditTeamId)?.logoIcon ?? DEFAULT_CREST,
      logoUrl: editTeamLogoUrl.trim(),
      spielerliste: roster,
      seasonIds: editTeamSeasonIds,
    });

    if (ok) {
      setEditTeamRoster(roster);
      // Sponsoren des Teams in der globalen Map speichern (nur Einträge mit Logo).
      const cleanedSponsors = editTeamSponsors
        .map((s) => ({ ...s, name: s.name.trim(), linkUrl: s.linkUrl.trim() }))
        .filter((s) => s.logoUrl);
      const nextMap: TeamSponsorsMap = { ...teamSponsorsMap };
      if (cleanedSponsors.length) nextMap[selectedEditTeamId] = cleanedSponsors;
      else delete nextMap[selectedEditTeamId];
      if (teamSponsorsLoaded.current) try {
        const saved = await apiFetch<TeamSponsorsMap>('/api/twitch?resource=team-sponsors', {
          method: 'POST',
          body: JSON.stringify(nextMap),
        });
        setTeamSponsorsMap(saved && typeof saved === 'object' ? saved : nextMap);
        setEditTeamSponsors(saved?.[selectedEditTeamId] ? saved[selectedEditTeamId].map((s) => ({ ...s })) : cleanedSponsors);
      } catch (err) {
        alert(err instanceof Error ? err.message : 'Sponsoren konnten nicht gespeichert werden.');
      }
      // Manager-E-Mails dieses Teams speichern (nur wenn geändert).
      const emails = editTeamManagers.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
      const before = managersMap[selectedEditTeamId] ?? [];
      if (emails.join(',').toLowerCase() !== before.join(',')) {
        try {
          const r = await saveManagers(selectedEditTeamId, emails);
          setManagersMap((m) => {
            const next = { ...m };
            if (r.emails.length) next[selectedEditTeamId] = r.emails;
            else delete next[selectedEditTeamId];
            return next;
          });
          setEditTeamManagers(r.emails.join(', '));
        } catch (err) {
          alert(err instanceof Error ? err.message : 'Manager-E-Mails konnten nicht gespeichert werden.');
        }
      }
      setEditSuccess(true);
      setTimeout(() => setEditSuccess(false), 3000);
    }
  };

  const handleDeleteTeam = async () => {
    const team = teams.find((t) => t.id === selectedEditTeamId);
    if (!team) return;
    if (
      confirm(
        `"${team.name}" wirklich löschen?\n\nAlle Spiele dieses Vereins (inkl. Ergebnisse) werden mitgelöscht und die Tabelle neu berechnet. Das kann nicht rückgängig gemacht werden.`
      )
    ) {
      const ok = await onDeleteTeam(team.id);
      if (ok) handleSelectTeamToEdit('');
    }
  };

  const openSeasonModal = () => {
    // Name der neuen Saison wird automatisch vergeben (SEASON ONE/TWO …).
    setNewSeasonLabel(nextSeasonLabel);
    setSeasonModalOpen(true);
  };

  const handleStartSeason = async () => {
    if (!newSeasonLabel.trim()) {
      alert('Kein Saison-Name vorhanden.');
      return;
    }
    setIsStartingSeason(true);
    const ok = await onStartSeason(newSeasonLabel.trim());
    setIsStartingSeason(false);
    if (ok) setSeasonModalOpen(false);
  };

  const inputClass =
    'w-full bg-[#060E0F] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-brand-accent-light';

  return (
    <>
      {/* Bestätigungsdialog: Neue Saison starten */}
      <AnimatePresence>
        {seasonModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          >
            <motion.div
              initial={{ scale: 0.95, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 15 }}
              className="relative w-full max-w-md bg-[#130B24] border-2 border-brand-accent-light/30 rounded-2xl p-6 sm:p-8 shadow-2xl overflow-hidden"
            >
              <div className="absolute top-0 left-0 right-0 h-1 bg-brand-accent-light" />

              <div className="flex items-center gap-3 text-brand-accent-light mb-4">
                <CalendarPlus className="w-7 h-7 shrink-0" />
                <h3 className="font-display font-black text-lg sm:text-xl uppercase tracking-tight">
                  Neue Saison starten
                </h3>
              </div>

              <p className="text-xs text-gray-300 font-sans leading-relaxed mb-4">
                Die aktuelle Saison <strong className="text-white">{currentSeasonLabel}</strong> wird archiviert: Alle
                Ergebnisse und Statistiken bleiben erhalten und sind über den Saison-Umschalter weiter einsehbar. Die
                Vereine und Kader werden übernommen — der Spielplan der neuen Saison startet leer.
              </p>

              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                Name der neuen Saison
              </label>
              <div className="mb-6 px-4 py-3 rounded-xl bg-white/5 border border-white/10 font-display font-black text-lg uppercase tracking-wide text-white">
                {newSeasonLabel || nextSeasonLabel}
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setSeasonModalOpen(false)}
                  className="flex-1 py-3 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-xs font-bold uppercase text-gray-300 transition-all cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  disabled={isStartingSeason || !newSeasonLabel.trim()}
                  onClick={handleStartSeason}
                  className="flex-1 py-3 bg-brand-accent-light hover:bg-brand-accent disabled:opacity-30 text-white font-bold uppercase rounded-xl text-xs tracking-wider transition-all cursor-pointer flex items-center justify-center space-x-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>{isStartingSeason ? 'Starte...' : 'Saison starten'}</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Kader-Meldung der Manager (/kader): Freigabe je Spieltag + Übersicht */}
      {canManageClubs && (
      <AccordionSection
        id="kader-meldung"
        show={canManageClubs}
        category="liga" order={2}
        title="Kader-Meldung der Manager"
        subtitle="hero-league.de/kader freigeben / schließen · wer hat schon gemeldet?"
        icon={<Users className="w-5 h-5" />}
        accent="#22DFC9"
      >
        <div>
          <p className="text-xs text-gray-400 font-sans mb-4">
            Die Captains melden auf <b className="text-brand-accent-light">hero-league.de/kader</b> ihren Kader (dabei / fehlt / Torwart) –
            das landet direkt in der Schiedsrichter-App. Die Meldung ist nur offen, wenn du sie hier für einen Spieltag freigibst.
            Sie <b className="text-white">schließt automatisch beim ersten Anpfiff</b> dieses Spieltags; für den nächsten Spieltag hier wieder freigeben.
            Manager-E-Mails trägst du unter „Klubs registrieren &amp; bearbeiten" beim jeweiligen Team ein.
          </p>
          {!mgrCfg ? (
            <button type="button" onClick={loadMgrCfg} className="text-xs font-bold text-brand-accent-light cursor-pointer">Laden …</button>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <span
                  className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-sans font-black uppercase tracking-wider"
                  style={mgrCfg.open ? { background: 'rgba(67,229,160,.15)', color: '#6EE7B7' } : { background: 'rgba(255,255,255,.06)', color: '#9CA3AF' }}
                >
                  <span className={`w-2 h-2 rounded-full ${mgrCfg.open ? 'bg-emerald-400 animate-pulse' : 'bg-gray-500'}`} />
                  {mgrCfg.open ? `Offen · ${mgrCfg.matchday}. Spieltag` : mgrCfg.switchOn && mgrCfg.started ? `Geschlossen – ${mgrCfg.matchday}. Spieltag läuft` : 'Geschlossen'}
                </span>
                <label className="inline-flex items-center gap-2 text-xs font-mono text-gray-400 uppercase tracking-wider">
                  Spieltag
                  <input
                    type="number"
                    min={1}
                    value={mgrDay || ''}
                    onChange={(e) => setMgrDay(Number(e.target.value))}
                    className={`${inputClass} !w-20 !py-2`}
                  />
                </label>
                {mgrCfg.suggested && mgrCfg.suggested !== mgrDay && (
                  <button type="button" onClick={() => setMgrDay(mgrCfg.suggested!)} className="text-[11px] font-bold text-brand-accent-light cursor-pointer">
                    nächster: {mgrCfg.suggested}.
                  </button>
                )}
                <div className="ml-auto flex gap-2">
                  {mgrCfg.switchOn ? (
                    <button type="button" disabled={mgrBusy} onClick={() => setMgrOpen(false)} className="px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider border border-red-500/40 text-red-300 hover:bg-red-500/10 cursor-pointer disabled:opacity-50">
                      Schließen
                    </button>
                  ) : null}
                  <button type="button" disabled={mgrBusy || !mgrDay} onClick={() => setMgrOpen(true)} className="px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider bg-brand-accent-light/15 border border-brand-accent-light/40 text-brand-accent-light hover:bg-brand-accent-light/25 cursor-pointer disabled:opacity-50">
                    {mgrCfg.switchOn && mgrCfg.matchday === mgrDay && !mgrCfg.started ? 'Ist freigegeben' : `Für ${mgrDay || '…'}. Spieltag freigeben`}
                  </button>
                </div>
              </div>

              {mgrCfg.matchday !== null && (
                <div className="mt-4">
                  <div className="text-[11px] font-mono text-gray-400 uppercase tracking-wider mb-2">
                    Gemeldet · {mgrCfg.matchday}. Spieltag ({mgrCfg.teams.filter((t) => t.reportedAt).length} / {mgrCfg.teams.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {mgrCfg.teams.map((t) => (
                      <div key={t.id} className="flex items-center gap-2 rounded-lg bg-white/[0.03] border border-white/5 px-3 py-2 min-w-0">
                        <span className={`shrink-0 w-2 h-2 rounded-full ${t.reportedAt ? 'bg-emerald-400' : 'bg-gray-600'}`} />
                        <span className="min-w-0 flex-1 truncate text-sm text-white font-sans">{t.name}</span>
                        <span className="shrink-0 text-[11px] font-sans text-gray-400">
                          {t.reportedAt
                            ? `✓ ${new Date(t.reportedAt).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
                            : t.managers
                              ? 'offen'
                              : 'kein Manager'}
                        </span>
                      </div>
                    ))}
                  </div>
                  <button type="button" onClick={loadMgrCfg} className="mt-2 text-[11px] font-bold text-gray-400 hover:text-white cursor-pointer">↻ Aktualisieren</button>
                </div>
              )}
            </>
          )}
        </div>
      </AccordionSection>
      )}

      {/* Klubs registrieren & bearbeiten (Super-Admin + Spiel-Admin) */}
      {canManageClubs && (
      <AccordionSection
        id="clubs"
        show={canManageClubs}
        category="liga" order={1}
        title="Klubs & Kader"
        subtitle="Neue Vereine anlegen · Kader, Logos, Farben & Wappen pflegen"
        icon={<Shield className="w-5 h-5" />}
      >
      {/* Season-Umschalter: hier wählst du, WELCHE Saison du gerade bearbeitest.
          Alles darunter (Clubs anlegen/bearbeiten, Kader) bezieht sich auf sie.
          Nur Super-Admins verwalten Saisons; sonst arbeitet man in der aktuellen. */}
      {isSuperadmin && manageableSeasons.length > 0 && (
        <div className="mb-6 hl-surf-soft border border-white/10 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <h4 className="text-xs font-mono uppercase tracking-wider text-hl-dim">Welche Saison bearbeiten?</h4>
            <button
              type="button"
              disabled={seasonBusy}
              onClick={() => {
                const label = window.prompt('Name der neuen Saison (z.B. „SEASON TWO"):', '');
                if (label && label.trim()) runSeason(() => onCreateDraftSeason(label.trim()));
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-white/15 bg-white/5 hover:bg-white/10 text-hl-soft cursor-pointer disabled:opacity-50"
            >
              <CalendarPlus className="w-3.5 h-3.5" /> Neue Season
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {manageableSeasons.map((s) => {
              const active = s.id === effectiveWorkingId;
              if (renamingSeasonId === s.id) {
                return (
                  <div key={s.id} className="flex items-center gap-1.5">
                    <input
                      autoFocus
                      value={renameSeasonText}
                      onChange={(e) => setRenameSeasonText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && renameSeasonText.trim()) {
                          runSeason(() => onRenameSeason(s.id, renameSeasonText.trim()));
                          setRenamingSeasonId(null);
                        }
                        if (e.key === 'Escape') setRenamingSeasonId(null);
                      }}
                      className={`${inputClass} py-1.5 w-40`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (renameSeasonText.trim()) runSeason(() => onRenameSeason(s.id, renameSeasonText.trim()));
                        setRenamingSeasonId(null);
                      }}
                      className="p-1.5 rounded-lg bg-brand-accent-light/15 border border-brand-accent-light/40 text-brand-accent-light cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setRenamingSeasonId(null)} className="p-1.5 rounded-lg border border-white/10 bg-white/5 text-hl-mute hover:text-white cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              }
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setWorkingSeasonId(s.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                    active
                      ? 'bg-brand-accent-light/15 border-brand-accent-light/50 text-white'
                      : 'bg-[#060E0F] border-white/10 hover:bg-white/5 text-gray-300'
                  }`}
                >
                  {s.isCurrent && <Radio className="w-3 h-3 text-hl-green" />}
                  {s.label}
                  <span className="text-[10px] font-normal text-hl-dim">
                    {s.draft ? '· Entwurf' : s.isCurrent ? '· live' : '· Archiv'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Aktionen für die gerade gewählte Saison */}
          {workingSeason && renamingSeasonId == null && (
            <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-white/[.06]">
              <button
                type="button"
                onClick={() => { setRenamingSeasonId(workingSeason.id); setRenameSeasonText(workingSeason.label); }}
                className="px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-white/10 bg-white/5 hover:bg-white/10 text-hl-soft cursor-pointer"
              >
                Umbenennen
              </button>
              {copySourceSeason && (
                <button
                  type="button"
                  disabled={seasonBusy}
                  onClick={() => {
                    if (window.confirm(`Alle Teams aus „${copySourceSeason.label}" als eigene Kopien (mit Kader) in „${workingSeason.label}" übernehmen? Bereits vorhandene werden übersprungen. Änderungen an den Kopien berühren „${copySourceSeason.label}" nicht.`))
                      runSeason(() => onCopySeasonTeams(copySourceSeason.id, workingSeason.id));
                  }}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-white/10 bg-white/5 hover:bg-white/10 text-hl-soft cursor-pointer disabled:opacity-50"
                >
                  Teams aus „{copySourceSeason.label}" übernehmen
                </button>
              )}
              {workingSeason.draft && (
                <button
                  type="button"
                  disabled={seasonBusy}
                  onClick={() => {
                    if (window.confirm(`„${workingSeason.label}" jetzt LIVE schalten? Sie wird zur aktuellen Saison auf der Website; die bisherige wird zu Archiv. Alle Saisons bleiben über den Umschalter erreichbar.`))
                      runSeason(() => onPublishSeason(workingSeason.id));
                  }}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-hl-green/40 bg-hl-green/15 text-hl-green hover:bg-hl-green/25 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Radio className="w-3.5 h-3.5" /> Live schalten
                </button>
              )}
              {!workingSeason.draft && !workingSeason.isCurrent && (
                <button
                  type="button"
                  disabled={seasonBusy}
                  onClick={() => {
                    if (window.confirm(`„${workingSeason.label}" als aktuelle (live) Saison setzen?`))
                      runSeason(() => onSetCurrentSeason(workingSeason.id));
                  }}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-white/10 bg-white/5 hover:bg-white/10 text-hl-soft cursor-pointer disabled:opacity-50"
                >
                  Als aktuell setzen
                </button>
              )}
              {workingSeason.draft && (
                <button
                  type="button"
                  disabled={seasonBusy}
                  onClick={() => {
                    if (window.confirm(`Entwurf „${workingSeason.label}" löschen? Nur die Zuordnung/der Entwurf geht verloren.`))
                      runSeason(() => onDeleteDraftSeason(workingSeason.id));
                  }}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Entwurf löschen
                </button>
              )}
            </div>
          )}
          {workingSeason && (
            <p className="text-[11px] text-gray-500 mt-3 font-sans">
              Du bearbeitest gerade <strong className="text-gray-300">{workingSeason.label}</strong>
              {workingSeason.draft ? ' (Entwurf – öffentlich unsichtbar, bis „Live schalten")' : workingSeason.isCurrent ? ' (aktuell/live auf der Website)' : ' (Archiv)'}
              . Alle Clubs & Kader unten gehören zu dieser Saison.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-5">
        <div>
          <h3 className="font-display font-bold text-lg uppercase tracking-tight text-white mb-5 flex items-center gap-2">
            <Plus className="w-5 h-5 text-brand-accent-light" />
            Neuen Club registrieren
          </h3>

          <form onSubmit={handleSubmitTeam} className="space-y-4">
            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">CLUB-NAME</label>
              <input
                type="text"
                required
                placeholder="z.B. Phönix Leverkusen"
                value={newTeamName}
                onChange={(e) => setNewTeamName(e.target.value)}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                ABKÜRZUNG (MAX 3 BUCHSTABEN)
              </label>
              <input
                type="text"
                required
                maxLength={3}
                placeholder="z.B. PHO"
                value={newTeamShort}
                onChange={(e) => setNewTeamShort(e.target.value)}
                className={`${inputClass} uppercase font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-2 uppercase tracking-wider">CLUB-AKZENTFARBE</label>
              <div className="flex flex-wrap gap-2">
                {colors.map((color) => (
                  <button
                    key={color.hex}
                    type="button"
                    onClick={() => setNewTeamColor(color.hex)}
                    className={`w-8 h-8 rounded-full border transition-all duration-150 cursor-pointer ${
                      newTeamColor === color.hex ? 'border-white scale-110 shadow-lg' : 'border-transparent opacity-60 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: color.hex }}
                    title={color.name}
                  />
                ))}
              </div>
            </div>

            {/* Info: Der neue Verein landet in der oben gewählten Saison. */}
            {manageableSeasons.length > 1 && workingSeason && (
              <p className="text-[11px] text-gray-500 font-sans -mt-1">
                Wird angelegt in: <strong className="text-gray-300">{workingSeason.label}</strong>
                {workingSeason.draft ? ' (Entwurf)' : workingSeason.isCurrent ? ' (aktuell/live)' : ''}. Oben umschaltbar.
              </p>
            )}

            <button
              type="submit"
              className="w-full px-6 py-3.5 bg-brand-accent-light hover:bg-brand-accent rounded-full text-xs font-bold uppercase tracking-wider transition-all duration-300 shadow-lg shadow-brand-accent-light/25 cursor-pointer text-white flex items-center justify-center space-x-2 mt-6"
            >
              <Check className="w-4 h-4" />
              <span>Verein eintragen</span>
            </button>

            {formSuccess && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-center text-xs text-emerald-400 uppercase tracking-wider"
              >
                ✓ Club erfolgreich hinzugefügt!
              </motion.div>
            )}
          </form>
        </div>
      </div>

      {/* Club & Kader bearbeiten */}
      <div className="lg:col-span-7">
        <div>
          <h3 className="font-display font-bold text-lg uppercase tracking-tight text-white mb-4 flex items-center gap-2">
            <Shield className="w-5 h-5 text-brand-accent-light" />
            Club & Kader bearbeiten
          </h3>
          <p className="text-xs text-gray-400 font-sans mb-4">
            Wähle einen Club, um Name, Kürzel, Farbe, Wappen, Logo und den Kader (inkl. Spielerfotos) anzupassen.
          </p>
          {/* Freisteller für ALLE Vereine – ohne vorher einen Club wählen zu müssen. */}
          <div className="mb-6 rounded-xl border border-white/10 bg-white/[.03] px-3.5 py-3">
            <div className="text-[11px] font-mono text-gray-400 uppercase tracking-wider mb-2">Spielerfotos freistellen (Hintergrund entfernen)</div>
            <CutoutBatch
              teams={teams}
              onEditTeam={onEditTeam}
              onTeamSaved={(teamId, roster) => {
                if (teamId === selectedEditTeamId) setEditTeamRoster(roster);
              }}
            />
          </div>

          <div className="space-y-5">
            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">CLUB WÄHLEN</label>
              <select
                value={selectedEditTeamId}
                onChange={(e) => handleSelectTeamToEdit(e.target.value)}
                className={`${inputClass} cursor-pointer`}
              >
                <option value="">-- Club auswählen --</option>
                {workingTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.shortName})
                  </option>
                ))}
              </select>
            </div>

            {selectedEditTeamId && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">CLUB-NAME</label>
                  <input type="text" value={editTeamName} onChange={(e) => setEditTeamName(e.target.value)} className={inputClass} />
                </div>

                <div>
                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">KÜRZEL</label>
                  <input
                    type="text"
                    maxLength={3}
                    value={editTeamShort}
                    onChange={(e) => setEditTeamShort(e.target.value)}
                    className={`${inputClass} uppercase font-mono`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">VEREINSFARBE</label>
                  <div className="flex items-center space-x-3">
                    <input
                      type="color"
                      value={editTeamColor}
                      onChange={(e) => setEditTeamColor(e.target.value)}
                      className="w-10 h-10 bg-transparent border-0 cursor-pointer rounded-lg overflow-hidden shrink-0"
                    />
                    <div className="flex flex-wrap gap-1">
                      {colors.map((color) => (
                        <button
                          key={color.hex}
                          type="button"
                          onClick={() => setEditTeamColor(color.hex)}
                          className={`w-6 h-6 rounded-full border transition-all duration-150 cursor-pointer ${
                            editTeamColor === color.hex ? 'border-white scale-110 shadow' : 'border-transparent opacity-60 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: color.hex }}
                          title={color.name}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="md:col-span-2">
                  <ImageUploader label="Vereinslogo (Upload)" value={editTeamLogoUrl} onChange={setEditTeamLogoUrl} />
                </div>

                {/* Saison-Zugehörigkeit: hier lässt sich ein Verein gezielt einer Saison
                    zuordnen bzw. aus einer Saison entfernen (behebt z.B. ein Season-2-Team,
                    das faelschlich in Season 1 auftaucht). Nur relevant ab 2 Saisons. */}
                {manageableSeasons.length > 1 && (
                  <div className="md:col-span-2">
                    <label className="block text-xs font-mono text-gray-400 mb-1 uppercase tracking-wider">SAISON / LIGA</label>
                    <p className="text-[11px] text-gray-500 mb-2 font-sans">
                      Welche Saisons zeigen diesen Verein? Für ein reines Season-2-Team nur Season 2 auswählen.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {manageableSeasons.map((s) => {
                        const on = editTeamSeasonIds.includes(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() =>
                              setEditTeamSeasonIds((prev) => (on ? prev.filter((x) => x !== s.id) : [...prev, s.id]))
                            }
                            className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all duration-150 cursor-pointer ${
                              on
                                ? 'bg-brand-accent/20 border-brand-accent-light text-white'
                                : 'bg-[#060E0F] border-white/10 hover:bg-white/5 text-gray-300'
                            }`}
                          >
                            {s.label}
                            {s.draft ? ' · Entwurf' : s.isCurrent ? ' · aktuell' : ''}
                          </button>
                        );
                      })}
                    </div>
                    {editTeamSeasonIds.length === 0 && (
                      <p className="text-[11px] text-amber-400 mt-2 font-sans">
                        Ohne Auswahl erscheint der Verein in <strong>allen</strong> Saisons.
                      </p>
                    )}
                  </div>
                )}

                <div className="md:col-span-2">
                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                    SPIELER-KADER (MIT OPTIONALEM FOTO)
                  </label>
                  <RosterEditor
                    roster={editTeamRoster}
                    teamColor={editTeamColor}
                    onChange={setEditTeamRoster}
                    cutouts
                    team={{ name: editTeamName, logoUrl: editTeamLogoUrl, logoColor: editTeamColor }}
                  />
                  <p className="text-[10px] text-gray-400 font-sans mt-1.5">
                    Diese Spieler stehen im Spielplan zur Torschützen- und Vorlagen-Zuweisung bereit. Jeder Spieler hat ein
                    Kartenbild (FIFA-Karte, Kader) und ein Porträt (Hero One, Statistik) – ohne eigenes Porträt gilt das
                    Kartenbild für alles. Kamera = neues Foto, Klick aufs Spielerbild = vorhandene Bilder bearbeiten (jeweils
                    mit Vorschau). Schere ✂ = Freistellung erneuern bzw. entfernen. Danach „Änderungen speichern".
                  </p>

                </div>

                {/* Team-Manager (Captains) – melden auf /kader den Abend-Kader selbst */}
                <div className="md:col-span-2">
                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                    MANAGER-E-MAIL(S) – KADER SELBST MELDEN
                  </label>
                  <input
                    value={editTeamManagers}
                    onChange={(e) => setEditTeamManagers(e.target.value)}
                    placeholder="captain@mail.de, co-captain@mail.de"
                    className={inputClass}
                    autoCapitalize="none"
                    inputMode="email"
                  />
                  <p className="text-[10px] text-gray-400 font-sans mt-1.5">
                    Wer hier steht, kann auf <span className="text-brand-accent-light font-bold">hero-league.de/kader</span> mit einem
                    E-Mail-Code den Abend-Kader dieses Teams melden (dabei / fehlt / Torwart) – landet direkt in der
                    Schiedsrichter-App und im Tracking-Center. Mehrere mit Komma trennen. Bleibt privat (nicht öffentlich sichtbar).
                  </p>
                </div>

                {/* Team-/Trikot-Sponsoren dieses Vereins */}
                <div className="md:col-span-2">
                  <div className="pt-5 border-t border-white/10">
                    <div className="flex items-center gap-2 mb-1.5">
                      <Handshake className="w-4 h-4 text-brand-accent-light" />
                      <h4 className="text-sm font-bold text-white font-sans">Sponsoren / Partner dieses Teams</h4>
                    </div>
                    <p className="text-[11px] text-gray-400 font-sans mb-4">
                      Erscheinen auf der Teamseite unter „Partner von {editTeamName || 'diesem Team'}". Logo bitte{' '}
                      <strong className="text-gray-300">farbig &amp; ohne Hintergrund</strong> (PNG/WebP). Mehrere möglich.
                      Werden mit „Änderungen speichern" gesichert.
                    </p>

                    <div className="space-y-3">
                      {editTeamSponsors.length === 0 && (
                        <p className="text-[11px] text-gray-500 font-mono italic">Noch keine Sponsoren für dieses Team.</p>
                      )}
                      {editTeamSponsors.map((s) => (
                        <div key={s.id} className="rounded-xl border border-white/10 bg-[#060E0F]/40 p-3">
                          <div className="flex items-start gap-3">
                            <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-2 gap-3">
                              <ImageUploader
                                label="Logo (farbig, transparent)"
                                value={s.logoUrl}
                                onChange={(url) => updateTeamSponsor(s.id, { logoUrl: url })}
                              />
                              <div className="space-y-2.5">
                                <div>
                                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">Name</label>
                                  <input
                                    type="text"
                                    value={s.name}
                                    onChange={(e) => updateTeamSponsor(s.id, { name: e.target.value })}
                                    placeholder="z.B. Volksbank"
                                    className={inputClass}
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">Link (optional)</label>
                                  <input
                                    type="text"
                                    value={s.linkUrl}
                                    onChange={(e) => updateTeamSponsor(s.id, { linkUrl: e.target.value })}
                                    placeholder="z.B. volksbank.de"
                                    className={inputClass}
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                                    Hintergrund der Kachel
                                  </label>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <input
                                      type="color"
                                      value={s.bg || '#ffffff'}
                                      onChange={(e) => updateTeamSponsor(s.id, { bg: e.target.value })}
                                      className="w-9 h-9 bg-transparent border-0 cursor-pointer rounded-lg overflow-hidden shrink-0"
                                      title="Eigene Farbe"
                                    />
                                    {['#ffffff', '#f3f4f6', '#111111', '#0A1415'].map((c) => (
                                      <button
                                        key={c}
                                        type="button"
                                        onClick={() => updateTeamSponsor(s.id, { bg: c })}
                                        className={`w-7 h-7 rounded-md cursor-pointer transition-all ${
                                          (s.bg || '#ffffff').toLowerCase() === c.toLowerCase()
                                            ? 'ring-2 ring-brand-accent-light scale-110'
                                            : 'ring-1 ring-white/20'
                                        }`}
                                        style={{ background: c }}
                                        title={c}
                                      />
                                    ))}
                                    <span className="text-[10px] text-gray-500 font-sans">helles Logo → dunklen Hintergrund wählen</span>
                                  </div>
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeTeamSponsor(s.id)}
                              title="Sponsor entfernen"
                              aria-label="Sponsor entfernen"
                              className="shrink-0 p-2 rounded-md text-gray-400 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={addTeamSponsor}
                      className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider text-brand-accent-light border border-brand-accent-light/30 bg-brand-accent/10 hover:bg-brand-accent/20 transition-all cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Sponsor hinzufügen
                    </button>
                  </div>
                </div>

                <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 mt-2">
                  {isSuperadmin ? (
                  <button
                    type="button"
                    onClick={handleDeleteTeam}
                    className="px-4 py-2.5 bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 rounded-full text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Verein löschen</span>
                  </button>
                  ) : (
                    <span />
                  )}

                  <div className="flex items-center gap-3">
                    {editSuccess && (
                      <motion.span
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="text-xs text-emerald-400 uppercase tracking-wider font-mono"
                      >
                        ✓ Gespeichert!
                      </motion.span>
                    )}
                    <button
                      type="button"
                      onClick={handleSaveTeamEdit}
                      className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>Änderungen speichern</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      </div>
      </AccordionSection>
      )}

      {/* Spieler des Spieltages */}
      <AccordionSection
        id="pom"
        show={canManagePom}
        category="auszeichnungen" order={1}
        title="Spieler & Torwart des Spieltages"
        subtitle="Automatisch aus dem Tracking (beste Note), änderbar · Sponsor & Fotos"
        icon={<Award className="w-5 h-5" />}
        accent="#E9C46A"
      >
        <div>
          <p className="text-xs text-gray-400 font-sans mb-4">
            Die Startseite zeigt immer die <strong className="text-white">zuletzt gespeicherte</strong> Auszeichnung – sie
            bleibt stehen, bis ihr den nächsten Spieltag übernehmt und speichert. Links Spieler (Feldspieler-FIFA-Karte),
            rechts Torwart (Torwart-FIFA-Karte) – Karte und Werte kommen automatisch aus dem Tracking, sobald der Spieltag
            dort live geschaltet ist.
          </p>

          {/* Aus dem Tracking: Spieltag wählen → Ranglisten → übernehmen */}
          <div className="mb-6 rounded-xl border border-white/10 bg-white/[0.03] p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <span className="text-xs font-mono text-gray-400 uppercase tracking-wider">Aus dem Tracking</span>
              <select
                value={awardDay}
                onChange={(e) => setAwardDay(Number(e.target.value))}
                disabled={awardDays.length === 0}
                className={`${inputClass} !w-auto cursor-pointer`}
              >
                {awardDays.length === 0 && <option value={0}>– kein Spieltag live –</option>}
                {awardDays.map((d) => (
                  <option key={d} value={d}>
                    {d}. Spieltag{trackedDays.includes(d) ? '' : ' (noch nicht ausgewertet)'}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAutoPom}
                disabled={pomAutoBusy || awardDays.length === 0}
                className="disabled:opacity-50 shrink-0 inline-flex items-center gap-1.5 px-4 py-2 bg-brand-accent-light/15 hover:bg-brand-accent-light/25 border border-brand-accent-light/40 text-brand-accent-light rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>Automatisch übernehmen</span>
              </button>
              <button
                type="button"
                onClick={() => void loadAwardData()}
                disabled={pomAutoBusy}
                className="disabled:opacity-50 shrink-0 px-3 py-2 rounded-lg border border-white/15 text-gray-300 hover:text-white text-xs font-bold uppercase tracking-wider cursor-pointer"
              >
                {pomAutoBusy ? 'Lade …' : 'Neu laden'}
              </button>
            </div>

            {awardDay > 0 && !awardDayTracked ? (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <p className="text-xs text-gray-400 font-sans min-w-0 flex-1">
                  Der {awardDay}. Spieltag ist noch nicht ausgewertet. Umstellen zeigt auf der Startseite „Spieler/Torwart des{' '}
                  {awardDay}. Spieltages" mit Wartekarten und Ladebalken, bis ihr die Sieger eintragt.
                </p>
                <button
                  type="button"
                  onClick={() => void handleWaitPom()}
                  className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 bg-[#E9C46A]/15 hover:bg-[#E9C46A]/25 border border-[#E9C46A]/45 text-[#E9C46A] rounded-lg text-xs font-bold uppercase tracking-wider cursor-pointer"
                >
                  <Timer className="w-4 h-4" />
                  <span>Auf {awardDay}. Spieltag umstellen</span>
                </button>
              </div>
            ) : awardDays.length === 0 ? (
              <p className="mt-3 text-xs text-gray-400 font-sans">
                Noch kein Spieltag dieser Saison im Tracking live geschaltet. Solange könnt ihr unten von Hand auswählen –
                auf der Startseite erscheint dann eine Foto-Kachel statt der FIFA-Karte.
              </p>
            ) : (
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                {(
                  [
                    { title: 'Top Spieler', color: '#22DFC9', list: awardField, pick: pickField, chosen: (c: DayCandidate) => c.name === pomName && c.teamId === pomTeamId },
                    { title: 'Top Torwart', color: '#E9C46A', list: awardKeeper, pick: pickKeeper, chosen: (c: DayCandidate) => c.name === keeperName && c.teamId === keeperTeamId },
                  ] as const
                ).map((col) => (
                  <div key={col.title} className="min-w-0">
                    <div className="text-[11px] font-sans font-extrabold uppercase tracking-[2px] mb-1.5" style={{ color: col.color }}>
                      {col.title} · {awardDay}. Spieltag
                    </div>
                    {col.list.length === 0 ? (
                      <div className="text-xs text-gray-500 font-sans">Keine getrackten Werte.</div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {col.list.slice(0, 5).map((c, i) => {
                          const on = col.chosen(c);
                          return (
                            <button
                              key={`${c.teamId}|${c.name}`}
                              type="button"
                              onClick={() => col.pick(c)}
                              className="flex items-center gap-2 min-w-0 rounded-lg border px-2.5 py-1.5 text-left cursor-pointer transition-colors"
                              style={{ borderColor: on ? col.color : 'rgba(255,255,255,.1)', background: on ? `${col.color}1f` : 'transparent' }}
                            >
                              <span className="shrink-0 w-5 text-xs font-mono text-gray-500">{i + 1}.</span>
                              <span className="min-w-0 flex-1 truncate text-sm text-white font-sans font-semibold">
                                {c.name}
                                <span className="text-gray-500 font-normal"> · {teams.find((t) => t.id === c.teamId)?.name ?? '–'}</span>
                              </span>
                              <span className="shrink-0 font-display font-black text-base tabular-nums" style={{ color: col.color }}>
                                {c.glove !== undefined ? `${fmtGlove(c.glove)} Pkt.` : fmtNote(c.note)}
                              </span>
                              {on && <Check className="shrink-0 w-4 h-4" style={{ color: col.color }} />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {pomAutoNote && <div className="mt-3 text-xs text-emerald-400 font-sans">{pomAutoNote}</div>}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">SPIELTAG-NR.</label>
              <input
                type="number"
                min={0}
                value={pomMatchday}
                onChange={(e) => setPomMatchday(Number(e.target.value))}
                placeholder="z. B. 1"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">SPONSOR</label>
              <select
                value={pomSponsorId}
                onChange={(e) => setPomSponsorId(e.target.value)}
                className={`${inputClass} cursor-pointer`}
              >
                <option value="">-- Kein Sponsor --</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name || p.label || 'Partner ohne Namen'}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4 pt-2 border-t border-white/10">
              <div className="text-xs font-sans font-extrabold uppercase tracking-[2px]" style={{ color: '#22DFC9' }}>Spieler des Spieltages</div>
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">VEREIN</label>
              <select
                value={pomTeamId}
                onChange={(e) => handleSelectPomTeam(e.target.value)}
                className={`${inputClass} cursor-pointer`}
              >
                <option value="">-- Verein auswählen --</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.logoIcon} {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">SPIELER</label>
              {pomTeam && (pomTeam.spielerliste?.length ?? 0) > 0 ? (
                <select
                  value={pomName}
                  onChange={(e) => handleSelectPomPlayer(e.target.value)}
                  className={`${inputClass} cursor-pointer`}
                >
                  <option value="">-- Spieler auswählen --</option>
                  {(pomTeam.spielerliste || []).map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={pomName}
                  onChange={(e) => setPomName(e.target.value)}
                  placeholder={pomTeamId ? 'Kader leer – Name eintippen' : 'Zuerst Verein wählen'}
                  className={inputClass}
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">TORE</label>
              <input type="number" min={0} value={pomGoals} onChange={(e) => setPomGoals(Number(e.target.value))} className={inputClass} />
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">VORLAGEN</label>
              <input type="number" min={0} value={pomAssists} onChange={(e) => setPomAssists(Number(e.target.value))} className={inputClass} />
            </div>

            <div className="md:col-span-2">
              <ImageUploader label="Spieler-Portraitfoto — am besten freigestellt (transparenter Hintergrund)" value={pomImage} onChange={setPomImage} />
            </div>

            <div className="md:col-span-4 pt-2 border-t border-white/10">
              <div className="text-xs font-sans font-extrabold uppercase tracking-[2px]" style={{ color: '#E9C46A' }}>Torwart des Spieltages</div>
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">VEREIN</label>
              <select
                value={keeperTeamId}
                onChange={(e) => handleSelectKeeperTeam(e.target.value)}
                className={`${inputClass} cursor-pointer`}
              >
                <option value="">-- Kein Torwart --</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.logoIcon} {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">TORWART</label>
              {keeperTeam && (keeperTeam.spielerliste?.length ?? 0) > 0 ? (
                <select
                  value={keeperName}
                  onChange={(e) => handleSelectKeeper(e.target.value)}
                  className={`${inputClass} cursor-pointer`}
                >
                  <option value="">-- Torwart auswählen --</option>
                  {(keeperTeam.spielerliste || []).map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={keeperName}
                  onChange={(e) => setKeeperName(e.target.value)}
                  placeholder={keeperTeamId ? 'Kader leer – Name eintippen' : 'Zuerst Verein wählen'}
                  className={inputClass}
                />
              )}
            </div>

            <div className="md:col-span-2">
              <ImageUploader label="Torwart-Portraitfoto (optional – sonst Foto aus dem Kader)" value={keeperImage} onChange={setKeeperImage} />
            </div>

            {pomPreview && (
              <div className="md:col-span-4 flex flex-wrap items-center gap-3 rounded-xl border border-[#E9C46A]/40 bg-[#E9C46A]/10 px-4 py-3">
                <span className="text-[13px] text-[#E9C46A] font-bold flex-1 min-w-0">
                  👑 Vorschau aktiv – diese Auszeichnung sehen gerade nur Super-Admins auf der Website.
                </span>
                <button
                  type="button"
                  onClick={handleDiscardPomPreview}
                  className="px-3 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider border border-white/15 text-hl-soft hover:text-white cursor-pointer"
                >
                  Vorschau verwerfen
                </button>
              </div>
            )}
            <div className="md:col-span-4 flex flex-wrap items-center justify-end gap-3 pb-1">
              {pomSuccess && (
                <motion.span
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2"
                >
                  ✓ Erfolgreich aktualisiert!
                </motion.span>
              )}
              <button
                type="button"
                onClick={() => void handleWaitPom()}
                className="px-4 py-3 bg-transparent hover:bg-white/5 border border-white/20 text-gray-200 rounded-full text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer"
                title="Neuer Spieltag ohne Sieger: leere Karten mit Ladebalken, bis ausgewertet ist"
              >
                <Timer className="w-4 h-4" />
                <span>Auf {waitDay}. Spieltag umstellen</span>
              </button>
              <button
                type="button"
                onClick={handleClearPom}
                className="px-4 py-3 bg-transparent hover:bg-red-500/10 border border-red-500/30 hover:border-red-500/50 text-red-300 rounded-full text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Auszeichnung entfernen</span>
              </button>
              <button
                type="button"
                onClick={() => handleSavePom('preview')}
                className="px-5 py-3 rounded-full text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer border border-[#E9C46A]/45 bg-[#E9C46A]/12 text-[#E9C46A] hover:bg-[#E9C46A]/20"
                title="Nur Super-Admins sehen die Auszeichnung auf der Website – zum Testen"
              >
                <Crown className="w-4 h-4" />
                <span>Nur Super-Admins</span>
              </button>
              <button
                type="button"
                onClick={() => handleSavePom('public')}
                className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10"
              >
                <Check className="w-4 h-4" />
                <span>Für alle auszeichnen</span>
              </button>
            </div>
          </div>
        </div>
      </AccordionSection>

      {/* Startseite: eigene Hero-Hintergrundbilder */}
      <AccordionSection
        id="hero"
        show={canEditHomepage}
        category="website" order={1}
        title="Startseite: Umschalten, Bilder, Countdown & Video"
        subtitle="Normale Startseite oder Gedenkseite · Hintergrundbilder + Reihenfolge der drei Slides · Countdown bis zum Anstoß · YouTube-Video"
        icon={<ImageIcon className="w-5 h-5" />}
        accent="#22DFC9"
      >
        <div>
          <HomeMemorialAdmin inputClass={inputClass} />
          <p className="text-xs text-gray-400 font-sans mb-6">
            Lade für jeden der drei Hero-Slides ein eigenes Hintergrundbild hoch und lege mit den Pfeilen die
            Reihenfolge fest (Slide 1 erscheint beim Öffnen der Website zuerst). Wird ein Bild entfernt, greift wieder
            das eingebaute Standard-Design. Tipp: Querformat, mindestens ~1600px breit — die Motive werden links
            abgedunkelt, damit Titel &amp; Karte gut lesbar bleiben.
          </p>

          {/* Reihenfolge per Pfeil ändern – Slide 1 erscheint beim Öffnen der Website zuerst. */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {normalizeHeroOrder(heroImages.order).map((kind, i, order) => {
              const move = (dir: -1 | 1) => {
                const next = [...order];
                const j = i + dir;
                [next[i], next[j]] = [next[j], next[i]];
                setHeroImages((h) => ({ ...h, order: next }));
              };
              return (
                <motion.div key={kind} layout transition={{ type: 'spring', stiffness: 420, damping: 34 }} className="min-w-0">
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span className="w-6 h-6 rounded-full grid place-items-center bg-brand-accent-light text-[#062018] text-xs font-display font-black shrink-0">
                      {i + 1}
                    </span>
                    <span className="text-[11px] font-sans font-bold text-gray-300 truncate flex-1 min-w-0">
                      {i === 0 ? 'Erscheint zuerst' : `Danach (${i + 1}.)`}
                    </span>
                    <button
                      type="button"
                      onClick={() => move(-1)}
                      disabled={i === 0}
                      title="Weiter nach vorne"
                      className="shrink-0 p-1.5 rounded-md text-gray-400 hover:text-brand-accent-light hover:bg-white/5 disabled:opacity-25 disabled:cursor-default cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4 rotate-90 md:rotate-0" />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(1)}
                      disabled={i === order.length - 1}
                      title="Weiter nach hinten"
                      className="shrink-0 p-1.5 rounded-md text-gray-400 hover:text-brand-accent-light hover:bg-white/5 disabled:opacity-25 disabled:cursor-default cursor-pointer"
                    >
                      <ArrowRight className="w-4 h-4 rotate-90 md:rotate-0" />
                    </button>
                  </div>
                  <ImageUploader
                    label={`Slide ${i + 1} · ${HERO_SLIDE_LABELS[kind]}`}
                    value={heroImages[kind]}
                    onChange={(url) => setHeroImages((h) => ({ ...h, [kind]: url }))}
                    maxDimension={1920}
                  />
                </motion.div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-3 mt-5">
            {heroSuccess && (
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2"
              >
                ✓ Gespeichert!
              </motion.span>
            )}
            <button
              type="button"
              onClick={handleSaveHero}
              className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10"
            >
              <Check className="w-4 h-4" />
              <span>Hero-Slides speichern</span>
            </button>
          </div>

          {/* Countdown-Steuerung – im selben Startseiten-Abschnitt */}
          <div className="mt-8 pt-6 border-t border-white/10">
            <div className="flex items-center gap-2 mb-1.5">
              <Timer className="w-4 h-4 text-brand-accent-light" />
              <h4 className="text-sm font-bold text-white font-sans">Countdown bis zum Anstoß</h4>
            </div>
            <p className="text-xs text-gray-400 font-sans mb-5">
              Zeigt oben auf der Startseite einen großen Countdown (Tage · Stunden · Minuten · Sekunden) bis zum
              eingestellten Zeitpunkt. Läuft er ab, glüht er <span className="text-hl-red-soft font-semibold">rot</span> und
              bleibt stehen, bis du ihn ausschaltest. Aus = die Startseite ist ganz normal. Der Countdown rechnet immer
              live gegen den Zeitpunkt – beliebig oft an-/ausschaltbar.
            </p>

            {/* An/Aus-Schalter – speichert sofort */}
            <div className="flex items-center justify-between gap-4 mb-5 p-4 rounded-xl bg-white/[.03] border border-white/10">
              <div className="min-w-0">
                <div className="text-sm font-bold text-white font-sans">Countdown anzeigen</div>
                <div className="text-xs text-gray-400 font-sans">Groß oben auf der Startseite</div>
              </div>
              <button
                type="button"
                onClick={() => saveCountdown(!countdownActive)}
                aria-pressed={countdownActive}
                className={`relative w-12 h-[26px] rounded-full transition-colors shrink-0 cursor-pointer ${
                  countdownActive ? 'bg-brand-accent-light' : 'bg-white/15'
                }`}
              >
                <span
                  className={`absolute top-[3px] w-5 h-5 rounded-full bg-white shadow transition-all ${
                    countdownActive ? 'left-[25px]' : 'left-[3px]'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                  Anstoß / Zielzeitpunkt
                </label>
                <input
                  type="datetime-local"
                  value={countdownTarget}
                  onChange={(e) => setCountdownTarget(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                  Überschrift
                </label>
                <input
                  type="text"
                  value={countdownTitle}
                  onChange={(e) => setCountdownTitle(e.target.value)}
                  placeholder="z.B. Opening Night"
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                  Kleine Zeile unter der Überschrift
                </label>
                <input
                  type="text"
                  value={countdownKicker}
                  onChange={(e) => setCountdownKicker(e.target.value)}
                  placeholder="leer = keine Zeile · z.B. Sonntag, 4. Oktober · 19 Uhr"
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="countdown-backdrop" className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                  Große Schrift im Hintergrund
                </label>
                <input
                  id="countdown-backdrop"
                  type="text"
                  value={countdownBackdrop}
                  onChange={(e) => setCountdownBackdrop(e.target.value)}
                  maxLength={24}
                  placeholder="leer = keine · z.B. Final Night"
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2 space-y-3 pt-1">
                {/* Ein Klick statt dreimal dasselbe eintippen: Datum, Schlüssel und
                    Tastentext kommen aus der gewählten Ticket-Anmeldung. */}
                <div>
                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                    Mit Ticket-Anmeldung verknüpfen
                  </label>
                  <select
                    value={countdownCtaKey}
                    onChange={(e) => {
                      const key = e.target.value;
                      setCountdownCtaKey(key);
                      const ev = ticketEvents.find((t) => t.eventKey === key);
                      if (!ev) return;
                      if (ev.startsAt) setCountdownTarget(ev.startsAt);
                      if (!countdownCtaLabel.trim()) setCountdownCtaLabel('Tickets sichern');
                      if (!countdownTitle.trim()) setCountdownTitle(ev.title);
                    }}
                    className={inputClass}
                  >
                    <option value="">— keine (Countdown ohne Taste) —</option>
                    {ticketEvents.map((t) => (
                      <option key={t.eventKey} value={t.eventKey}>
                        {t.title}{t.dateLabel ? ` · ${t.dateLabel}` : ''}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-gray-500 mt-1 leading-relaxed">
                    Wählst du hier eine Veranstaltung, übernimmt der Countdown automatisch <b>Beginn</b> als Zielzeit
                    und die Taste führt genau dorthin. Die Felder darunter kannst du danach noch überschreiben.
                  </p>
                </div>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={countdownGold}
                    onChange={(e) => setCountdownGold(e.target.checked)}
                    className="w-5 h-5 cursor-pointer"
                    style={{ accentColor: '#E9C46A' }}
                  />
                  <span className="text-sm text-gray-200">Goldene Opening-Night-Farbwelt (statt Türkis)</span>
                </label>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                      Taste unter dem Timer
                    </label>
                    <input
                      type="text"
                      value={countdownCtaLabel}
                      onChange={(e) => setCountdownCtaLabel(e.target.value)}
                      placeholder="z.B. Tickets sichern (leer = keine Taste)"
                      className={inputClass}
                    />
                  </div>

                </div>
                <p className="text-xs text-gray-500 leading-relaxed">
                  Die Taste führt direkt zur Zuschauer-Anmeldung dieser Veranstaltung. Den Event-Schlüssel findest du
                  unter <b>Tickets</b>. Nach Ablauf des Timers verschwindet die Taste automatisch und der Countdown
                  schaltet auf „Anpfiff".
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 mt-5">
              {countdownSuccess && (
                <motion.span
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2"
                >
                  ✓ Gespeichert!
                </motion.span>
              )}
              <button
                type="button"
                onClick={() => saveCountdown()}
                className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10"
              >
                <Check className="w-4 h-4" />
                <span>Countdown speichern</span>
              </button>
            </div>
          </div>

          <HomeVideoAdmin inputClass={inputClass} />
        </div>
      </AccordionSection>

      {/* News-Laufband (Ticker unter der Navigation) */}
      <AccordionSection
        id="news"
        show={canEditHomepage}
        category="website" order={2}
        title="News-Laufband (Ticker)"
        subtitle="Eigene Kurz-Nachrichten für das Laufband oben auf der Seite"
        icon={<Megaphone className="w-5 h-5" />}
        accent="#F4A261"
      >
        <div>
          {/* An/Aus-Schalter: pausiert die eigenen Nachrichten, ohne sie zu löschen.
              Speichert sofort. */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[.03] px-4 py-3 mb-5">
            <div className="min-w-0">
              <div className="text-sm font-sans font-bold text-white">News im Laufband {newsActive ? 'aktiv' : 'pausiert'}</div>
              <div className="text-[12px] text-gray-400 font-sans">
                {newsActive ? 'Die Nachrichten unten laufen im Ticker mit.' : 'Die Nachrichten bleiben gespeichert, laufen aber gerade nicht.'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => saveNews(!newsActive)}
              disabled={newsSaving}
              aria-pressed={newsActive}
              aria-label={newsActive ? 'News pausieren' : 'News aktivieren'}
              className={`shrink-0 relative w-12 h-7 rounded-full transition-colors cursor-pointer disabled:opacity-60 ${newsActive ? 'bg-brand-accent-light' : 'bg-white/15'}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white transition-transform ${newsActive ? 'translate-x-5' : ''}`} />
            </button>
          </div>
          <p className="text-xs text-gray-400 font-sans mb-6">
            Hier pflegst du eigene Nachrichten fürs <strong className="text-white">Laufband</strong> (der Ticker direkt
            unter dem Menü). Jede Nachricht bekommt ein eigenes Feld — mit <strong className="text-white">„Nachricht
            hinzufügen"</strong> legst du Stück für Stück weitere an. Beim Speichern hängt die Website sie automatisch
            hinten an die laufenden Einträge (Ergebnisse, Anstöße, Top-Torschütze) an. Leere Felder werden verworfen; ist
            keine Nachricht übrig, läuft der Ticker wieder ganz normal.
          </p>

          <div className="space-y-3">
            {news.length === 0 && (
              <div className="text-xs text-gray-500 font-sans italic px-4 py-6 rounded-xl bg-white/[.02] border border-dashed border-white/10 text-center">
                Noch keine Nachricht. Mit „Nachricht hinzufügen" die erste anlegen.
              </div>
            )}

            {news.map((item, index) => (
              <div key={item.id} className="flex items-start gap-2">
                <span className="mt-2.5 shrink-0 w-6 h-6 rounded-full bg-white/5 border border-white/10 text-[11px] font-mono text-gray-400 flex items-center justify-center">
                  {index + 1}
                </span>
                <textarea
                  value={item.text}
                  onChange={(e) => updateNews(item.id, e.target.value)}
                  placeholder="z.B. Spielverlegung: Spieltag 5 startet erst um 20:00 Uhr"
                  rows={2}
                  maxLength={280}
                  className={`${inputClass} resize-y min-h-[52px]`}
                />
                <button
                  type="button"
                  onClick={() => removeNews(item.id)}
                  title="Nachricht entfernen"
                  aria-label="Nachricht entfernen"
                  className="mt-1.5 shrink-0 p-2 text-gray-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addNews}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-full text-xs font-bold uppercase tracking-wider text-gray-200 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nachricht hinzufügen</span>
          </button>

          <div className="flex items-center justify-end gap-3 mt-5">
            {newsSuccess && (
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2"
              >
                ✓ Gespeichert!
              </motion.span>
            )}
            <button
              type="button"
              onClick={() => saveNews()}
              disabled={newsSaving}
              className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 disabled:opacity-40 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10"
            >
              <Check className="w-4 h-4" />
              <span>{newsSaving ? 'Speichert…' : 'News speichern'}</span>
            </button>
          </div>
        </div>
      </AccordionSection>

      {/* Twitch-Livestream & Social Media */}
      <AccordionSection
        id="twitch"
        show={canManageChannels}
        category="website" order={3}
        title="Twitch & Social Media"
        subtitle="Twitch-Kanal, Live-Banner & Social-Media-Links"
        icon={<Radio className="w-5 h-5" />}
        accent="#9147ff"
      >
        <div>
          <p className="text-xs text-gray-400 font-sans mb-6">
            Trage deinen Twitch-Kanal ein und schalte das Live-Banner an, sobald der Stream läuft. Ist der Schalter aus,
            erscheint auf der Website kein Banner.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="md:col-span-2">
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">TWITCH-KANAL</label>
              <input
                type="text"
                value={twitchChannel}
                onChange={(e) => setTwitchChannel(e.target.value)}
                placeholder="z.B. heroleague"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">LIVE-STATUS</label>
              <button
                type="button"
                onClick={() => handleSaveTwitch(!twitchLive)}
                className={`w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer border ${
                  twitchLive
                    ? 'bg-red-500/20 text-red-300 border-red-500/40'
                    : 'bg-[#060E0F]/60 text-gray-400 border-white/10 hover:text-white hover:border-white/20'
                }`}
              >
                <span className="relative flex h-2 w-2">
                  {twitchLive && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  )}
                  <span className={`relative inline-flex rounded-full h-2 w-2 ${twitchLive ? 'bg-red-500' : 'bg-gray-500'}`} />
                </span>
                {twitchLive ? 'LIVE – Banner aktiv' : 'Offline (Banner aus)'}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 mt-4">
            {twitchSuccess && (
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2"
              >
                ✓ Gespeichert!
              </motion.span>
            )}
            <button
              type="button"
              onClick={() => handleSaveTwitch()}
              className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10"
            >
              <Check className="w-4 h-4" />
              <span>Kanal speichern</span>
            </button>
          </div>

          {/* Social-Media-Links – im selben Abschnitt gepflegt */}
          <div className="mt-8 pt-6 border-t border-white/10">
            <div className="flex items-center gap-2 mb-1.5">
              <Share2 className="w-4 h-4 text-brand-accent-light" />
              <h4 className="text-sm font-bold text-white font-sans">Social-Media-Links</h4>
            </div>
            <p className="text-xs text-gray-400 font-sans mb-5">
              Trage die Links zu euren Kanälen ein. Jeder ausgefüllte Link erscheint als anklickbares Symbol oben in der
              Navigation (auf Handy und PC). Leer lassen blendet das jeweilige Symbol aus.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">INSTAGRAM</label>
                <input
                  type="text"
                  value={socialInstagram}
                  onChange={(e) => setSocialInstagram(e.target.value)}
                  placeholder="z.B. instagram.com/heroleague"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">TIKTOK</label>
                <input
                  type="text"
                  value={socialTiktok}
                  onChange={(e) => setSocialTiktok(e.target.value)}
                  placeholder="z.B. tiktok.com/@heroleague"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">YOUTUBE</label>
                <input
                  type="text"
                  value={socialYoutube}
                  onChange={(e) => setSocialYoutube(e.target.value)}
                  placeholder="z.B. youtube.com/@heroleague"
                  className={inputClass}
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 mt-4">
              {socialSuccess && (
                <motion.span
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2"
                >
                  ✓ Gespeichert!
                </motion.span>
              )}
              <button
                type="button"
                onClick={handleSaveSocial}
                className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10"
              >
                <Check className="w-4 h-4" />
                <span>Links speichern</span>
              </button>
            </div>
          </div>
        </div>
      </AccordionSection>

      {/* Partner / Sponsoren-Logos – Recht „Partner" */}
      {canManagePartners && (
        <AccordionSection
          id="partners"
          category="partner" order={1}
          title="Partner-Logos"
          subtitle="Logo-Leiste ganz unten auf jeder Seite"
          icon={<Handshake className="w-5 h-5" />}
          accent="#E6238E"
        >
          <div>
            <p className="text-xs text-gray-400 font-sans mb-2">
              Diese Logos erscheinen ganz unten auf jeder öffentlichen Seite. Sie werden automatisch{' '}
              <strong className="text-gray-200">schwarz-weiß</strong> dargestellt und bekommen{' '}
              <strong className="text-gray-200">beim Hovern mit der Maus ihre Farbe</strong>.
            </p>
            <p className="text-xs text-gray-500 font-sans mb-6">
              Logo bitte <strong className="text-gray-300">farbig</strong> und mit{' '}
              <strong className="text-gray-300">transparentem Hintergrund</strong> (PNG/WebP) hochladen — kein zweites
              Schwarz-Weiß-Bild nötig. Über die <strong className="text-gray-300">Anzeige-Stufe</strong> bestimmst du die
              Größe: Der <strong className="text-gray-300">Hauptpartner</strong> steht ganz oben — am größten, immer farbig
              und leuchtend (auch am Handy), mit gold schimmernder Überschrift. Darunter der{' '}
              <strong className="text-gray-300">Bankpartner</strong> mit eigener Überschrift (z. B. „Offizieller Bankpartner").
              <strong className="text-gray-300"> Normal</strong> landet im kleinen Raster darunter. Reihenfolge über die Pfeile.
            </p>

            <div className="space-y-4">
              {partners.length === 0 && (
                <p className="text-xs text-gray-500 font-mono italic">Noch keine Partner angelegt.</p>
              )}
              {partners.map((p, index) => (
                <div key={p.id} className="rounded-xl border border-white/10 bg-[#060E0F]/40 p-4">
                  <div className="flex items-start gap-4">
                    <div className="flex flex-col gap-1 pt-1">
                      <button
                        type="button"
                        onClick={() => movePartner(index, -1)}
                        disabled={index === 0}
                        title="Nach oben"
                        aria-label="Nach oben"
                        className="p-1 rounded-md text-gray-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePartner(index, 1)}
                        disabled={index === partners.length - 1}
                        title="Nach unten"
                        aria-label="Nach unten"
                        className="p-1 rounded-md text-gray-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-2 gap-4">
                      <ImageUploader
                        label="Logo (farbig, transparent)"
                        value={p.logoUrl}
                        onChange={(url) => updatePartner(p.id, { logoUrl: url })}
                      />
                      <div className="space-y-3">
                        <div>
                          <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                            Name (intern / Alt-Text)
                          </label>
                          <input
                            type="text"
                            value={p.name}
                            onChange={(e) => updatePartner(p.id, { name: e.target.value })}
                            placeholder="z.B. Coca-Cola"
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                            Link (optional)
                          </label>
                          <input
                            type="text"
                            value={p.linkUrl}
                            onChange={(e) => updatePartner(p.id, { linkUrl: e.target.value })}
                            placeholder="z.B. coca-cola.de"
                            className={inputClass}
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => removePartner(p.id)}
                      title="Partner entfernen"
                      aria-label="Partner entfernen"
                      className="shrink-0 p-2 rounded-md text-gray-400 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="mt-4 pt-3 border-t border-white/5 space-y-3">
                    <div>
                      <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                        Anzeige-Stufe
                      </label>
                      <div className="inline-flex flex-wrap gap-2">
                        {([
                          { key: 'normal', label: 'Normal (klein)', icon: null },
                          { key: 'main', label: 'Hauptpartner', icon: <Star className="w-3.5 h-3.5" /> },
                          { key: 'bank', label: 'Bankpartner', icon: <Landmark className="w-3.5 h-3.5" /> },
                          { key: 'gear', label: 'Ausrüstungspartner', icon: <Footprints className="w-3.5 h-3.5" /> },
                        ] as const).map((opt) => {
                          const active = (p.tier ?? 'normal') === opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              onClick={() =>
                                opt.key === 'bank'
                                  ? updatePartner(p.id, { tier: 'bank', label: p.label || 'Offizieller Bankpartner' })
                                  : opt.key === 'gear'
                                    ? updatePartner(p.id, { tier: 'gear', label: p.label || 'Schuh- & Ausrüstungspartner' })
                                    : updatePartner(p.id, { tier: opt.key })
                              }
                              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer border ${
                                active
                                  ? 'bg-[#E6238E]/20 text-[#F49CC9] border-[#E6238E]/40'
                                  : 'bg-[#060E0F]/60 text-gray-400 border-white/10 hover:text-white hover:border-white/20'
                              }`}
                            >
                              {opt.icon}
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {(p.tier === 'main' || p.tier === 'bank' || p.tier === 'gear') && (
                      <div>
                        <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                          Überschrift (über dem Logo)
                        </label>
                        <input
                          type="text"
                          value={p.label}
                          onChange={(e) => updatePartner(p.id, { label: e.target.value })}
                          placeholder={p.tier === 'bank' ? 'z.B. Offizieller Bankpartner' : p.tier === 'gear' ? 'z.B. Schuh- & Ausrüstungspartner' : 'z.B. Hauptpartner'}
                          className={inputClass}
                        />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={addPartner}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider text-brand-accent-light border border-brand-accent-light/30 bg-brand-accent/10 hover:bg-brand-accent/20 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Partner hinzufügen
            </button>

            <div className="flex items-center justify-end gap-3 mt-6">
              {partnersSuccess && (
                <motion.span
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2"
                >
                  ✓ Gespeichert!
                </motion.span>
              )}
              <button
                type="button"
                onClick={handleSavePartners}
                disabled={partnersSaving}
                className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Check className="w-4 h-4" />
                <span>{partnersSaving ? 'Speichert…' : 'Partner speichern'}</span>
              </button>
            </div>
          </div>
        </AccordionSection>
      )}

      {/* Sponsoren-Klicks – Auswertung (Recht „Partner") */}
      {canManagePartners && (
        <AccordionSection
          id="sponsor-clicks"
          category="partner" order={3}
          title="Sponsoren-Klicks"
          subtitle="Wie oft welcher Sponsor angeklickt wurde"
          icon={<BarChart3 className="w-5 h-5" />}
          accent="#E6238E"
        >
          <div>
            <div className="flex items-start justify-between gap-3 mb-4">
              <p className="text-xs text-gray-400 font-sans">
                Zählt <strong className="text-gray-200">jeden Klick</strong> auf einen Sponsor – egal wo: Partner-Leiste unten,
                „Spieler des Spieltages", Team-Seiten und alle künftigen Platzierungen. Neue Sponsoren erscheinen
                <strong className="text-gray-200"> automatisch</strong>, sobald sie zum ersten Mal angeklickt werden.
              </p>
              <button
                type="button"
                onClick={loadSponsorClicks}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 border border-white/10 text-xs font-mono cursor-pointer transition-colors"
              >
                Aktualisieren
              </button>
            </div>

            {sponsorRows.length === 0 ? (
              <p className="text-xs text-gray-500 font-mono italic">Noch keine Klicks erfasst.</p>
            ) : (
              <>
                <div className="text-[11px] font-mono text-gray-500 mb-2">
                  Gesamt: <strong className="text-gray-300">{sponsorClicksTotal}</strong> Klicks · {sponsorRows.length} Sponsoren
                </div>
                <div className="space-y-2">
                  {sponsorRows.map((r) => (
                    <div key={r.id} className="rounded-xl border border-white/10 bg-[#060E0F]/40 p-3 flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-white font-sans truncate">{r.name || 'Ohne Namen'}</div>
                        <div className="text-[11px] text-gray-500 font-mono mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                          {r.placements.length ? (
                            r.placements.map((p) => (
                              <span key={p.label}>
                                {p.label}: <span className="text-gray-400">{p.count}</span>
                              </span>
                            ))
                          ) : (
                            <span>noch keine Klicks</span>
                          )}
                          {r.lastAt && <span className="text-gray-600">zuletzt {new Date(r.lastAt).toLocaleDateString('de-DE')}</span>}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xl font-black text-white tabular-nums leading-none">{r.total}</div>
                        <div className="text-[10px] uppercase tracking-wider text-gray-500 font-mono">Klicks</div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </AccordionSection>
      )}

      {/* Testspiel / Sonder-Event */}
      <AccordionSection
        id="event"
        show={canManageChannels}
        category="spieltag" order={3}
        title="Testspiel / Event"
        subtitle="Spontanes Event ein-/ausblenden, Ergebnisse pflegen"
        icon={<Zap className="w-5 h-5" />}
        accent="#E6238E"
      >
        <div>
          {!eventArchive ? (
            <p className="text-xs text-gray-400 font-sans">Lädt…</p>
          ) : (
            <div className="space-y-6">
              <p className="text-xs text-gray-400 font-sans">
                Lege beliebig viele Testspiele an – vergangene bleiben gespeichert (wie Saisons). Es ist immer höchstens
                eins auf der Website sichtbar. Steht nichts auf „aktiv", ist die Seite komplett normal.
              </p>

              {/* Event-Auswahl + neues Event */}
              <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">Testspiel wählen</label>
                  <select
                    value={selectedEventId}
                    onChange={(e) => {
                      setSelectedEventId(e.target.value);
                      setOpenEventMatch(null);
                    }}
                    className={`${inputClass} cursor-pointer`}
                  >
                    {eventArchive.events.length === 0 && <option value="">— noch keins —</option>}
                    {eventArchive.events.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.label}
                        {eventArchive.activeId === ev.id ? ' — aktiv' : eventArchive.previewId === ev.id ? ' — Test (nur Super-Admins)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={addNewEvent}
                  className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider border border-white/15 text-gray-200 hover:border-white/30 hover:text-white transition-all cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> Neues Testspiel
                </button>
              </div>

              {/* Sichtbarkeit – drei Zustände */}
              {(() => {
                const isPublic = !!selectedEvent && eventArchive.activeId === selectedEvent.id;
                const isStaff = !!selectedEvent && eventArchive.previewId === selectedEvent.id && !isPublic;
                const stateLabel = isPublic
                  ? 'Aktiv – für ALLE sichtbar'
                  : isStaff
                  ? 'Test – nur für Super-Admins sichtbar'
                  : 'Versteckt – niemand sieht es';
                const stateColor = isPublic ? 'text-emerald-300' : isStaff ? 'text-[#ff9ad4]' : 'text-gray-400';
                return (
                  <div className="p-4 rounded-xl border border-[rgba(230,35,142,.3)] bg-[rgba(230,35,142,.06)] space-y-3">
                    <div>
                      <div className="font-sans font-bold text-white text-sm">Auf der Website anzeigen</div>
                      <div className="text-xs text-gray-400 font-sans">
                        Es kann immer nur ein Testspiel gleichzeitig sichtbar sein. Aktueller Status:{' '}
                        <span className={`font-bold ${stateColor}`}>{stateLabel}</span>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setEventVisibility('public')}
                        disabled={!selectedEvent}
                        className={`inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider border transition-all cursor-pointer disabled:opacity-40 ${
                          isPublic ? 'bg-emerald-500/25 text-emerald-200 border-emerald-500/50' : 'bg-[#060E0F]/60 text-gray-300 border-white/10 hover:text-white hover:border-emerald-500/50'
                        }`}
                      >
                        {isPublic && <span className="w-2 h-2 rounded-full bg-emerald-400" />}
                        Für alle live
                      </button>
                      <button
                        type="button"
                        onClick={() => setEventVisibility('staff')}
                        disabled={!selectedEvent}
                        className={`inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider border transition-all cursor-pointer disabled:opacity-40 ${
                          isStaff ? 'bg-[rgba(230,35,142,.25)] text-[#ff9ad4] border-[rgba(230,35,142,.5)]' : 'bg-[#060E0F]/60 text-gray-300 border-white/10 hover:text-white hover:border-[rgba(230,35,142,.5)]'
                        }`}
                      >
                        {isStaff && <span className="w-2 h-2 rounded-full bg-[#E6238E]" />}
                        Nur Super-Admins (Test)
                      </button>
                      <button
                        type="button"
                        onClick={() => setEventVisibility('hidden')}
                        disabled={!selectedEvent || (!isPublic && !isStaff)}
                        className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider border bg-[#060E0F]/60 text-gray-300 border-white/10 hover:text-white hover:border-white/30 transition-all cursor-pointer disabled:opacity-40"
                      >
                        Ausblenden
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Schreibgeschützte Tabelle & Abend-Statistik des AUSGEWÄHLTEN Testspiels.
                  Nur zum Ansehen/Daten-Ziehen – ändert NICHTS am live-Event (activeId). */}
              {selectedEvent && (
                <div className="p-4 rounded-xl border border-[rgba(230,35,142,.3)] bg-[rgba(230,35,142,.06)] space-y-4">
                  <div>
                    <div className="font-sans font-bold text-white text-sm flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-[#ff9ad4]" />
                      Tabelle & Statistik – „{selectedEvent.label}"
                    </div>
                    <div className="text-xs text-gray-400 font-sans">
                      Nur zum Ansehen (aus den Ergebnissen berechnet) · {selectedPlayedCount} von {selectedEvent.matches.length} Spielen gewertet.
                      Ändert nichts am Live-Event.
                    </div>
                  </div>

                  {/* Tabelle */}
                  {selectedStandings.length === 0 ? (
                    <p className="text-xs text-gray-400 font-sans">Noch keine Teams in diesem Testspiel.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="text-[10px] uppercase tracking-wider text-gray-400 font-mono border-b border-white/10">
                            <th className="py-1.5 pr-2 font-medium">#</th>
                            <th className="py-1.5 pr-2 font-medium min-w-0">Team</th>
                            <th className="py-1.5 px-1 text-center font-medium">Sp</th>
                            <th className="py-1.5 px-1 text-center font-medium">S</th>
                            <th className="py-1.5 px-1 text-center font-medium">U</th>
                            <th className="py-1.5 px-1 text-center font-medium">N</th>
                            <th className="py-1.5 px-1 text-center font-medium whitespace-nowrap">Tore</th>
                            <th className="py-1.5 px-1 text-center font-medium">Diff</th>
                            <th className="py-1.5 pl-1 text-center font-bold text-white">Pkt</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedStandings.map((row, i) => (
                            <tr key={row.team} className={`text-xs font-sans text-gray-200 border-b border-white/5 ${i < 3 ? 'bg-[rgba(230,35,142,.04)]' : ''}`}>
                              <td className="py-1.5 pr-2 tabular-nums">
                                <span className={`inline-grid place-items-center w-5 h-5 rounded-md text-[10px] font-black ${i === 0 ? 'bg-[#E6238E] text-white' : i < 3 ? 'bg-[rgba(230,35,142,.25)] text-[#ff9ad4]' : 'text-gray-400'}`}>
                                  {i + 1}
                                </span>
                              </td>
                              <td className="py-1.5 pr-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <TeamCrest size="sm" {...eventCrestProps(row.team)} />
                                  <span className="font-semibold text-white truncate max-w-[130px]">{row.team}</span>
                                </div>
                              </td>
                              <td className="py-1.5 px-1 text-center tabular-nums">{row.played}</td>
                              <td className="py-1.5 px-1 text-center tabular-nums">{row.won}</td>
                              <td className="py-1.5 px-1 text-center tabular-nums">{row.drawn}</td>
                              <td className="py-1.5 px-1 text-center tabular-nums">{row.lost}</td>
                              <td className="py-1.5 px-1 text-center tabular-nums whitespace-nowrap">{row.goalsFor}:{row.goalsAgainst}</td>
                              <td className="py-1.5 px-1 text-center tabular-nums">{row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}</td>
                              <td className="py-1.5 pl-1 text-center font-black text-white tabular-nums">{row.points}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Abend-Statistik */}
                  {selectedAwards && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="p-3 rounded-lg bg-[#060E0F]/50 border border-white/10">
                        <div className="text-[10px] uppercase tracking-wider text-[#ff9ad4] font-mono font-bold mb-1.5">Top-Torschützen</div>
                        {selectedAwards.topScorers.length === 0 ? (
                          <p className="text-xs text-gray-500 font-sans">—</p>
                        ) : (
                          <ul className="space-y-0.5">
                            {selectedAwards.topScorers.slice(0, 5).map((t) => (
                              <li key={`${t.team}|${t.player}`} className="text-xs font-sans text-gray-200 flex justify-between gap-2">
                                <span className="truncate">{t.player} <span className="text-gray-500">· {t.team}</span></span>
                                <span className="font-bold text-white tabular-nums shrink-0">{t.count}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="p-3 rounded-lg bg-[#060E0F]/50 border border-white/10">
                        <div className="text-[10px] uppercase tracking-wider text-[#ff9ad4] font-mono font-bold mb-1.5">Top-Vorlagen</div>
                        {selectedAwards.topAssists.length === 0 ? (
                          <p className="text-xs text-gray-500 font-sans">—</p>
                        ) : (
                          <ul className="space-y-0.5">
                            {selectedAwards.topAssists.slice(0, 5).map((t) => (
                              <li key={`${t.team}|${t.player}`} className="text-xs font-sans text-gray-200 flex justify-between gap-2">
                                <span className="truncate">{t.player} <span className="text-gray-500">· {t.team}</span></span>
                                <span className="font-bold text-white tabular-nums shrink-0">{t.count}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="p-3 rounded-lg bg-[#060E0F]/50 border border-white/10 flex items-center justify-between gap-2">
                        <span className="text-[10px] uppercase tracking-wider text-[#ff9ad4] font-mono font-bold">Bester Spieler</span>
                        <span className="text-xs font-sans text-gray-200 truncate">
                          {selectedAwards.bestPlayer ? `${selectedAwards.bestPlayer.player} (${selectedAwards.bestPlayer.count}×)` : '—'}
                        </span>
                      </div>
                      <div className="p-3 rounded-lg bg-[#060E0F]/50 border border-white/10 flex items-center justify-between gap-2">
                        <span className="text-[10px] uppercase tracking-wider text-[#ff9ad4] font-mono font-bold">Bester Torwart</span>
                        <span className="text-xs font-sans text-gray-200 truncate">
                          {selectedAwards.bestKeeper ? `${selectedAwards.bestKeeper.player} (${selectedAwards.bestKeeper.count}× zu null)` : '—'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Testspiel-Demo (nur Super-Admins) – zum Testen aller Funktionen */}
              <div className="p-4 rounded-xl border border-emerald-500/25 bg-emerald-500/[.05] space-y-2">
                <div className="font-sans font-bold text-white text-sm">Testspiel-Demo (nur zum Testen)</div>
                <div className="text-xs text-gray-400 font-sans">
                  Füllt ein <strong>separates Demo-Event</strong> mit Zufalls-Kadern, -Ergebnissen und getrackten Werten –
                  <strong> nur für Super-Admins sichtbar</strong>. So siehst du alle Funktionen (Spielberichte, Noten, beste
                  Aufstellung …), ohne echte Daten anzufassen. Dein echtes Testspiel bleibt unberührt.
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => runEventDemo('create')}
                    disabled={demoBusy || !selectedEvent}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider border bg-emerald-500/20 text-emerald-200 border-emerald-500/50 hover:bg-emerald-500/30 transition-all cursor-pointer disabled:opacity-40"
                  >
                    {demoBusy ? 'Arbeite…' : hasEventDemo ? 'Demo neu befüllen' : 'Demo befüllen'}
                  </button>
                  {hasEventDemo && (
                    <button
                      type="button"
                      onClick={() => runEventDemo('remove')}
                      disabled={demoBusy}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider border border-white/15 text-gray-300 hover:text-white hover:border-rose-400/50 transition-all cursor-pointer disabled:opacity-40"
                    >
                      Demo entfernen
                    </button>
                  )}
                </div>
              </div>

              {selectedEvent ? (
                <>
                  {/* Meta-Felder */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">NAME (VERWALTUNG)</label>
                      <input type="text" value={selectedEvent.label} onChange={(e) => patchEvent({ label: e.target.value })} placeholder="z.B. Testspiel 1" className={inputClass} />
                    </div>
                    <div>
                      <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">TITEL (ANZEIGE)</label>
                      <input type="text" value={selectedEvent.title} onChange={(e) => patchEvent({ title: e.target.value })} className={inputClass} />
                    </div>
                    <div>
                      <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">UNTERTITEL</label>
                      <input type="text" value={selectedEvent.tagline} onChange={(e) => patchEvent({ tagline: e.target.value })} className={inputClass} />
                    </div>
                    <div>
                      <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">DATUM (TEXT)</label>
                      <input type="text" value={selectedEvent.dateLabel} onChange={(e) => patchEvent({ dateLabel: e.target.value })} placeholder="z.B. Sonntag, 2. August 2026" className={inputClass} />
                    </div>
                    <div>
                      <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">DATUM (KALENDER)</label>
                      <input type="date" value={selectedEvent.date ?? ''} onChange={(e) => patchEvent({ date: e.target.value })} className={inputClass} />
                      <p className="text-[10px] text-gray-500 mt-1">Für die leuchtende Markierung im Aufgaben-Kalender.</p>
                    </div>
                    <div>
                      <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">ORT</label>
                      <input type="text" value={selectedEvent.location} onChange={(e) => patchEvent({ location: e.target.value })} className={inputClass} />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                        Zuschauer-Tickets: Event-Schlüssel
                      </label>
                      <input
                        type="text"
                        value={selectedEvent.ticketKey ?? ''}
                        onChange={(e) => patchEvent({ ticketKey: e.target.value.trim() })}
                        placeholder="z.B. testspiel-2026-11-08 (leer = kein Ticket-Knopf)"
                        className={inputClass}
                      />
                      <p className="text-[10px] text-gray-500 mt-1 leading-relaxed">
                        Legt fest, welche Ticket-Anmeldung zu <b>diesem</b> Testspieltag gehört. Den Schlüssel findest du
                        unter <b>Zuschauer-Tickets</b>. Ohne Eintrag erscheint auf der Testspieltag-Seite kein
                        Ticket-Knopf — so kann er nie auf die falsche Veranstaltung zeigen.
                      </p>
                    </div>
                  </div>

                  {/* Kopf-Hintergrundbild (wie die Startseite) – dezent, verläuft nach unten
                      ins Dunkle und bekommt oben einen leichten Magenta-Filter. */}
                  <div className="mt-4">
                    <ImageUploader
                      label="Kopf-Hintergrundbild (optional) — erscheint dezent hinter dem Titel und verläuft nach unten ins Dunkle"
                      value={selectedEvent.heroImage ?? ''}
                      onChange={(url) => patchEvent({ heroImage: url })}
                      maxDimension={2000}
                    />
                    {selectedEvent.heroImage ? (
                      <button
                        type="button"
                        onClick={() => patchEvent({ heroImage: '' })}
                        className="mt-1.5 text-[10px] font-sans font-bold uppercase tracking-wider text-gray-400 hover:text-rose-400 transition-colors cursor-pointer"
                      >
                        Bild entfernen
                      </button>
                    ) : null}
                  </div>

              {/* Event-Kader je Team – für Fotos, Einzelnoten und die beste Aufstellung */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                  <label className="text-xs font-mono text-gray-400 uppercase tracking-wider">Event-Kader (je Team)</label>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={fillAllRostersFromLeague}
                      title="Für alle leeren Teams den gleichnamigen Liga-Kader übernehmen"
                      className="text-[10px] font-sans font-bold uppercase tracking-wider text-gray-400 hover:text-brand-accent-light transition-colors cursor-pointer"
                    >
                      Alle Kader aus Liga holen
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAddTeamMode(addTeamMode ? null : 'menu'); setNewEventTeamName(''); }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-[rgba(230,35,142,.4)] text-[#ff9ad4] hover:bg-[rgba(230,35,142,.15)] transition-all cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Team
                    </button>
                  </div>
                </div>

                {addTeamMode && (
                  <div className="mb-3 rounded-xl border border-[rgba(230,35,142,.3)] bg-[rgba(230,35,142,.06)] p-3 space-y-2">
                    {addTeamMode === 'menu' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setAddTeamMode('copy')}
                          className="rounded-lg border border-white/15 hover:border-brand-accent-light/60 px-3 py-2.5 text-left cursor-pointer transition-colors"
                        >
                          <div className="text-sm font-sans font-bold text-white">Aus Website kopieren</div>
                          <div className="text-[11px] text-gray-400 font-sans">Verein inkl. Spieler, Fotos & Logo übernehmen</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddTeamMode('new')}
                          className="rounded-lg border border-white/15 hover:border-brand-accent-light/60 px-3 py-2.5 text-left cursor-pointer transition-colors"
                        >
                          <div className="text-sm font-sans font-bold text-white">Neues Team</div>
                          <div className="text-[11px] text-gray-400 font-sans">Leeres Team anlegen und Kader selbst pflegen</div>
                        </button>
                      </div>
                    )}
                    {addTeamMode === 'copy' && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-sans font-bold uppercase tracking-wider text-gray-400">Verein aus der Website wählen</div>
                        {/* Saison-Filter: gezielt Season-1- oder Season-2-Teams zeigen. Nur ab 2 Saisons. */}
                        {manageableSeasons.length > 1 && (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEventCopySeasonId('')}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                                eventCopySeasonId === '' ? 'bg-brand-accent-light text-brand-dark border-brand-accent-light' : 'bg-white/[.03] text-gray-300 border-white/10 hover:border-white/25'
                              }`}
                            >
                              Alle
                            </button>
                            {manageableSeasons.map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => setEventCopySeasonId(s.id)}
                                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                                  eventCopySeasonId === s.id ? 'bg-brand-accent-light text-brand-dark border-brand-accent-light' : 'bg-white/[.03] text-gray-300 border-white/10 hover:border-white/25'
                                }`}
                              >
                                {s.label}{s.draft ? ' · Entwurf' : ''}
                              </button>
                            ))}
                          </div>
                        )}
                        {(() => {
                          const list = leagueTeamsNotInEvent.filter(
                            (t) => !eventCopySeasonId || !t.seasonIds || t.seasonIds.length === 0 || t.seasonIds.includes(eventCopySeasonId)
                          );
                          return list.length === 0 ? (
                            <p className="text-[11px] text-gray-500 font-sans">Keine passenden Vereine (evtl. alle schon im Testspiel oder in anderer Saison).</p>
                          ) : (
                            <div className="max-h-56 overflow-y-auto space-y-1">
                              {list.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => { copyLeagueTeamIntoEvent(t); setAddTeamMode(null); }}
                                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border border-white/10 hover:border-brand-accent-light/50 hover:bg-white/[.03] text-left cursor-pointer transition-colors"
                              >
                                <span className="w-6 h-6 rounded grid place-items-center text-xs shrink-0 overflow-hidden" style={{ background: `${t.logoColor}22`, color: t.logoColor }}>
                                  {t.logoUrl ? <img src={t.logoUrl} alt="" className="w-6 h-6 object-contain" /> : (t.logoIcon || '⚽')}
                                </span>
                                <span className="flex-1 min-w-0 truncate text-sm font-sans font-semibold text-white">{t.name}</span>
                                <span className="shrink-0 text-[10px] font-mono text-gray-500">{t.spielerliste?.length ?? 0} Sp.</span>
                                </button>
                              ))}
                            </div>
                          );
                        })()}
                        <button type="button" onClick={() => setAddTeamMode('menu')} className="text-[11px] text-gray-400 hover:text-white font-sans cursor-pointer">‹ zurück</button>
                      </div>
                    )}
                    {addTeamMode === 'new' && (
                      <form onSubmit={(e) => { e.preventDefault(); addNewEventTeam(newEventTeamName); setNewEventTeamName(''); setAddTeamMode(null); }} className="flex items-center gap-2">
                        <input autoFocus type="text" value={newEventTeamName} onChange={(e) => setNewEventTeamName(e.target.value)} placeholder="Teamname" className={inputClass} />
                        <button
                          type="submit"
                          disabled={!newEventTeamName.trim()}
                          className="shrink-0 px-4 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider border bg-[rgba(230,35,142,.2)] text-[#ff9ad4] border-[rgba(230,35,142,.5)] hover:bg-[rgba(230,35,142,.3)] transition-all cursor-pointer disabled:opacity-40"
                        >
                          Hinzufügen
                        </button>
                      </form>
                    )}
                  </div>
                )}

                {selectedEvent.teams.length === 0 ? (
                  <p className="px-3 py-3 text-[11px] text-gray-500 font-sans rounded-xl border border-white/10">
                    Noch keine Teams. Nutze oben „+ Team" (aus der Website kopieren oder neu anlegen) – oder importiere einen Spielplan.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedEvent.teams.map((teamName) => {
                      const roster = eventRosterOf(teamName);
                      const leagueTeam = teams.find((t) => normTeamName(t.name) === normTeamName(teamName));
                      const color = leagueTeam?.logoColor || '#E6238E';
                      const open = openRosterTeam === teamName;
                      return (
                        <div key={teamName} className="rounded-xl border border-white/10 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setOpenRosterTeam(open ? null : teamName)}
                            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left cursor-pointer hover:bg-white/[.03]"
                          >
                            <span className="font-sans font-bold text-white text-sm truncate min-w-0">{teamName}</span>
                            <span className="shrink-0 text-[11px] font-mono text-gray-400">
                              {roster.length} Spieler {open ? '▲' : '▼'}
                            </span>
                          </button>
                          {open && (
                            <div className="px-3 pb-3 pt-2 space-y-2 border-t border-white/[.06]">
                              {/* Team umbenennen (z.B. FOCUS AC -> FOCUS FC, damit Wappen/Kader passen) */}
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const v = (e.currentTarget.elements.namedItem('rename') as HTMLInputElement)?.value ?? '';
                                  renameEventTeam(teamName, v);
                                }}
                                className="flex items-center gap-2"
                              >
                                <input
                                  key={teamName}
                                  name="rename"
                                  defaultValue={teamName}
                                  placeholder="Teamname"
                                  className="flex-1 min-w-0 bg-[#060E0F]/60 border border-white/10 rounded-md px-2 py-1.5 text-white text-xs focus:outline-none focus:border-[#E6238E]"
                                />
                                <button
                                  type="submit"
                                  className="shrink-0 px-3 py-1.5 rounded-md text-[11px] font-bold uppercase tracking-wider border border-white/15 text-gray-300 hover:text-white hover:border-[#E6238E]/50 transition-all cursor-pointer"
                                >
                                  Umbenennen
                                </button>
                              </form>
                              {leagueTeam && (
                                <button
                                  type="button"
                                  onClick={() => prefillRosterFromLeague(teamName)}
                                  className="text-[11px] font-sans font-bold uppercase tracking-wider text-gray-400 hover:text-brand-accent-light transition-colors cursor-pointer"
                                >
                                  Aus Liga-Verein „{leagueTeam.name}" übernehmen
                                </button>
                              )}
                              <RosterEditor roster={roster} teamColor={color} onChange={(next) => setEventRoster(teamName, next)} />
                              <button
                                type="button"
                                onClick={() => removeEventTeam(teamName)}
                                className="text-[11px] font-sans font-bold uppercase tracking-wider text-gray-500 hover:text-rose-400 transition-colors cursor-pointer"
                              >
                                Team aus Testspiel entfernen
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <p className="text-[10px] text-gray-500 font-sans">Änderungen mit „Speichern" unten sichern.</p>
                  </div>
                )}
              </div>

              {/* Spielplan importieren (Text/JSON einfügen -> Paarungen laden) */}
              <div className="rounded-xl border border-[rgba(230,35,142,.25)] bg-[rgba(230,35,142,.05)] p-3">
                <button
                  type="button"
                  onClick={() => setImportOpen((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <span className="text-xs font-mono uppercase tracking-wider text-[#ff9ad4] font-bold">Spielplan importieren</span>
                  <span className="text-[11px] text-gray-400 font-sans">{importOpen ? 'schließen' : 'Text einfügen'}</span>
                </button>
                {importOpen && (
                  <div className="mt-3 space-y-2">
                    <p className="text-[11px] text-gray-400 font-sans leading-relaxed">
                      Fertigen Spielplan-Text (aus dem Chat) hier einfügen und laden. Ersetzt die Spiele dieses Testspiels; Ergebnisse
                      werden geleert. Die Sichtbarkeit bleibt unverändert (nichts geht ungewollt live).
                    </p>
                    <textarea
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                      rows={5}
                      placeholder='{ "title": "…", "teams": […], "matches": [ … ] }'
                      className={`${inputClass} font-mono text-[11px] resize-y`}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={importEventPlan}
                        disabled={!importText.trim()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider border bg-[rgba(230,35,142,.2)] text-[#ff9ad4] border-[rgba(230,35,142,.5)] hover:bg-[rgba(230,35,142,.3)] transition-all cursor-pointer disabled:opacity-40"
                      >
                        Spielplan laden
                      </button>
                      <button
                        type="button"
                        onClick={() => { setImportText(''); setImportOpen(false); }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider border border-white/15 text-gray-300 hover:text-white hover:border-white/30 transition-all cursor-pointer"
                      >
                        Abbrechen
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Ergebnisse / Spielplan */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-xs font-mono text-gray-400 uppercase tracking-wider">Spielplan & Ergebnisse</label>
                  <button
                    type="button"
                    onClick={clearEventResults}
                    className="text-[11px] font-sans font-bold uppercase tracking-wider text-gray-400 hover:text-rose-300 transition-colors cursor-pointer"
                  >
                    Ergebnisse leeren
                  </button>
                </div>
                {selectedEvent.matches.length > 0 && (
                  <div className="mb-2 rounded-xl border border-white/10 bg-white/[.03] p-2.5 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-sans text-gray-300 font-bold">Taktung {GAME_MINUTES} Min + {BREAK_MINUTES} Min Pause</span>
                    <input
                      type="time"
                      value={retimeStart || ([...selectedEvent.matches].sort((a, b) => a.block - b.block)[0]?.start ?? '')}
                      onChange={(e) => setRetimeStart(e.target.value)}
                      aria-label="Start Block 1"
                      className="w-[110px] shrink-0 bg-black/40 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white font-mono"
                    />
                    <button
                      type="button"
                      onClick={retimeEvent}
                      className="px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider border bg-[rgba(230,35,142,.2)] text-[#ff9ad4] border-[rgba(230,35,142,.5)] hover:bg-[rgba(230,35,142,.3)] transition-all cursor-pointer"
                    >
                      Zeiten neu berechnen
                    </button>
                  </div>
                )}
                <div className="rounded-xl border border-white/10 divide-y divide-white/[.06]">
                  {selectedEvent.matches.length === 0 && (
                    <p className="px-3 py-4 text-[11px] text-gray-500 font-sans">
                      Noch keine Spiele hinterlegt. Schick mir den Spielplan (PDF/Excel), dann fülle ich die Paarungen ein.
                    </p>
                  )}
                  {[...selectedEvent.matches]
                    .sort((a, b) => a.block - b.block || a.field - b.field)
                    .map((m) => {
                      return (
                        <div key={m.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                          <span className="shrink-0 w-16 text-[10px] font-mono uppercase tracking-wider leading-tight text-gray-500">
                            B{m.block} · F{m.field}
                            <br />
                            {m.status === 'live' ? (
                              <span className="text-red-400 animate-pulse">● LIVE</span>
                            ) : m.status === 'beendet' ? (
                              <span className="text-emerald-400">Ende</span>
                            ) : (
                              <span className="text-[#ff7ac4]">{m.start}</span>
                            )}
                          </span>
                          <div className="flex-1 min-w-0 flex items-center gap-2">
                            <span className="flex-1 min-w-0 flex items-center justify-end gap-1.5">
                              <span className="font-sans font-semibold text-white truncate">{m.home}</span>
                              <TeamCrest size="xs" {...eventCrestProps(m.home)} />
                            </span>
                            <span className="shrink-0 px-2 font-display font-black text-white tabular-nums">
                              {m.homeScore !== null && m.awayScore !== null ? `${m.homeScore}:${m.awayScore}` : '–:–'}
                            </span>
                            <span className="flex-1 min-w-0 flex items-center justify-start gap-1.5">
                              <TeamCrest size="xs" {...eventCrestProps(m.away)} />
                              <span className="font-sans font-semibold text-white truncate">{m.away}</span>
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setOpenEventMatch(m.id)}
                            className="shrink-0 px-3 py-1.5 rounded-md border border-[#E6238E]/40 text-[#ff9ad4] bg-[rgba(230,35,142,.1)] hover:bg-[rgba(230,35,142,.2)] text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer"
                          >
                            Verwalten
                          </button>
                        </div>
                      );
                    })}
                </div>
                <p className="mt-2 text-[11px] text-gray-500 font-sans">
                  „Verwalten" öffnet das Spiel – dort Ergebnis, Torschützen, Torwart, bester Spieler, Abwesende und
                  Live/Beendet eintragen. Änderungen werden beim Speichern/Schließen sofort gesichert.
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={deleteSelectedEvent}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-red-500/30 text-red-300 hover:bg-red-500/10 hover:border-red-500/50 text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  Testspiel löschen
                </button>
                <div className="flex items-center gap-3">
                  {eventSuccess && (
                    <motion.span
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2"
                    >
                      ✓ Gespeichert!
                    </motion.span>
                  )}
                  <button
                    type="button"
                    onClick={() => saveEventArchive()}
                    className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10"
                  >
                    <Check className="w-4 h-4" />
                    <span>Speichern</span>
                  </button>
                </div>
              </div>
                </>
              ) : (
                <p className="text-xs text-gray-400 font-sans">Kein Testspiel ausgewählt – lege oben ein neues an.</p>
              )}
            </div>
          )}
        </div>

        {/* Verwalten-Popup (wie bei echten Spielen) */}
        {managedMatch && (
          <div
            className="fixed inset-0 z-[100] flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm overflow-y-auto"
            onClick={closeManage}
          >
            <div
              className="relative w-full max-w-lg my-6 rounded-2xl border border-[rgba(230,35,142,.4)] bg-[#0b0f0e] p-5 space-y-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-gray-500">
                    Block {managedMatch.block} · Feld {managedMatch.field} · {managedMatch.start}
                  </div>
                  <h4 className="font-display font-black text-white text-lg leading-tight truncate">
                    {managedMatch.home} <span className="text-gray-600">vs</span> {managedMatch.away}
                  </h4>
                </div>
                <button type="button" onClick={closeManage} className="shrink-0 p-2 text-gray-400 hover:text-white cursor-pointer" title="Speichern & schließen">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Status */}
              <div className="inline-flex rounded-lg border border-white/10 overflow-hidden">
                {(['geplant', 'live', 'beendet'] as const).map((val) => {
                  const cur = (managedMatch.status ?? 'geplant') === val;
                  const lbl = val === 'geplant' ? 'Geplant' : val === 'live' ? 'LIVE' : 'Beendet';
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setMatchStatusSaved(managedMatch.id, val)}
                      className={`px-4 py-2 text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                        cur
                          ? val === 'live'
                            ? 'bg-red-500/25 text-red-300'
                            : val === 'beendet'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-white/10 text-white'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      {val === 'live' && cur && <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-400 mr-1 align-middle animate-pulse" />}
                      {lbl}
                    </button>
                  );
                })}
              </div>

              {/* Ergebnis */}
              <div>
                <span className="block text-[10px] font-mono uppercase tracking-wider text-gray-400 mb-1.5">Ergebnis</span>
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-right text-sm font-sans font-semibold text-white truncate">{managedMatch.home}</span>
                  <input
                    type="number"
                    min={0}
                    value={managedMatch.homeScore ?? ''}
                    onChange={(e) => setEventScore(managedMatch.id, 'home', e.target.value)}
                    className="w-12 bg-[#060E0F]/80 border border-white/10 rounded-md px-1 py-2 text-white text-center text-lg font-display font-black focus:outline-none focus:border-[#E6238E]"
                  />
                  <span className="text-gray-600">:</span>
                  <input
                    type="number"
                    min={0}
                    value={managedMatch.awayScore ?? ''}
                    onChange={(e) => setEventScore(managedMatch.id, 'away', e.target.value)}
                    className="w-12 bg-[#060E0F]/80 border border-white/10 rounded-md px-1 py-2 text-white text-center text-lg font-display font-black focus:outline-none focus:border-[#E6238E]"
                  />
                  <span className="flex-1 text-left text-sm font-sans font-semibold text-white truncate">{managedMatch.away}</span>
                </div>
              </div>

              {/* Torschützen – Felder entstehen automatisch aus dem Ergebnis */}
              {([
                ['home', managedMatch.home, managedMatch.homeScore] as const,
                ['away', managedMatch.away, managedMatch.awayScore] as const,
              ]).map(([side, team, score]) => {
                const count = score ?? 0;
                if (count === 0) return null;
                return (
                  <div key={side}>
                    <span className="block text-[10px] font-mono uppercase tracking-wider text-gray-400 mb-1.5">Tore · {team}</span>
                    <div className="space-y-1.5">
                      {Array.from({ length: count }).map((_, i) => {
                        const s = scorerAt(managedMatch, team, i);
                        return (
                          <div key={i} className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] gap-1.5 items-center">
                            <span className="text-xs w-4 text-center">⚽</span>
                            {rosterField(team, s.player, (v) => setScorerAt(managedMatch.id, team, i, { player: v }), 'Torschütze')}
                            {rosterField(team, s.assist ?? '', (v) => setScorerAt(managedMatch.id, team, i, { assist: v }), 'Vorlage', s.player)}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {/* Bester Spieler & Torwart */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="block text-[10px] font-mono uppercase tracking-wider text-gray-400 mb-1.5">Bester Spieler</span>
                  <div className="space-y-1.5">
                    {[managedMatch.home, managedMatch.away].map((team) => (
                      <div key={team}>
                        <span className="block text-[9px] font-sans text-gray-500 mb-0.5 truncate">{team}</span>
                        {rosterField(team, getAward(managedMatch, 'bestPlayers', team), (v) => setAward(managedMatch.id, 'bestPlayers', team, v), 'kein')}
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="block text-[10px] font-mono uppercase tracking-wider text-gray-400 mb-1.5">Torwart (für „zu null")</span>
                  <div className="space-y-1.5">
                    {[managedMatch.home, managedMatch.away].map((team) => (
                      <div key={team}>
                        <span className="block text-[9px] font-sans text-gray-500 mb-0.5 truncate">{team}</span>
                        {rosterField(team, getAward(managedMatch, 'goalkeepers', team), (v) => setAward(managedMatch.id, 'goalkeepers', team, v), 'kein')}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Abwesende Spieler */}
              <div>
                <span className="block text-[10px] font-mono uppercase tracking-wider text-gray-400 mb-1.5">Abwesende Spieler</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[managedMatch.home, managedMatch.away].map((team) => {
                    const roster = rosterOf(team);
                    return (
                      <div key={team} className="rounded-lg border border-white/10 p-2.5">
                        <div className="text-[11px] font-sans font-bold text-gray-300 mb-1.5 truncate">{team}</div>
                        {roster.length === 0 ? (
                          <p className="text-[10px] text-gray-600 font-sans">Kein Kader hinterlegt.</p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {roster.map((p) => {
                              const absent = isAbsent(managedMatch, team, p.name);
                              return (
                                <button
                                  key={p.name}
                                  type="button"
                                  onClick={() => toggleAbsent(managedMatch.id, team, p.name)}
                                  className={`px-2 py-1 rounded-md text-[11px] font-sans border transition-colors cursor-pointer ${
                                    absent
                                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300 line-through'
                                      : 'bg-[#060E0F]/60 border-white/10 text-gray-300 hover:text-white hover:border-white/25'
                                  }`}
                                >
                                  {p.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => resetEventMatch(managedMatch.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-white/15 text-gray-300 hover:text-rose-300 hover:border-rose-500/40 text-[11px] font-bold uppercase tracking-wider transition-all cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Zurücksetzen
                </button>
                <button
                  type="button"
                  onClick={closeManage}
                  className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10"
                >
                  <Check className="w-4 h-4" />
                  <span>Speichern &amp; schließen</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </AccordionSection>

      {/* Saison verwalten (nur Super-Admin) */}
      {canManageSeason && (
      <AccordionSection
        id="season"
        category="liga" order={9}
        title="Demo-Modus"
        subtitle="Zufalls-Kopie zum Vorstellen (echte Saison bleibt unberührt)"
        icon={<CalendarPlus className="w-5 h-5" />}
      >
        <div>
          <p className="text-xs text-gray-400 font-sans leading-relaxed max-w-2xl mb-6">
            Neue Saisons legst du jetzt unter <strong className="text-white">„Season 2 vorbereiten (Entwurf)"</strong> an –
            versteckt, mit Team-Übernahme und späterem Veröffentlichen. Der alte Sofort-Live-Knopf wurde entfernt.
          </p>
          {/* Demo-Modus: komplette Zufalls-Kopie zum Vorstellen */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="max-w-2xl">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-block w-2.5 h-2.5 rounded-full ${demoActive ? 'bg-hl-green animate-pulse' : 'bg-hl-faint'}`}
                />
                <span className="text-sm font-bold text-white font-sans uppercase tracking-wider">
                  Demo-Modus {demoActive ? 'aktiv' : 'aus'}
                </span>
              </div>
              <p className="text-xs text-gray-400 font-sans leading-relaxed mt-2">
                Erstellt eine komplette Kopie (Teams, Kader, eigene Saison) und füllt alles per Zufall —
                Ergebnisse, Torschützen, Statistiken und Tabelle. Ideal zum Vorstellen. Die echte Saison bleibt
                unberührt; beim Deaktivieren wird die Demo restlos entfernt.
              </p>
            </div>
            <button
              type="button"
              disabled={isTogglingDemo}
              onClick={async () => {
                if (!demoActive && !window.confirm('Demo aktivieren? Es wird eine komplette Zufalls-Kopie erstellt. Die echte Saison bleibt unberührt.')) return;
                if (demoActive && !window.confirm('Demo deaktivieren und alle Demo-Daten entfernen? Die echte Saison kommt zurück.')) return;
                setIsTogglingDemo(true);
                try {
                  await onToggleDemo();
                } finally {
                  setIsTogglingDemo(false);
                }
              }}
              className={`shrink-0 px-5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed ${
                demoActive
                  ? 'bg-[rgba(255,84,66,.15)] border border-[rgba(255,84,66,.35)] text-hl-red-soft hover:bg-[rgba(255,84,66,.25)]'
                  : 'bg-hl-green/90 hover:bg-hl-green text-[#062018]'
              }`}
            >
              {isTogglingDemo
                ? demoActive
                  ? 'Deaktiviere...'
                  : 'Erstelle Demo...'
                : demoActive
                ? 'Demo deaktivieren'
                : 'Demo aktivieren'}
            </button>
          </div>
        </div>
      </AccordionSection>
      )}
    </>
  );
}
