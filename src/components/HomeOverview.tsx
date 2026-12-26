import { useEffect, useMemo, useState } from 'react';
import { usePolling } from '../lib/usePolling';
import { motion } from 'motion/react';
import { Lightbulb, Clock, ChevronRight, CheckSquare, Square, Sparkles, Plus, Globe, Ticket as TicketIcon, Instagram, Play, Heart, MessageCircle, Loader2, RefreshCw } from 'lucide-react';
import type { Task, Idea, TeamMember, Ticket, TicketPriority } from '../types';
import { fetchAllTasks, fetchIdeas, fetchTeam, fetchTickets, memberMap, updateTask, fetchVisitStats, fetchInstagramReels, type VisitStats, type IgReelsResult } from '../lib/collab';

// Große Zahlen kompakt: 1234 → 1,2k · 1200000 → 1,2 Mio.
function compact(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '–';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.', ',') + ' Mio.';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace('.', ',') + 'k';
  return String(n);
}
import { useHeroStats, bumpHeroStats } from '../lib/heroes';
import { useHeroBurst } from './HeroCelebration';
import Avatar from './Avatar';
import InstagramPanel from './InstagramPanel';
import { VideoStatsCard } from './VideoStats';

// „Start" – die Übersicht der Team-App: Begrüßung, Wochenstreifen und ALLES was
// ansteht (Termine + eigene Aufgaben + Ideen) an EINEM Ort, damit man nicht
// ständig zwischen den Tabs wechseln muss. Bewusst mit ruhigen, smoothen
// Einblend-Animationen.

const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function mondayOf(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
const TODAY = ymd(new Date());
const isEvent = (t: Task) => t.type !== 'aufgabe';
const isTodo = (t: Task) => t.type !== 'termin';
function taskEnd(t: Task): string {
  return t.endDate && t.dueDate && t.endDate > t.dueDate ? t.endDate : (t.dueDate ?? '');
}

// Sanfte, gestaffelte Einblendung.
const container = { hidden: {}, show: { transition: { staggerChildren: 0.06, delayChildren: 0.04 } } };
const item = { hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { type: 'spring' as const, stiffness: 320, damping: 30 } } };

