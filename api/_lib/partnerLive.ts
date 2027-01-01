import { sql } from './db.js';

// Zahlen der Partnerseiten (/partner, /partner-neu, Testseite /partner-admin), die sich selbst
// aktuell halten. Die im Backoffice von Hand eingetragenen Kennzahlen bleiben der Rückfall:
//  - Besuche auf der Website: bei jedem Abruf aus der eigenen Besucherzählung (letzte 90 Tage).
//  - Aufrufe auf Instagram (letzte 90 Tage): der zuletzt gemeldete Stand aus dem Settings-Eintrag
//    'partner_ig'. Er kommt entweder von der Instagram-Anbindung der Website (partnerZahlen.ts)
//    oder wird über POST /api/signup?action=admin-partner-ig gemeldet (täglicher Abgleich).
//    Ist der Stand älter als drei Tage, steht sein Datum dabei, statt „in den letzten 90 Tagen"
//    zu behaupten. So ist die Angabe auch dann richtig, wenn einmal keine frischen Daten kommen.

export type Abfrage = (text: TemplateStringsArray, ...werte: unknown[]) => Promise<Record<string, unknown>[]>;
const db = sql as unknown as Abfrage;

export interface IgStand {
  aufrufe: number;
  plus: boolean; // Mindestwert („240.000+"), solange die Quelle noch keine vollen 90 Tage abdeckt
  at: number; // Zeitpunkt der Meldung (ms)
  quelle: string; // 'instagram' | 'metricool'
}

const FRISCH_MS = 72 * 3600 * 1000;
export const berlinTag = (d: Date): string => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' });

export async function readIgStand(q: Abfrage = db): Promise<IgStand | null> {
  const rows = await q`SELECT value FROM settings WHERE key = 'partner_ig'`;
  const v = (rows[0]?.value ?? null) as Partial<IgStand> | null;
  const aufrufe = Math.round(Number(v?.aufrufe));
  const at = Number(v?.at);
  if (!(aufrufe > 0) || !(at > 0)) return null;
  return { aufrufe, plus: v?.plus === true, at, quelle: typeof v?.quelle === 'string' ? v.quelle.slice(0, 20) : '' };
}

export async function writeIgStand(stand: IgStand, q: Abfrage = db): Promise<void> {
  await q`INSERT INTO settings (key, value) VALUES ('partner_ig', ${JSON.stringify(stand)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

// Wie der Stand angezeigt wird: frisch als „in den letzten 90 Tagen", sonst mit seinem Datum.
export function igAnzeige(stand: IgStand, jetzt: Date = new Date()): { frisch: boolean; am: string; sub: string } {
  const frisch = jetzt.getTime() - stand.at < FRISCH_MS;
  const am = berlinTag(new Date(stand.at));
  const [j, m, t] = am.split('-');
  return { frisch, am, sub: frisch ? 'in den letzten 90 Tagen' : `in 90 Tagen, Stand ${t}.${m}.${j}` };
}

// Besuche der letzten 90 Tage (je Besucher höchstens einer pro Tag), wie „visits90" im Backoffice.
export async function besuche90(q: Abfrage = db): Promise<number> {
  const rows = await q`SELECT count(*)::int AS n FROM visits WHERE day > (now() AT TIME ZONE 'Europe/Berlin')::date - 90`;
  const n = Number(rows[0]?.n);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

interface Kennzahl {
  value: number;
  suffix: string;
  label: string;
  sub: string;
}

// Setzt in die Kennzahlen der Partnerseite die aktuellen Werte ein. Erkannt werden die beiden
// Kennzahlen an ihrem Namen („Instagram", „Website"); alles andere bleibt, wie es eingetragen ist.
// Klappt ein Teil nicht, bleibt dafür der eingetragene Wert stehen.
export async function liveKennzahlen<T extends Kennzahl>(stats: T[], q: Abfrage = db, jetzt: Date = new Date()): Promise<T[]> {
  const [ig, besuche] = await Promise.all([
    readIgStand(q).catch(() => null),
    besuche90(q).catch(() => 0),
  ]);
  return stats.map((s) => {
    if (ig && /instagram/i.test(s.label)) return { ...s, value: ig.aufrufe, suffix: ig.plus ? '+' : '', sub: igAnzeige(ig, jetzt).sub };
    if (besuche > 0 && /website/i.test(s.label)) return { ...s, value: besuche, suffix: '', sub: 'in den letzten 90 Tagen' };
    return s;
  });
}
