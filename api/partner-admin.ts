import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSession, hasPermission } from './_lib/auth.js';
import { readPartnerZahlen } from './_lib/partnerZahlen.js';

// /partner-admin war bis 01.01.2027 die Testseite der neuen Partnerseite, nur für Admins.
// Die Seite ist seitdem öffentlich unter /partner (public/partner.html). Hier bleibt:
//  GET /partner-admin                  -> Weiterleitung auf /partner (vercel.json leitet hierher)
//  GET /api/partner-admin?d=zahlen     -> die Zahlen der Seite als JSON, mit der Herkunft des
//                                         Instagram-Stands. Nur für Admins mit dem Bereich „Partner".
// Die öffentliche Seite holt ihre Zahlen über /api/signup?action=partner-zahlen (api/_lib/partners.ts).

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Cookie, Authorization');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }

  if (req.query.d === undefined) {
    res.setHeader('Location', '/partner');
    return res.status(302).end();
  }
  if (req.query.d !== 'zahlen') return res.status(404).end();

  let allowed = false;
  let loggedIn = false;
  try {
    const session = await getSession(req);
    loggedIn = !!session;
    allowed = hasPermission(session, 'partners');
  } catch {
    allowed = false; // im Zweifel: kein Zugang
  }
  if (!allowed) return res.status(loggedIn ? 403 : 401).end();

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    return res.status(200).send(JSON.stringify(await readPartnerZahlen()));
  } catch (err) {
    console.error('partner-admin zahlen:', err);
    return res.status(503).send('{"error":"Zahlen gerade nicht verfügbar"}');
  }
}
