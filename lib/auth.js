// Tessera Desk — sign-in helper.
//   GET  /api/auth → { googleClientId } so the page knows whether Google sign-in is set up
//   POST /api/auth { credential } → checks a Google ID token with Google and returns the basic profile
// Nothing is stored on the server: there is no user database and no session cookie.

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
  if (!clientId) return json(503, { error: 'google_not_configured' });
  if (limited(ip)) return json(429, { error: 'rate_limited' });

  let credential = '';
  try { credential = String((await request.json()).credential || ''); } catch { /* bad body */ }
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
