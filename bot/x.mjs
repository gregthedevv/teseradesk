// The X API, signed as the @tesseradesk account (OAuth 1.0a user context). No libraries: Node's own crypto and fetch.
// Env: X_API_KEY, X_API_SECRET (the app's consumer keys), X_ACCESS_TOKEN, X_ACCESS_SECRET (for @tesseradesk).
import crypto from 'node:crypto';

const API = 'https://api.x.com';
export const reads = { posts: 0, users: 0 }; // what this run has been billed for reading

// RFC 3986 percent-encoding, as OAuth requires
export const enc = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function oauthHeader(method, url, params, keys, nonce = crypto.randomBytes(16).toString('hex'), ts = Math.floor(Date.now() / 1000)){
  const o = { oauth_consumer_key: keys.key, oauth_nonce: nonce, oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(ts), oauth_token: keys.token, oauth_version: '1.0' };
  const all = { ...params, ...o };
  const base = [method.toUpperCase(), enc(url), enc(Object.keys(all).sort().map((k) => enc(k) + '=' + enc(all[k])).join('&'))].join('&');
  o.oauth_signature = crypto.createHmac('sha1', enc(keys.secret) + '&' + enc(keys.tokenSecret)).update(base).digest('base64');
  return 'OAuth ' + Object.keys(o).sort().map((k) => enc(k) + '="' + enc(o[k]) + '"').join(', ');
}

function keys(){
  const k = { key: process.env.X_API_KEY, secret: process.env.X_API_SECRET, token: process.env.X_ACCESS_TOKEN, tokenSecret: process.env.X_ACCESS_SECRET };
  for (const [n, v] of Object.entries(k)) if (!v || !v.trim()) throw new Error('missing X credential: ' + n);
  return Object.fromEntries(Object.entries(k).map(([n, v]) => [n, v.trim()]));
}

async function call(method, path, query = {}, body = null){
  const url = API + path, q = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const qs = Object.keys(q).length ? '?' + Object.entries(q).map(([k, v]) => enc(k) + '=' + enc(v)).join('&') : '';
  const r = await fetch(url + qs, {
    method,
    headers: { authorization: oauthHeader(method, url, q, keys()), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`x_${r.status}: ${(j.detail || j.title || JSON.stringify(j.errors || j)).toString().slice(0, 200)}`);
    e.status = r.status; e.reset = Number(r.headers.get('x-rate-limit-reset')) || 0;
    throw e;
  }
  if (Array.isArray(j.data) && method === 'GET') reads.posts += j.data.length;
  return j;
}

export async function me(){ return (await call('GET', '/2/users/me')).data; }

// Mentions of the account, newest first. No user expansions: each user returned would be billed.
export async function mentions(userId, sinceId){
  const j = await call('GET', `/2/users/${userId}/mentions`, { since_id: sinceId, max_results: 20, 'tweet.fields': 'author_id,created_at,conversation_id,referenced_tweets' });
  return j.data || [];
}

export async function listPosts(listId, max = 15){
  const j = await call('GET', `/2/lists/${listId}/tweets`, { max_results: max, 'tweet.fields': 'author_id,created_at' });
  return j.data || [];
}

export async function users(ids){
  if (!ids.length) return [];
  const j = await call('GET', '/2/users', { ids: ids.slice(0, 100).join(',') });
  reads.users += (j.data || []).length;
  return j.data || [];
}

export async function post(text, replyTo){
  const j = await call('POST', '/2/tweets', {}, replyTo ? { text, reply: { in_reply_to_tweet_id: replyTo } } : { text });
  return j.data;
}

// X counts most characters as 1 and many others (CJK, emoji) as 2; every link counts as 23.
export function weighted(text){
  let n = 0;
  const s = String(text).replace(/https?:\/\/\S+/g, () => { n += 23; return ''; });
  for (const ch of s) {
    const c = ch.codePointAt(0);
    n += c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037) ? 1 : 2;
  }
  return n;
}
