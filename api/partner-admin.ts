import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSession, hasPermission } from './_lib/auth.js';
import { PAGE_HTML, PAGE_IMAGES } from './_lib/partnerAdminPage.js';

// Testseite /partner-admin: Entwurf der neuen Partnerseite, NUR für das Backoffice-Team.
//  GET /partner-admin                  -> die Seite (vercel.json leitet hierher)
//  GET /api/partner-admin?f=<bild>     -> ein Bild der Seite
// Geprüft wird hier auf dem Server, bei JEDEM Abruf (Seite und Bilder): angemeldet UND
// Bereich „Partner" freigegeben (Super-Admin immer). Ohne das gibt es weder Seite noch Bild.
// Die öffentliche Seite /partner bleibt davon unberührt. Das Formular der Testseite sendet nichts.
// Wieder entfernen: diese Datei, api/_lib/partnerAdminPage.ts und den Rewrite in vercel.json löschen.

function hintPage(title: string, text: string, login: boolean): string {
  const button = login
    ? '<a href="/admin">Zum Backoffice</a>'
    : '';
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>${title} · HERO League</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#24104F">
<style>
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:#24104F;color:#fff;font:400 17px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:26rem;padding:calc(env(safe-area-inset-top) + 2rem) 1.5rem calc(env(safe-area-inset-bottom) + 2rem)}
h1{margin:0 0 .75rem;font-size:1.75rem;line-height:1.15}
p{margin:0;color:#CFC3EC}
a{display:inline-flex;align-items:center;min-height:52px;margin-top:1.75rem;padding:0 1.5rem;border-radius:12px;background:#C6FF3A;color:#160733;font-weight:700;text-decoration:none}
a:focus-visible{outline:3px solid #fff;outline-offset:3px}
</style>
</head>
<body><main><h1>${title}</h1><p>${text}</p>${button}</main></body>
</html>`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Nie in Suchmaschinen, nie in einem geteilten Zwischenspeicher.
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Cookie, Authorization');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }

  const raw = req.query.f;
  const wantsImage = raw !== undefined;
  const file = typeof raw === 'string' ? raw : '';

  let allowed = false;
  let loggedIn = false;
  try {
    const session = await getSession(req);
    loggedIn = !!session;
    allowed = hasPermission(session, 'partners');
  } catch {
    allowed = false; // im Zweifel: kein Zugang
  }

  if (!allowed) {
    const status = loggedIn ? 403 : 401;
    if (wantsImage) return res.status(status).end();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(status).send(
      loggedIn
        ? hintPage('Kein Zugriff', 'Diese Testseite ist für Admins mit dem Bereich Partner. Ein Super-Admin kann ihn in der Benutzerverwaltung freigeben.', false)
        : hintPage('Nur für Admins', 'Diese Testseite ist nur für das HERO-Team. Melde dich im Backoffice an und öffne den Link danach noch einmal.', true),
    );
  }

  if (wantsImage) {
    const data = Object.prototype.hasOwnProperty.call(PAGE_IMAGES, file) ? PAGE_IMAGES[file] : undefined;
    if (!data) return res.status(404).end();
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.status(200).send(Buffer.from(data, 'base64'));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(PAGE_HTML);
}
