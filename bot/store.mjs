// Remembers what the bot has done (last mention read, posts already answered, scheduled posts made) in the same
// Upstash Redis store the website uses, so a restart does not make it answer twice. Without the store it keeps this
// in memory and, after a restart, simply skips mentions it has not seen instead of answering a backlog.
const mem = new Map();
const conf = () => {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  return /^https:\/\//.test(url) && token ? { url, token } : null;
};
export const hasStore = () => !!conf();

async function run(commands){
  const c = conf();
  if (!c) return commands.map(memRun);
  const r = await fetch(c.url + '/pipeline', {
    method: 'POST', headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' },
    body: JSON.stringify(commands), signal: AbortSignal.timeout(5000)
  });
  if (!r.ok) throw new Error('store_' + r.status);
  return (await r.json()).map((x) => x?.result ?? null);
}
function memRun([cmd, key, ...a]){
  const now = Date.now(), hit = mem.get(key), live = hit && (!hit.exp || hit.exp > now) ? hit : null;
  const ttl = (i) => { const k = a.indexOf('EX', i); return k > -1 ? now + Number(a[k + 1]) * 1000 : 0; };
  if (cmd === 'GET') return live ? live.v : null;
  if (cmd === 'SET') { if (a.includes('NX') && live) return null; mem.set(key, { v: String(a[0]), exp: ttl(1) }); return 'OK'; }
  if (cmd === 'DEL') { mem.delete(key); return 1; }
  if (cmd === 'INCR') { const v = (live ? Number(live.v) : 0) + 1; mem.set(key, { v: String(v), exp: live ? live.exp : 0 }); return v; }
  if (cmd === 'EXPIRE') { if (live) live.exp = now + Number(a[0]) * 1000; return 1; }
  return null;
}
export const get = async (k) => (await run([['GET', k]]))[0];
export const set = async (k, v, sec) => (await run([sec ? ['SET', k, String(v), 'EX', sec] : ['SET', k, String(v)]]))[0];
export const del = async (k) => (await run([['DEL', k]]))[0];
// true the first time a key is claimed, false after that (until it expires)
export const claim = async (k, sec) => (await run([['SET', k, '1', 'NX', 'EX', sec]]))[0] === 'OK';
export async function count(k, sec){ const r = await run([['INCR', k], ['EXPIRE', k, sec]]); return Number(r[0]); }
