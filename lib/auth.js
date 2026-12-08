// Tessera Desk — sign-in helper.
//   GET  /api/auth → { googleClientId } so the page knows whether Google sign-in is set up
//   POST /api/auth { credential } → checks a Google ID token with Google and returns the basic profile
//   POST /api/auth { address, message, signature } → checks that the wallet signed the sign-in message
// Nothing is stored on the server: there is no user database and no session cookie.

import { recoverPersonal } from './eth.js';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const hits = new Map(); // ip → [timestamps]
function limited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 10;
}

export async function handleAuth(request, ip = 'anon') {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  if (request.method === 'GET') return json(200, { googleClientId: clientId || null });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (limited(ip)) return json(429, { error: 'rate_limited' });

  let body = {};
  try { body = (await request.json()) || {}; } catch { /* bad body */ }
  if (body.signature) return wallet(request, body);

  if (!clientId) return json(503, { error: 'google_not_configured' });
  const credential = String(body.credential || '');
  if (!credential || credential.length > 4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(credential)) return json(400, { error: 'bad_request' });

  let info;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential), { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return json(401, { error: 'invalid_token' });
    info = await r.json();
  } catch { return json(502, { error: 'google_unreachable' }); }

  const issuerOk = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  const fresh = Number(info.exp) * 1000 > Date.now();
  if (info.aud !== clientId || !issuerOk || !fresh || String(info.email_verified) !== 'true' || !info.email) return json(401, { error: 'invalid_token' });

  return json(200, { user: { email: String(info.email).slice(0, 200), name: String(info.name || '').slice(0, 120) } });
}

/* ---------- wallet: the message must name this site, this address and a recent time, and be signed by that address ---------- */
function wallet(request, body) {
  const address = String(body.address || ''), message = String(body.message || ''), signature = String(body.signature || '');
  if (!/^0x[0-9a-fA-F]{40}$/.test(address) || message.length > 600) return json(400, { error: 'bad_request' });
  const host = (request.headers.get('host') || '').toLowerCase();
  const lines = message.split('\n');
  const addr = (lines.find((l) => l.startsWith('Address: ')) || '').slice(9);
  const time = Date.parse((lines.find((l) => l.startsWith('Time: ')) || '').slice(6));
  if (!host || lines[0] !== host + ' wants you to sign in with your wallet') return json(401, { error: 'wrong_site' });
  if (addr.toLowerCase() !== address.toLowerCase()) return json(401, { error: 'invalid_signature' });
  if (!Number.isFinite(time) || Math.abs(Date.now() - time) > 10 * 60_000) return json(401, { error: 'expired' });
  let signer = null;
  try { signer = recoverPersonal(message, signature); } catch { /* malformed */ }
  if (!signer || signer !== address.toLowerCase()) return json(401, { error: 'invalid_signature' });
  return json(200, { user: { address } });
}
