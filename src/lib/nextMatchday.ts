import type { CountdownConfig, Match } from '../types';

const DAY_NAMES = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const STALE_AFTER_MS = 6 * 60 * 60 * 1000; // am Spielabend selbst bleibt „Anpfiff" stehen

// Ist der im Backoffice gepflegte Countdown längst abgelaufen, zählt die
// Startseite von selbst zum nächsten geplanten Spieltag. Sobald im Backoffice
// wieder ein Termin in der Zukunft steht, gilt der. Die alte Ticket-Taste
// gehört zum alten Termin und fällt deshalb weg.
export function withNextMatchday(cfg: CountdownConfig, matches: Match[], now = Date.now()): CountdownConfig {
  const target = new Date(cfg.target).getTime();
  if (!cfg.active || (Number.isFinite(target) && now - target < STALE_AFTER_MS)) return cfg;
  const next = matches
    .filter((m) => m.status === 'geplant' && m.date && m.time)
    .map((m) => ({ m, at: new Date(`${m.date.slice(0, 10)}T${m.time.slice(0, 5)}`) }))
    .filter((x) => x.at.getTime() > now)
    .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  if (!next) return cfg;
  const { m, at } = next;
  const minutes = at.getMinutes() ? `:${String(at.getMinutes()).padStart(2, '0')}` : '';
  return {
    active: true,
    target: `${m.date.slice(0, 10)}T${m.time.slice(0, 5)}`,
    title: `${m.matchday}. Spieltag`,
    kicker: `${DAY_NAMES[at.getDay()]} ${at.getDate()}. ${MONTHS[at.getMonth()]} | ${at.getHours()}${minutes} Uhr`,
    gold: false,
    ctaLabel: '',
    ctaTicketKey: '',
  };
}
