import type { ActionKey, ScoringConfig } from '../types';
import { ACTION_META } from './scoring';

// ===========================================================================
// Öffentliche Statistik-Sprache (Maik, 31.12.2026): Auf der Website gibt es bei
// Einzelwerten nur ZWEI Farben – Grün = positiv, Rot = negativ. Und es stehen
// ausgeschriebene Namen da, nie die Kürzel aus dem Tracking Center
// („Dribbling +", „Zweikampf −"). ACTION_META bleibt für das Tracking Center.
// ===========================================================================

export const STAT_GOOD = '#43E5A0'; // Sieg-Grün
export const STAT_BAD = '#FF5442'; // Signal-Rot

// [Einzahl, Mehrzahl]
const PUBLIC_LABELS: Record<ActionKey, [string, string]> = {
  pass_ok: ['Angekommener Pass', 'Angekommene Pässe'],
  pass_fail: ['Fehlpass', 'Fehlpässe'],
  key_pass: ['Schlüsselpass', 'Schlüsselpässe'],
  assist: ['Vorlage', 'Vorlagen'],
  shot_on: ['Schuss aufs Tor', 'Schüsse aufs Tor'],
  shot_miss: ['Schuss daneben', 'Schüsse daneben'],
  shot_blocked_off: ['Eigener Schuss geblockt', 'Eigene Schüsse geblockt'],
  goal: ['Tor', 'Tore'],
  goal_header: ['Kopfballtor', 'Kopfballtore'],
  dribble_won: ['Erfolgreiches Dribbling', 'Erfolgreiche Dribblings'],
  dribble_lost: ['Misslungenes Dribbling', 'Misslungene Dribblings'],
  duel_won: ['Gewonnener Zweikampf', 'Gewonnene Zweikämpfe'],
  duel_lost: ['Verlorener Zweikampf', 'Verlorene Zweikämpfe'],
  interception: ['Balleroberung', 'Balleroberungen'],
  shot_blocked_def: ['Gegnerischer Schuss geblockt', 'Gegnerische Schüsse geblockt'],
  turnover: ['Ballverlust', 'Ballverluste'],
  own_goal: ['Eigentor', 'Eigentore'],
  penalty_goal: ['Strafstoßtor', 'Strafstoßtore'],
  foul: ['Foul begangen', 'Fouls begangen'],
  fouled: ['Gefoult worden', 'Gefoult worden'],
  save: ['Parade', 'Paraden'],
  save_top: ['Glanzparade', 'Glanzparaden'],
  gk_goal_against: ['Gegentor', 'Gegentore'],
  gk_position_save: ['Standparade', 'Standparaden'],
  penalty_save: ['Gehaltener Elfmeter', 'Gehaltene Elfmeter'],
};

const SIGN = new Map(ACTION_META.map((a) => [a.key, a.sign]));

export function publicActionLabel(key: ActionKey, count: number): string {
  return PUBLIC_LABELS[key][count === 1 ? 0 : 1];
}

// Alles mit Minus-Vorzeichen ist rot, alles andere grün (auch das Strafstoßtor).
export function publicActionColor(key: ActionKey): string {
  return SIGN.get(key) === -1 ? STAT_BAD : STAT_GOOD;
}

// Jeder startet mit der Grundnote (6,0): ab da grün, darunter rot. Verglichen
// wird der angezeigte (gerundete) Wert, damit „6.0" nie rot erscheint.
export function publicNoteColor(note: number, cfg: ScoringConfig): string {
  return Math.round(note * 10) / 10 >= cfg.rating.base ? STAT_GOOD : STAT_BAD;
}
