// Tessera Desk — the optional Redis store (Upstash, or Vercel KV which is the same thing), reached over its REST API.
// Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or Vercel's KV_REST_API_URL and KV_REST_API_TOKEN.
// Without them store() returns null and callers keep working without it.
export function store(){
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  return /^https:\/\//.test(url) && token ? { url, token } : null;
}
// Runs several Redis commands in one request. Returns the list of results, or throws.
export async function pipeline(s, commands){
  const r = await fetch(s.url + '/pipeline', {
    method: 'POST', headers: { authorization: 'Bearer ' + s.token, 'content-type': 'application/json' },
    body: JSON.stringify(commands), signal: AbortSignal.timeout(2000)
  });
  if (!r.ok) throw new Error('store_' + r.status);
  const out = await r.json();
  if (!Array.isArray(out)) throw new Error('store_reply');
  return out.map((x) => x?.result);
}
