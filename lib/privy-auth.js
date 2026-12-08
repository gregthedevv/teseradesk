// Tessera Desk — checks that a request comes from someone signed in through Privy.
// The page sends the Privy access token as "Authorization: Bearer <token>". The token is a JWT signed by Privy
// (ES256). It is verified here with Privy's public keys for this app; no secret is needed and nothing is stored.
// Env: PRIVY_APP_ID (defaults to this site's app), PRIVY_JWKS_URL (optional override, used by tests).

const APP_ID = (process.env.PRIVY_APP_ID || 'cmxevlxmj00gz0glg20mkkads').trim();
const JWKS_URL = () => (process.env.PRIVY_JWKS_URL || `https://auth.privy.io/api/v1/apps/${APP_ID}/jwks.json`).trim();

let cache = { at: 0, keys: [] };
async function keys(force){
  if (!force && cache.keys.length && Date.now() - cache.at < 3_600_000) return cache.keys;
  const r = await fetch(JWKS_URL(), { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('jwks_' + r.status);
  const j = await r.json();
  const list = (j.keys || []).filter((k) => k.kty === 'EC' && k.crv === 'P-256');
  if (!list.length) throw new Error('jwks_empty');
  cache = { at: Date.now(), keys: list };
  return list;
}

const b64 = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

async function check(parts, jwk){
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64(parts[2]), Buffer.from(parts[0] + '.' + parts[1]));
}

// Returns { ok: true, user } for a valid token; { ok: false, reason } otherwise.
// reason "unavailable" means Privy's keys could not be loaded, which is our problem and not the visitor's.
export async function verifyUser(request){
  const m = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get('authorization') || '');
  if (!m) return { ok: false, reason: 'missing' };
  const parts = m[1].split('.');
  let head, claims;
  try { head = JSON.parse(b64(parts[0]).toString('utf8')); claims = JSON.parse(b64(parts[1]).toString('utf8')); } catch { return { ok: false, reason: 'malformed' }; }
  if (head.alg !== 'ES256' || b64(parts[2]).length !== 64) return { ok: false, reason: 'malformed' };
  const now = Date.now() / 1000;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== 'privy.io' || !aud.includes(APP_ID) || !(claims.exp > now) || typeof claims.sub !== 'string' || !claims.sub) return { ok: false, reason: 'invalid' };
  let list;
  try { list = await keys(false); } catch { return { ok: false, reason: 'unavailable' }; }
  let pick = list.filter((k) => !head.kid || k.kid === head.kid);
  if (!pick.length) { // Privy may have rotated its keys since they were cached
    try { list = await keys(true); } catch { return { ok: false, reason: 'unavailable' }; }
    pick = list.filter((k) => !head.kid || k.kid === head.kid);
  }
  for (const k of pick) {
    try { if (await check(parts, k)) return { ok: true, user: claims.sub }; } catch { /* try the next key */ }
  }
  return { ok: false, reason: 'invalid' };
}