export default function HomeOverview({
  currentUserId,
  userName,
  onOpenTask,
  onOpenTicket,
  onOpenDay,
  onGoTab,
  onNewTask,
}: {
  currentUserId: string;
  userName: string;
  onOpenTask: (taskId: string) => void;
  onOpenTicket: (ticketId: string) => void;
  onOpenDay: (dateStr: string) => void;
  onGoTab: (tab: 'chats' | 'aufgaben' | 'kalender' | 'ideen' | 'tickets') => void;
  onNewTask: () => void;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [visits, setVisits] = useState<VisitStats | null>(null);
  const [ig, setIg] = useState<IgReelsResult | null>(null);
  const [igStatus, setIgStatus] = useState<'loading' | 'ok' | 'error'>('loading');
  const [showIg, setShowIg] = useState(false);
  const { total: heroes, month: heroMonth } = useHeroStats();
  const heroBurst = useHeroBurst();
  const MONTH_GOAL = 20; // Monatsziel: so viele Heroes im Monat sammeln
  const goalPct = Math.min(100, Math.round((heroMonth / MONTH_GOAL) * 100));
  const members = useMemo(() => memberMap(team), [team]);

  const load = () => {
    fetchAllTasks().then(setTasks).catch(() => {});
    fetchIdeas().then(setIdeas).catch(() => {});
    fetchTickets().then(setTickets).catch(() => {});
  };

  // Instagram-Kennzahlen laden. Der Endpunkt ruft viele Instagram-Graph-Calls
  // auf und ist entsprechend langsam – auf langsameren Handy-Verbindungen (v.a.
  // iPhone/Safari) kann ein einzelner Abruf mal scheitern. Deshalb: einmal
  // automatisch nachfassen und den Status merken, damit die Kachel NIE stumm
  // verschwindet (sonst wirkt es, als sähen manche die Zahlen gar nicht).
  const loadIg = async () => {
    setIgStatus('loading');
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await fetchInstagramReels(30, true); // Leicht-Modus: schnell & stabil
        setIg(data);
        setIgStatus('ok');
        return;
      } catch {
        if (attempt === 0) await new Promise((r) => setTimeout(r, 2000));
      }
    }
    setIgStatus('error');
  };

  // Mir zugewiesene, noch offene Tickets – nach Dringlichkeit, dann Aktualität.
  const myTickets = useMemo(() => {
    const RANK: Record<TicketPriority, number> = { dringend: 0, hoch: 1, mittel: 2, niedrig: 3 };
    return tickets
      .filter((t) => t.assignedTo === currentUserId && t.status !== 'erledigt' && t.status !== 'abgelehnt')
      .sort((a, b) => (RANK[a.priority] - RANK[b.priority]) || b.updatedAt.localeCompare(a.updatedAt));
  }, [tickets, currentUserId]);
  useEffect(() => {
    load();
    fetchTeam().then(setTeam).catch(() => {});
    loadIg();
  }, []);
  // Besucherzahlen alle 2 min nachladen – nur im sichtbaren Tab (usePolling).
  usePolling(() => fetchVisitStats().then(setVisits).catch(() => {}), 120_000);

  const involvesMe = (t: Task) => t.createdBy === currentUserId || t.assignees.some((a) => a.userId === currentUserId);

  // Wochenstreifen (Mo–So dieser Woche) mit Zählern je Tag.
  const week = useMemo(() => {
    const mon = mondayOf(new Date());
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(mon, i);
      const key = ymd(d);
      const termine = tasks.filter((t) => isEvent(t) && t.dueDate && t.dueDate <= key && key <= taskEnd(t)).length;
      const aufgaben = tasks.filter((t) => isTodo(t) && involvesMe(t) && t.status !== 'erledigt' && t.dueDate === key).length;
      return { key, d, termine, aufgaben, isToday: key === TODAY };
    });
  }, [tasks, currentUserId]); // eslint-disable-line react-hooks/exhaustive-deps

  // „Als Nächstes": kommende Termine + meine offenen Aufgaben mit Frist, gemischt.
  const upcoming = useMemo(() => {
    const items: { t: Task; kind: 'termin' | 'aufgabe'; date: string }[] = [];
    for (const t of tasks) {
      if (isEvent(t) && t.dueDate && taskEnd(t) >= TODAY) items.push({ t, kind: 'termin', date: t.dueDate });
      else if (isTodo(t) && involvesMe(t) && t.status !== 'erledigt' && t.dueDate && t.dueDate >= TODAY)
        items.push({ t, kind: 'aufgabe', date: t.dueDate });
    }
    return items
      .sort((a, b) => a.date.localeCompare(b.date) || (a.t.startTime ?? '').localeCompare(b.t.startTime ?? ''))
      .slice(0, 8);
  }, [tasks, currentUserId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Überfällige eigene Aufgaben.
  const overdue = useMemo(
    () => tasks.filter((t) => isTodo(t) && involvesMe(t) && t.status !== 'erledigt' && t.dueDate && t.dueDate < TODAY),
    [tasks, currentUserId] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const ideenUnread = useMemo(() => ideas.filter((i) => (i.unread ?? 0) > 0), [ideas]);
  const now = new Date();
  const greeting = now.getHours() < 11 ? 'Guten Morgen' : now.getHours() < 18 ? 'Hallo' : 'Guten Abend';

  const dayLabel = (dateStr: string) => {
    if (dateStr === TODAY) return 'Heute';
    if (dateStr === ymd(addDays(new Date(), 1))) return 'Morgen';
    const d = new Date(`${dateStr}T00:00:00`);
    return `${WD[(d.getDay() + 6) % 7]}, ${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
  };

  const quickDone = async (t: Task) => {
    // Frisch abgehakt & ich bin zugewiesen? → Hero-Belohnung sofort feiern
    // (identisch zur Aufgaben-Seite). Server vergibt die Heroes ohnehin; hier
    // die sofortige Animation + Zähler-Bump als direktes Feedback.
    if (t.status !== 'erledigt' && (t.assignees ?? []).some((a) => a.userId === currentUserId)) {
      const reason = t.type === 'termin' ? 'Termin abgeschlossen' : t.type === 'beides' ? 'Erledigt ✓' : 'Aufgabe erledigt';
      heroBurst.burst({ reason });
      bumpHeroStats();
    }
    setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, status: 'erledigt' } : x)));
    try { await updateTask(t.id, { status: 'erledigt' }); } catch { load(); }
  };

  return (
    <div className="h-full overflow-y-auto px-3 py-4">
      <motion.div variants={container} initial="hidden" animate="show" className="max-w-2xl mx-auto space-y-3.5">
        {/* Begrüßung inkl. Hero-Punktestand & Monatsziel (alles oben, wo der Name steht) */}
        <motion.div variants={item} className="relative overflow-hidden rounded-3xl p-5 text-white" style={{ background: 'linear-gradient(135deg, #0C7A70 0%, #12A594 45%, #6D5DE6 120%)' }}>
          <div className="absolute -right-8 -top-10 w-40 h-40 rounded-full" style={{ background: 'radial-gradient(circle, rgba(255,255,255,.25), transparent 70%)' }} />
          <div className="relative flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-sans font-semibold opacity-90">{greeting},</div>
              <div className="font-display font-black text-2xl leading-tight truncate">{userName || 'Team'} 👋</div>
              <div className="text-[12px] font-sans opacity-85 mt-1">
                {now.getDate()}. {MONTHS[now.getMonth()]} · {upcoming.filter((u) => u.date === TODAY).length} heute
              </div>
            </div>
            <div className="shrink-0 flex flex-col items-end gap-1">
              <div className="flex items-center gap-1.5 px-3 py-2 rounded-2xl font-display font-black text-lg" style={{ background: 'rgba(255,255,255,.18)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.3)' }}>
                <span style={{ fontSize: 18 }}>⚡</span>
                <span className="tabular-nums">{heroes}</span>
              </div>
              <span className="text-[10px] font-sans font-bold uppercase tracking-wider opacity-80">Heroes</span>
            </div>
          </div>
          {/* Monatsziel-Fortschritt direkt hier oben */}
          <div className="relative mt-4">
            <div className="flex items-center justify-between text-[11px] font-sans font-bold mb-1.5">
              <span className="uppercase tracking-wider opacity-85">Monatsziel</span>
              <span className="tabular-nums opacity-95">{heroMonth} / {MONTH_GOAL}</span>
            </div>
            <div className="h-2.5 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,.22)' }}>
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${goalPct}%` }}
                transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                className="h-full rounded-full"
                style={{ background: 'linear-gradient(90deg, #FFFFFF, #FFF2C2)', boxShadow: '0 0 12px rgba(255,255,255,.55)' }}
              />
            </div>
            {heroMonth >= MONTH_GOAL && (
              <div className="mt-1.5 text-[11px] font-sans font-semibold opacity-90">🏆 Monatsziel geknackt – stark!</div>
            )}
          </div>
        </motion.div>

        {/* Meine Tickets: das dringendste/aktuellste zuerst, Rest per Knopf */}
        {myTickets.length > 0 && (() => {
          const PRIO_COLOR: Record<TicketPriority, string> = { dringend: '#FF5442', hoch: '#E9C46A', mittel: '#38BDF8', niedrig: '#7E877F' };
          const PRIO_LABEL: Record<TicketPriority, string> = { dringend: 'Dringend', hoch: 'Hoch', mittel: 'Mittel', niedrig: 'Niedrig' };
          const top = myTickets[0];
          return (
            <motion.div variants={item}>
              <div className="flex items-center justify-between px-1 mb-2">
                <span className="text-xs font-mono uppercase tracking-wider text-hl-dim flex items-center gap-1.5"><TicketIcon className="w-3.5 h-3.5 text-brand-accent-light" /> Deine Tickets</span>
                <span className="text-[11px] font-mono text-hl-dim tabular-nums">{myTickets.length}</span>
              </div>
              <button
                onClick={() => onOpenTicket(top.id)}
                className="w-full text-left hl-card hl-tint rounded-[22px] p-3.5 flex items-center gap-3 cursor-pointer"
                style={{ ['--tint' as string]: PRIO_COLOR[top.priority] }}
              >
                <span className="hl-tint-chip w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center"><TicketIcon className="w-5 h-5" strokeWidth={2.4} /></span>
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-sans font-semibold text-white leading-snug truncate">{top.title}</div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="hl-tint-pill px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider">{PRIO_LABEL[top.priority]}</span>
                    <span className="text-[11px] text-hl-dim font-sans">Dir zugewiesen</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-hl-mute shrink-0" />
              </button>
              {myTickets.length > 1 && (
                <button onClick={() => onGoTab('tickets')} className="mt-2 w-full hl-card rounded-2xl py-2.5 flex items-center justify-center gap-1.5 text-[12px] font-sans font-bold text-brand-accent-light cursor-pointer active:scale-[.99] transition-transform">
                  +{myTickets.length - 1} weitere{myTickets.length - 1 === 1 ? 's' : ''} Ticket{myTickets.length - 1 === 1 ? '' : 's'} <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </motion.div>
          );
        })()}

        {/* Wochenstreifen */}
        <motion.div variants={item} className="hl-card p-3 rounded-3xl">
          <div className="flex items-center justify-between px-1 mb-2">
            <span className="text-xs font-mono uppercase tracking-wider text-hl-dim">Diese Woche</span>
            <button onClick={() => onGoTab('kalender')} className="text-[11px] font-bold uppercase tracking-wider text-brand-accent-light hover:opacity-80 cursor-pointer flex items-center gap-0.5">
              Kalender <ChevronRight className="w-3 h-3" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {week.map((w) => (
              <button
                key={w.key}
                onClick={() => onOpenDay(w.key)}
                className={`flex flex-col items-center gap-1 py-2 rounded-2xl cursor-pointer transition-transform active:scale-90 ${w.isToday ? 'text-white' : 'text-hl-soft hover:bg-white/5'}`}
                style={w.isToday ? { background: 'linear-gradient(135deg,#0C7A70,#12A594)' } : undefined}
              >
                <span className="text-[10px] font-mono uppercase">{WD[(w.d.getDay() + 6) % 7]}</span>
                <span className={`text-[15px] font-display font-black leading-none ${w.isToday ? 'text-white' : 'text-white'}`}>{w.d.getDate()}</span>
                <span className="flex items-center gap-0.5 h-1.5">
                  {w.termine > 0 && <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#22DFC9' }} />}
                  {w.aufgaben > 0 && <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#E9C46A' }} />}
                </span>
              </button>
            ))}
          </div>
        </motion.div>

        {/* Überfällig */}
        {overdue.length > 0 && (
          <motion.div variants={item} className="hl-card p-3.5 rounded-3xl border" style={{ borderColor: 'rgba(255,133,120,.35)' }}>
            <div className="text-[11px] font-mono uppercase tracking-wider mb-2 flex items-center gap-1.5" style={{ color: '#FF8578' }}>
              <Clock className="w-3.5 h-3.5" /> Überfällig · {overdue.length}
            </div>
            <div className="space-y-1.5">
              {overdue.slice(0, 4).map((t) => (
                <div key={t.id} onClick={() => onOpenTask(t.id)} className="flex items-center gap-2.5 rounded-xl hl-surf-soft px-2.5 py-2 cursor-pointer active:scale-[.99] transition-transform">
                  <button onClick={(e) => { e.stopPropagation(); quickDone(t); }} className="shrink-0 cursor-pointer"><Square className="w-5 h-5 text-hl-mute" /></button>
                  <span className="flex-1 min-w-0 text-sm text-white truncate">{t.title}</span>
                  <span className="text-[10px] font-mono shrink-0" style={{ color: '#FF8578' }}>{dayLabel(t.dueDate!)}</span>
                </div>
              ))}
            </div>
          </motion.div>
        )}

        {/* Als Nächstes */}
        <motion.div variants={item}>
          <div className="flex items-center justify-between px-1 mb-2">
            <span className="text-xs font-mono uppercase tracking-wider text-hl-dim flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-brand-accent-light" /> Was ansteht</span>
            <button onClick={onNewTask} className="text-[11px] font-bold uppercase tracking-wider text-brand-accent-light hover:opacity-80 cursor-pointer flex items-center gap-0.5"><Plus className="w-3.5 h-3.5" /> Neu</button>
          </div>
          {upcoming.length === 0 ? (
            <div className="hl-card rounded-3xl p-6 text-center">
              <CheckSquare className="w-8 h-8 mx-auto text-hl-faint mb-2" />
              <p className="text-sm text-hl-mute">Nichts Anstehendes – alles im Griff! 🎉</p>
            </div>
          ) : (
            <div className="space-y-2">
              {upcoming.map((u) => {
                const t = u.t;
                const termin = u.kind === 'termin';
                return (
                  <motion.button
                    key={t.id + u.kind}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => onOpenTask(t.id)}
                    className="w-full text-left hl-card hl-tint rounded-[20px] p-3.5 flex items-center gap-3 cursor-pointer"
                    style={{ ['--tint' as string]: termin ? '#3B9EFF' : '#8B7CFF' }}
                  >
                    {!termin && (
                      <button onClick={(e) => { e.stopPropagation(); quickDone(t); }} className="shrink-0 cursor-pointer" title="Erledigt">
                        <Square className="w-5 h-5 text-hl-mute" />
                      </button>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-sans text-white leading-snug truncate">{t.title}</div>
                      <div className="text-[10px] font-mono text-hl-dim mt-0.5 flex items-center gap-1.5">
                        <span className={u.date === TODAY ? 'text-brand-accent-light' : ''}>{dayLabel(u.date)}</span>
                        {t.startTime && <><span>·</span><span>{t.startTime}{t.endTime ? `–${t.endTime}` : ''}</span></>}
                        <span>·</span>
                        <span>{termin ? 'Termin' : 'Aufgabe'}</span>
                      </div>
                    </div>
                    {t.assignees.length > 0 && (
                      <div className="flex -space-x-1.5 shrink-0">
                        {t.assignees.slice(0, 3).map((a) => (
                          <span key={a.userId} className="hl-avatar-ring inline-flex rounded-full"><Avatar name={a.userName} url={members.get(a.userId)?.avatarUrl} size={22} /></span>
                        ))}
                      </div>
                    )}
                  </motion.button>
                );
              })}
            </div>
          )}
        </motion.div>

        {/* Ideen mit neuen Beiträgen */}
        {ideenUnread.length > 0 && (
          <motion.div variants={item}>
            <div className="flex items-center justify-between px-1 mb-2">
              <span className="text-xs font-mono uppercase tracking-wider text-hl-dim flex items-center gap-1.5"><Lightbulb className="w-3.5 h-3.5 text-brand-accent-light" /> Neues in Ideen</span>
              <button onClick={() => onGoTab('ideen')} className="text-[11px] font-bold uppercase tracking-wider text-brand-accent-light hover:opacity-80 cursor-pointer flex items-center gap-0.5">Alle <ChevronRight className="w-3 h-3" /></button>
            </div>
            <div className="space-y-2">
              {ideenUnread.slice(0, 3).map((i) => (
                <motion.button key={i.id} whileTap={{ scale: 0.98 }} onClick={() => onGoTab('ideen')} className="w-full text-left hl-card hl-tint rounded-[20px] p-3.5 flex items-center gap-3 cursor-pointer" style={{ ['--tint' as string]: '#F2A93B' }}>
                  <span className="hl-tint-chip w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"><Lightbulb className="w-5 h-5" strokeWidth={2.4} /></span>
                  <span className="flex-1 min-w-0 text-sm font-semibold text-white truncate">{i.title}</span>
                  <span className="min-w-[20px] h-5 px-1.5 inline-flex items-center justify-center rounded-full bg-[#E6238E] text-white text-[11px] font-bold tabular-nums shrink-0">{i.unread! > 99 ? '99+' : i.unread}</span>
                </motion.button>
              ))}
            </div>
          </motion.div>
        )}

        {/* Instagram – lädt noch (v.a. auf langsamen Handy-Verbindungen dauert der
            Abruf ein paar Sekunden). Statt einer stumm fehlenden Kachel eine
            klare „lädt"-Kachel, damit auch iPhone-Nutzer sehen, dass da was kommt. */}
        {igStatus === 'loading' && !ig?.configured && (
          <motion.div variants={item} className="hl-card rounded-3xl p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-mono uppercase tracking-wider text-hl-dim flex items-center gap-1.5">
                <Instagram className="w-3.5 h-3.5 text-brand-accent-light" /> Instagram
              </span>
              <Loader2 className="w-3.5 h-3.5 animate-spin text-hl-mute" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((i) => <div key={i} className="rounded-2xl h-[52px] hl-surf-0 animate-pulse" />)}
            </div>
          </motion.div>
        )}

        {/* Instagram – Abruf gescheitert: nicht verschwinden lassen, sondern
            „erneut versuchen" anbieten (Netz-Aussetzer auf dem Handy). */}
        {igStatus === 'error' && !ig?.configured && (
          <motion.div variants={item} className="hl-card rounded-3xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono uppercase tracking-wider text-hl-dim flex items-center gap-1.5">
                <Instagram className="w-3.5 h-3.5 text-brand-accent-light" /> Instagram
              </span>
            </div>
            <p className="text-[13px] text-hl-mute mb-3">Instagram-Zahlen konnten gerade nicht geladen werden.</p>
            <button onClick={loadIg} className="w-full hl-card rounded-2xl py-2.5 flex items-center justify-center gap-1.5 text-[12px] font-sans font-bold text-brand-accent-light cursor-pointer active:scale-[.99] transition-transform">
              <RefreshCw className="w-3.5 h-3.5" /> Erneut versuchen
            </button>
          </motion.div>
        )}

        {/* Instagram: Kernzahlen + Mini-Verlauf + aktuellstes Reel + „Mehr" */}
        {ig?.configured && (() => {
          const latest = ig.items[0];
          const dd = ig.daily ?? [];
          return (
            <motion.div variants={item} className="hl-card rounded-3xl p-4 overflow-hidden">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-mono uppercase tracking-wider text-hl-dim flex items-center gap-1.5">
                  <Instagram className="w-3.5 h-3.5 text-brand-accent-light" /> Instagram
                </span>
                <button onClick={() => setShowIg(true)} className="text-[11px] font-bold uppercase tracking-wider text-brand-accent-light hover:opacity-80 cursor-pointer flex items-center gap-0.5">
                  Mehr <ChevronRight className="w-3 h-3" />
                </button>
              </div>

              {ig.error && (
                <div className="mb-3 text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2 break-words">
                  Instagram: {ig.error}
                </div>
              )}

              {/* Kernzahlen */}
              <div className="grid grid-cols-3 gap-2">
                {([
                  { label: 'Aufrufe · 30 T.', value: compact(ig.totalViews30) },
                  { label: 'Follower', value: compact(ig.followers ?? null) },
                  { label: 'Neu · 30 T.', value: ig.newFollowers30 != null ? '+' + compact(ig.newFollowers30) : '–' },
                ]).map((s) => (
                  <div key={s.label} className="rounded-2xl px-2 py-2.5 text-center hl-surf-0">
                    <div className="font-display font-black text-xl tabular-nums text-hl-text leading-none">{s.value}</div>
                    <div className="text-[10px] font-sans font-bold uppercase tracking-wide text-hl-dim mt-1">{s.label}</div>
                  </div>
                ))}
              </div>

              {/* Mini-Verlauf (letzte 14 Tage) mit kleiner Zahl je Balken */}
              {dd.length > 1 && (() => {
                const last = dd.slice(-14);
                const lmax = Math.max(1, ...last.map((d) => d.value));
                return (
                  <div className="flex items-end gap-1 mt-3">
                    {last.map((d) => (
                      <div key={d.day} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={`${d.day}: ${d.value}`}>
                        <div className="w-full flex items-end h-9">
                          <div className="w-full rounded-t-sm min-h-[2px]"
                            style={{ height: `${Math.max(6, (d.value / lmax) * 100)}%`, background: 'linear-gradient(180deg, #E83E8C, rgba(232,62,140,.35))' }} />
                        </div>
                        <span className="text-[7px] font-mono text-hl-faint tabular-nums leading-none">{compact(d.value)}</span>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* Aktuellstes Reel */}
              {latest && (
                <a
                  href={latest.permalink || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 flex items-center gap-3 rounded-2xl p-2 hl-surf-0 active:scale-[.99] transition-transform"
                >
                  <span className="relative shrink-0 rounded-xl overflow-hidden bg-black/20" style={{ width: 46, height: 60 }}>
                    {latest.thumbnail ? <img src={latest.thumbnail} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" /> : <span className="absolute inset-0 flex items-center justify-center text-hl-faint"><Instagram className="w-5 h-5" /></span>}
                    {latest.type === 'reel' && <span className="absolute top-1 right-1 text-white"><Play className="w-3 h-3 fill-current" /></span>}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-brand-accent-light mb-0.5">Neuester Post</div>
                    <div className="text-[13px] font-sans text-hl-text leading-snug line-clamp-2 break-words">{latest.caption || (latest.type === 'reel' ? 'Reel' : 'Beitrag')}</div>
                    <div className="flex items-center gap-3 mt-1 text-[11px] text-hl-mute font-sans tabular-nums">
                      {latest.views != null && <span className="flex items-center gap-1"><Play className="w-3 h-3 fill-current" /> {compact(latest.views)}</span>}
                      {latest.likes != null && <span className="flex items-center gap-1"><Heart className="w-3 h-3" /> {compact(latest.likes)}</span>}
                      {latest.comments != null && <span className="flex items-center gap-1"><MessageCircle className="w-3 h-3" /> {compact(latest.comments)}</span>}
                    </div>
                  </div>
                </a>
              )}
            </motion.div>
          );
        })()}

        {/* Spiel-Videos: Aufrufe und Wiedergabe aus Bunny */}
        <VideoStatsCard variants={item} />

        {/* Website-Besucher (anonyme Zählung, rollierende Fenster) – ganz unten */}
        {visits && (
          <motion.div variants={item} className="hl-card rounded-3xl p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-mono uppercase tracking-wider text-hl-dim flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-brand-accent-light" /> Website
              </span>
              <span className="flex items-center gap-1.5 text-[12px] font-sans font-bold text-hl-green">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-hl-green opacity-60" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-hl-green" />
                </span>
                {visits.online} live
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {([
                { label: '7 Tage', value: visits.perWeek },
                { label: '14 Tage', value: visits.perFortnight },
                { label: '30 Tage', value: visits.perMonth },
              ] as const).map((s) => (
                <div key={s.label} className="rounded-2xl px-2 py-2.5 text-center hl-surf-0">
                  <div className="font-display font-black text-xl tabular-nums text-hl-text leading-none">{s.value.toLocaleString('de-DE')}</div>
                  <div className="text-[10px] font-sans font-bold uppercase tracking-wide text-hl-dim mt-1">{s.label}</div>
                </div>
              ))}
            </div>
            {/* 14-Tage-Verlauf: Balken + kleine Zahl je Tag darunter */}
            {visits.daily.length > 1 && (() => {
              const max = Math.max(1, ...visits.daily.map((d) => d.count));
              return (
                <div className="flex items-end gap-1 mt-3">
                  {visits.daily.map((d) => (
                    <div key={d.day} className="flex-1 flex flex-col items-center gap-1" title={`${d.day}: ${d.count}`}>
                      <div className="w-full flex items-end h-10">
                        <div className="w-full rounded-t-sm min-h-[2px]"
                          style={{ height: `${Math.max(6, (d.count / max) * 100)}%`, background: 'linear-gradient(180deg, var(--section), color-mix(in srgb, var(--section) 55%, transparent))' }} />
                      </div>
                      <span className="text-[8px] font-mono text-hl-faint tabular-nums leading-none">{d.count}</span>
                    </div>
                  ))}
                </div>
              );
            })()}
            <div className="text-[10px] font-sans text-hl-faint mt-2">Eindeutige Besucher · rollierend</div>
          </motion.div>
        )}

      </motion.div>

      {/* Hero-Feier beim Abhaken direkt auf der Startseite */}
      {heroBurst.node}

      {/* Volles Instagram-Dashboard (In-App-Vollbild) */}
      {showIg && ig && <InstagramPanel data={ig} onClose={() => setShowIg(false)} />}
    </div>
  );
}
