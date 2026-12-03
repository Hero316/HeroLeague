// Speicher (Vercel Blob) aufräumen.
//
// Hintergrund: Uploads (Galerie-Fotos, Logos, Spielerbilder, Chat-Anhänge …)
// liegen als Dateien im Blob-Speicher; in der Datenbank steht nur der Link.
// Wird ein Foto/Ordner gelöscht, verschwand bisher nur der Link – die Datei
// blieb liegen und belegte weiter Speicher.
//
// Sicherheitsprinzip: Eine Datei gilt nur dann als „unbenutzt", wenn ihr Pfad
// in KEINER Tabelle der Datenbank mehr vorkommt (jede Zeile wird als Text
// durchsucht – so kann keine Stelle vergessen werden). Zusätzlich:
//  • nur Dateien, die älter als 24 h sind (gerade hochgeladen, aber noch nicht
//    gespeichert = sonst würde man sie mitten im Hochladen löschen),
//  • gelöscht wird nur in der LIVE-Umgebung: Staging/Preview haben evtl. eine
//    andere Datenbank, teilen sich aber denselben Speicher – dort könnten Bilder
//    „unbenutzt" aussehen, die live gebraucht werden.
import { del, list } from '@vercel/blob';
import { sql } from './db.js';

const MIN_AGE_MS = 24 * 60 * 60 * 1000;

export const canDeleteBlobs = () => process.env.VERCEL_ENV === 'production' && !!process.env.BLOB_READ_WRITE_TOKEN;

export interface StoredBlob {
  url: string;
  pathname: string;
  size: number;
  uploadedAt: string;
}

// Pfad eines Blob-Links (ohne Host, ohne ?download=1), dekodiert.
const BLOB_HOST = /^https?:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i;
export function blobPath(url: string): string | null {
  if (!BLOB_HOST.test(url)) return null;
  const raw = url.replace(BLOB_HOST, '').split(/[?#]/)[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function listAllBlobs(): Promise<StoredBlob[]> {
  const out: StoredBlob[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 200; page++) {
    const r = await list({ cursor, limit: 1000 });
    for (const b of r.blobs) out.push({ url: b.url, pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt).toISOString() });
    if (!r.hasMore || !r.cursor) break;
    cursor = r.cursor;
  }
  return out;
}

// Alle Blob-Pfade, die irgendwo in der Datenbank vorkommen (jede Tabelle, jede
// Zeile als Text). Roh und dekodiert, damit %20 & Co. sicher übereinstimmen.
export async function referencedBlobPaths(): Promise<Set<string>> {
  const tables = (await sql`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`) as { table_name: string }[];
  const found = new Set<string>();
  const pattern = '[a-z0-9-]+\\.public\\.blob\\.vercel-storage\\.com/([^"\\s\\\\?#,)<>]+)';
  const one = async (name: string) => {
    const ident = `"${name.replace(/"/g, '""')}"`;
    const rows = (await sql.query(
      `SELECT DISTINCT m[1] AS p FROM ${ident} AS x, regexp_matches(x::text, $1, 'gi') AS m`,
      [pattern]
    )) as { p: string }[];
    for (const r of rows) {
      found.add(r.p);
      try {
        found.add(decodeURIComponent(r.p));
      } catch {
        /* kaputte Kodierung – roh reicht */
      }
    }
  };
  // In kleinen Gruppen parallel – schnell, ohne die Datenbank zu fluten.
  const names = tables.map((t) => t.table_name);
  for (let i = 0; i < names.length; i += 6) await Promise.all(names.slice(i, i + 6).map(one));
  return found;
}

const isOld = (b: StoredBlob, now: number) => now - new Date(b.uploadedAt).getTime() >= MIN_AGE_MS;

export interface StorageScan {
  total: { files: number; bytes: number };
  used: { files: number; bytes: number };
  orphans: StoredBlob[]; // unbenutzt UND älter als 24 h → löschbar
  recent: { files: number; bytes: number }; // unbenutzt, aber jünger als 24 h (bleibt sicherheitshalber)
  canDelete: boolean;
  env: string;
}

export async function scanStorage(): Promise<StorageScan> {
  const [blobs, refs] = await Promise.all([listAllBlobs(), referencedBlobPaths()]);
  const now = Date.now();
  const sum = (l: StoredBlob[]) => ({ files: l.length, bytes: l.reduce((s, b) => s + b.size, 0) });
  const unused = blobs.filter((b) => !refs.has(b.pathname));
  const orphans = unused.filter((b) => isOld(b, now)).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  return {
    total: sum(blobs),
    used: sum(blobs.filter((b) => refs.has(b.pathname))),
    orphans,
    recent: sum(unused.filter((b) => !isOld(b, now))),
    canDelete: canDeleteBlobs(),
    env: process.env.VERCEL_ENV || 'local',
  };
}

// Löscht NUR Dateien, die (a) der Nutzer in der Übersicht bestätigt hat UND
// (b) bei einer frischen Prüfung jetzt immer noch unbenutzt und alt genug sind.
export async function deleteConfirmedOrphans(confirmedUrls: string[]): Promise<{ files: number; bytes: number }> {
  if (!canDeleteBlobs()) throw new Error('Löschen ist nur auf der Live-Seite möglich.');
  const wanted = new Set(confirmedUrls);
  const scan = await scanStorage();
  const doomed = scan.orphans.filter((b) => wanted.has(b.url));
  for (let i = 0; i < doomed.length; i += 100) await del(doomed.slice(i, i + 100).map((b) => b.url));
  return { files: doomed.length, bytes: doomed.reduce((s, b) => s + b.size, 0) };
}

// Nach dem Entfernen von Links (z. B. Galerie-Foto/-Ordner gelöscht): die
// Dateien gleich mitlöschen – aber nur, wenn sie nirgends mehr benutzt werden.
// Fehler hier dürfen das Speichern nie verhindern.
export async function deleteIfUnreferenced(urls: string[]): Promise<number> {
  if (!canDeleteBlobs()) return 0;
  const candidates = [...new Set(urls)].filter((u) => blobPath(u) !== null);
  if (candidates.length === 0) return 0;
  try {
    const refs = await referencedBlobPaths();
    const doomed = candidates.filter((u) => {
      const p = blobPath(u)!;
      return !refs.has(p) && !refs.has(encodeURI(p));
    });
    for (let i = 0; i < doomed.length; i += 100) await del(doomed.slice(i, i + 100));
    return doomed.length;
  } catch (err) {
    console.error('Blob-Aufräumen nach dem Löschen fehlgeschlagen:', err);
    return 0;
  }
}
