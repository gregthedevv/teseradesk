// Offline checks for OAuth 2.0 sign-in: the token is renewed when it runs out, each refresh token is used once,
// the newest one is kept, and a new one put in the settings takes over. Run: node test-oauth2.mjs
import assert from 'node:assert/strict';
const out = (...a) => console.log('ok -', ...a);
Object.assign(process.env, { X_CLIENT_ID: 'cid', X_CLIENT_SECRET: 'csec', X_ACCESS_TOKEN: 'a0', X_REFRESH_TOKEN: 'r0' });
for (const k of ['X_ACCESS_SECRET', 'X_BEARER_TOKEN', 'UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL']) delete process.env[k];

let valid = new Set(['a0']), liveRefresh = new Set(['r0', 'n0']), n = 0, seen = [];
globalThis.fetch = async (url, o = {}) => {
  const u = String(url), J = (v, s = 200) => new Response(JSON.stringify(v), { status: s, headers: { 'content-type': 'application/json' } });
  if (u.endsWith('/2/oauth2/token')) {
    assert.equal(o.headers.authorization, 'Basic ' + Buffer.from('cid:csec').toString('base64'));
    const p = new URLSearchParams(String(o.body)), rt = p.get('refresh_token');
    assert.equal(p.get('grant_type'), 'refresh_token');
    if (!liveRefresh.has(rt)) return J({ error: 'invalid_request', error_description: 'Value passed for the token was invalid.' }, 400);
    liveRefresh.delete(rt); n++; // single use
    liveRefresh.add('r' + n); valid.add('a' + n);
    return J({ token_type: 'bearer', expires_in: 7200, access_token: 'a' + n, refresh_token: 'r' + n, scope: 'tweet.read tweet.write users.read offline.access' });
  }
  const auth = o.headers?.authorization || '';
  seen.push(auth);
  if (!valid.has(auth.replace('Bearer ', '')) && auth !== 'Bearer app') return J({ title: 'Unauthorized' }, 401);
  if (u.includes('/2/users/me')) return J({ data: { id: '1', username: 'TesseraBot' } });
  if (u.endsWith('/2/tweets')) return J({ data: { id: '55' } });
  if (u.includes('/mentions')) return J({ data: [] });
  throw new Error('unexpected ' + u);
};
const X = await import('./x.mjs'), S = await import('./store.mjs');
assert.equal(X.mode(), 'oauth2'); assert.deepEqual(X.missing(), []);
assert.equal((await X.me()).username, 'TesseraBot'); assert.equal(n, 0);
out('the token from the settings is used first');
valid.delete('a0'); // it runs out
await X.post('hello');
assert.equal(n, 1); assert.equal(await S.get('tb:x2:refresh'), 'r1'); assert.equal(seen.at(-1), 'Bearer a1');
out('an expired token is renewed and the request goes through');
valid.delete('a1'); // runs out again: the stored r1 must be used, because r0 is spent
await X.post('again'); assert.equal(n, 2); assert.equal(seen.at(-1), 'Bearer a2');
out('the newest refresh token is the one used next');
process.env.X_REFRESH_TOKEN = 'n0'; valid.delete('a2'); // the owner made a new token in the console
await X.post('fresh'); assert.equal(n, 3); assert.equal(seen.at(-1), 'Bearer a3'); assert.equal(await S.get('tb:x2:seed'), 'n0');
out('a new refresh token in the settings takes over');
process.env.X_BEARER_TOKEN = 'app';
await X.mentions('1'); assert.equal(seen.at(-1), 'Bearer app');
await X.post('user'); assert.equal(seen.at(-1), 'Bearer a3');
out('reads use the app token, posts use the bot account');
liveRefresh.clear(); valid.delete('a3');
await assert.rejects(() => X.post('x'), /Make a new token in the X Developer Console/);
out('when renewal is impossible, the error says what to do');
console.log('\nall OAuth 2.0 checks passed');
