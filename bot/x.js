// Minimal X API v2 client for the bot account (OAuth 1.0a user context — tokens never expire).
import { createHmac, randomBytes } from 'node:crypto';
const API = 'https://api.x.com';
const enc = s => encodeURIComponent(String(s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

function authHeader(method, url, query){
  const o = {
    oauth_consumer_key: process.env.X_API_KEY, oauth_nonce: randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now()/1000).toString(), oauth_token: process.env.X_ACCESS_TOKEN, oauth_version: '1.0'
  };
  const all = { ...query, ...o };
  const params = Object.keys(all).sort().map(k => `${enc(k)}=${enc(all[k])}`).join('&');
  const base = [method.toUpperCase(), enc(url), enc(params)].join('&');
  const key = `${enc(process.env.X_API_SECRET)}&${enc(process.env.X_ACCESS_SECRET)}`;
  o.oauth_signature = createHmac('sha1', key).update(base).digest('base64');
  return 'OAuth ' + Object.keys(o).sort().map(k => `${enc(k)}="${enc(o[k])}"`).join(', ');
}

async function request(method, path, { query = {}, body } = {}){
  const url = API + path, qs = new URLSearchParams(query).toString();
  const headers = { authorization: authHeader(method, url, query) };
  if (body) headers['content-type'] = 'application/json';
  const r = await fetch(qs ? `${url}?${qs}` : url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(`x_${r.status}: ${JSON.stringify(j).slice(0, 300)}`); e.status = r.status; e.reset = r.headers.get('x-rate-limit-reset'); throw e; }
  return j;
}

export const me = () => request('GET', '/2/users/me');
export const mentions = (userId, query) => request('GET', `/2/users/${userId}/mentions`, { query });
export const reply = (tweetId, text) => request('POST', '/2/tweets', { body: { text, reply: { in_reply_to_tweet_id: tweetId } } });
