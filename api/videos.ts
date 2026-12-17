import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from './_lib/db.js';
import { getSession, requireSuperadmin } from './_lib/auth.js';
import { badRequest } from './_lib/validate.js';

// Spiel-Videos (Bunny Stream): Zuordnung Spiel-ID → Bunny-Video.
// Alles liegt in EINEM settings-Eintrag (key 'match-videos') – keine Schema-Änderung.
// Sichtbarkeit: Solange `public` false ist, liefert GET die Videos NUR an
// Super-Admins aus; alle anderen bekommen `video: null` (nichts sickert durch).
//
// GET  /api/videos?matchId=…   → { video, public }
// GET  /api/videos             → ganze Liste (nur Super-Admins)
// POST /api/videos             → { matchId, libraryId, videoId, quality? } setzen,
//                                 { matchId, quality } nur die Qualität eines bestehenden Eintrags setzen,
//                                 { matchId, remove: true } entfernen,
//                                 { public: true|false } Sichtbarkeit,
//                                 { cdnHost: 'vz-….b-cdn.net' } Bunny-CDN für den Download (nur Super-Admins)

// quality: Auflösung der Originaldatei (Download-Knopf zeigt sie an), z. B. „4K“ oder „1080p“.
type Quality = '4K' | '1440p' | '1080p' | '720p';
type MatchVideo = { libraryId: string; videoId: string; addedAt: string; quality?: Quality };
type Store = { public: boolean; cdnHost: string; items: Record<string, MatchVideo> };

const KEY = 'match-videos';
const LIBRARY_ID = /^\d{1,12}$/;
const VIDEO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MATCH_ID = /^[\w.:-]{1,120}$/;
const CDN_HOST = /^vz-[a-z0-9-]{3,40}\.b-cdn\.net$/;
const QUALITIES: readonly Quality[] = ['4K', '1440p', '1080p', '720p'];

function toQuality(v: unknown): Quality | undefined {
  return typeof v === 'string' && (QUALITIES as readonly string[]).includes(v) ? (v as Quality) : undefined;
}

function toStore(raw: unknown): Store {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Store>;
  const items: Record<string, MatchVideo> = {};
  if (r.items && typeof r.items === 'object') {
    for (const [id, v] of Object.entries(r.items)) {
      if (!MATCH_ID.test(id) || !v || typeof v !== 'object') continue;
      const { libraryId, videoId, addedAt, quality } = v as Partial<MatchVideo>;
      if (typeof libraryId === 'string' && LIBRARY_ID.test(libraryId) && typeof videoId === 'string' && VIDEO_ID.test(videoId)) {
        const q = toQuality(quality);
        items[id] = { libraryId, videoId, addedAt: typeof addedAt === 'string' ? addedAt : '', ...(q ? { quality: q } : {}) };
      }
    }
  }
  const cdnHost = typeof r.cdnHost === 'string' && CDN_HOST.test(r.cdnHost) ? r.cdnHost : '';
  return { public: r.public === true, cdnHost, items };
}

async function readStore(): Promise<Store> {
  const rows = await sql`SELECT value FROM settings WHERE key = ${KEY}`;
  return toStore(rows[0]?.value);
}

async function writeStore(store: Store): Promise<void> {
  await sql`
    INSERT INTO settings (key, value) VALUES (${KEY}, ${JSON.stringify(store)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `;
}

const save = requireSuperadmin(async (req: VercelRequest, res: VercelResponse) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const store = await readStore();

  if (b.matchId === undefined && (typeof b.public === 'boolean' || typeof b.cdnHost === 'string')) {
    if (typeof b.cdnHost === 'string') {
      const host = b.cdnHost.trim().toLowerCase();
      if (host && !CDN_HOST.test(host)) return badRequest(res, 'Ungültiger Bunny-CDN-Host.');
      store.cdnHost = host;
    }
    if (typeof b.public === 'boolean') store.public = b.public;
    await writeStore(store);
    return res.json(store);
  }

  const matchId = typeof b.matchId === 'string' ? b.matchId.trim() : '';
  if (!MATCH_ID.test(matchId)) return badRequest(res, 'Ungültige Spiel-ID.');

  if (b.remove === true) {
    delete store.items[matchId];
    await writeStore(store);
    return res.json(store);
  }

  let quality: Quality | undefined;
  if (b.quality !== undefined && b.quality !== null && b.quality !== '') {
    quality = toQuality(b.quality);
    if (!quality) return badRequest(res, `Ungültige Qualität (erlaubt: ${QUALITIES.join(', ')}).`);
  }

  // Nur die Qualität eines bestehenden Eintrags setzen.
  if (b.videoId === undefined && b.libraryId === undefined) {
    const existing = store.items[matchId];
    if (!existing) return badRequest(res, 'Für dieses Spiel ist noch kein Video hinterlegt.');
    if (!quality) return badRequest(res, 'Qualität fehlt.');
    store.items[matchId] = { ...existing, quality };
    await writeStore(store);
    return res.json(store);
  }

  const libraryId = String(b.libraryId ?? '').trim();
  const videoId = String(b.videoId ?? '').trim();
  if (!LIBRARY_ID.test(libraryId)) return badRequest(res, 'Ungültige Bunny-Bibliothek.');
  if (!VIDEO_ID.test(videoId)) return badRequest(res, 'Ungültige Bunny-Video-ID.');

  store.items[matchId] = { libraryId, videoId, addedAt: new Date().toISOString(), ...(quality ? { quality } : {}) };
  await writeStore(store);
  return res.json(store);
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      const store = await readStore();
      const session = await getSession(req);
      const isSuperadmin = session?.role === 'superadmin';
      const matchId = typeof req.query.matchId === 'string' ? req.query.matchId : '';

      if (!matchId) {
        if (!isSuperadmin) return res.status(403).json({ error: 'Keine Berechtigung für diese Aktion.' });
        return res.json(store);
      }
      const item = store.public || isSuperadmin ? store.items[matchId] ?? null : null;
      const video = item
        ? { libraryId: item.libraryId, videoId: item.videoId, cdnHost: store.cdnHost, quality: item.quality ?? null }
        : null;
      return res.json({ video, public: store.public });
    }
    if (req.method === 'POST') return save(req, res);
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Methode nicht erlaubt' });
  } catch (err) {
    console.error('videos', err);
    return res.status(500).json({ error: 'Serverfehler' });
  }
}
