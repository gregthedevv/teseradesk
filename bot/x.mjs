// The X API for the bot account. No libraries: Node's own crypto and fetch.
//
// Two ways to sign in, picked by which settings are present:
// - OAuth 2.0 (apps made from December 2026 on, where OAuth 1.0a is no longer offered):
//     X_CLIENT_ID, X_CLIENT_SECRET, X_ACCESS_TOKEN, X_REFRESH_TOKEN.
//   Access tokens last two hours. A refresh token can be used once and each refresh returns a new one, so the newest
//   one is kept in the Redis store (store.mjs). Putting a new X_REFRESH_TOKEN in the settings starts over from it.
// - OAuth 1.0a (older apps): X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET.
// Optional X_BEARER_TOKEN (app-only) is used for reading mentions and lists, so reads never wait on a refresh.
import crypto from 'node:crypto';
import * as S from './store.mjs';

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

const env = (k) => (process.env[k] || '').trim();
export const mode = () => env('X_ACCESS_SECRET') ? 'oauth1' : 'oauth2';
export function missing(){
  const need = mode() === 'oauth1' ? ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET'] : ['X_CLIENT_ID', 'X_ACCESS_TOKEN'];
  return need.filter((k) => !env(k));
}
const keys1 = () => ({ key: env('X_API_KEY'), secret: env('X_API_SECRET'), token: env('X_ACCESS_TOKEN'), tokenSecret: env('X_ACCESS_SECRET') });

/* ---------- OAuth 2.0 user token, refreshed before it runs out ---------- */
let tok = null, refreshing = null;
async function refresh(){
  const seed = env('X_REFRESH_TOKEN');
  if (!seed) throw new Error('the access token has run out and there is no X_REFRESH_TOKEN to renew it');
  // a refresh token put in the settings that the bot has not seen before takes over from the stored one
  const known = await S.get('tb:x2:seed');
  const rt = known === seed ? (await S.get('tb:x2:refresh')) || seed : seed;
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: env('X_CLIENT_ID') });
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (env('X_CLIENT_SECRET')) headers.authorization = 'Basic ' + Buffer.from(env('X_CLIENT_ID') + ':' + env('X_CLIENT_SECRET')).toString('base64');
  const r = await fetch(API + '/2/oauth2/token', { method: 'POST', headers, body, signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`x_token_${r.status}: ${j.error_description || j.error || 'refresh failed'}. Make a new token in the X Developer Console and put it in X_ACCESS_TOKEN and X_REFRESH_TOKEN`);
  tok = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 7200) * 1000 };
  if (known !== seed) await S.set('tb:x2:seed', seed);
  if (j.refresh_token) await S.set('tb:x2:refresh', j.refresh_token);
  await S.set('tb:x2:access', JSON.stringify(tok), Math.max(60, Math.floor((tok.exp - Date.now()) / 1000)));
  console.log(new Date().toISOString(), 'X sign-in renewed; next renewal in about', Math.round((tok.exp - Date.now()) / 60000), 'minutes');
  return tok.token;
}
async function userToken(force){
  if (!force && tok && tok.exp - Date.now() > 120_000) return tok.token;
  if (!force && !tok) {
    try { const saved = JSON.parse(await S.get('tb:x2:access') || 'null'); if (saved && saved.exp - Date.now() > 120_000) { tok = saved; return tok.token; } } catch { /* none saved */ }
    // the first time, the token from the settings is tried before renewing it
    if (!(await S.get('tb:x2:seed')) && env('X_ACCESS_TOKEN')) { tok = { token: env('X_ACCESS_TOKEN'), exp: Date.now() + 5 * 60_000, fromSettings: true }; return tok.token; }
  }
  if (!refreshing) refreshing = refresh().finally(() => { refreshing = null; });
  return refreshing;
}

// how each request is signed: user = acting as the bot account; read = reading public posts
async function authHeader(method, url, q, kind, force){
  if (kind === 'read' && env('X_BEARER_TOKEN')) return 'Bearer ' + env('X_BEARER_TOKEN');
  if (mode() === 'oauth1') return oauthHeader(method, url, q, keys1());
  return 'Bearer ' + await userToken(force);
}

async function call(method, path, query = {}, body = null, kind = 'user', retried = false){
  const url = API + path, q = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const qs = Object.keys(q).length ? '?' + Object.entries(q).map(([k, v]) => enc(k) + '=' + enc(v)).join('&') : '';
  const usesUser = mode() === 'oauth2' && !(kind === 'read' && env('X_BEARER_TOKEN'));
  const r = await fetch(url + qs, {
    method,
    headers: { authorization: await authHeader(method, url, q, kind, retried), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000)
  });
  // an expired OAuth 2.0 token: renew it once and try again
  if (r.status === 401 && usesUser && !retried) return call(method, path, query, body, kind, true);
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
  const j = await call('GET', `/2/users/${userId}/mentions`, { since_id: sinceId, max_results: 20, 'tweet.fields': 'author_id,created_at,conversation_id,referenced_tweets' }, null, 'read');
  return j.data || [];
}

export async function listPosts(listId, max = 15){
  const j = await call('GET', `/2/lists/${listId}/tweets`, { max_results: max, 'tweet.fields': 'author_id,created_at' }, null, 'read');
  return j.data || [];
}

export async function users(ids){
  if (!ids.length) return [];
  const j = await call('GET', '/2/users', { ids: ids.slice(0, 100).join(',') }, null, 'read');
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
