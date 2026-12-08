// Radar — every Montra token on Elysium (this file is also copied to bot/market.js for the X bot).
// Proxies Montra's free public API (https://api.montramarkets.xyz, no key) so the browser has no CORS issues,
// adds a small in-memory cache and normalises tokens into the same "pool" shape the website already uses.
// The file keeps its old name (base.js, /api/base) so the routes and the bot do not change.
//
//   GET /api/base?list=trending|volume|tx|gainers|losers|new|mcap[&page=1]
//   GET /api/base?spotlight=1                 → #1 trending, #1 by 24h volume, #1 gainer (+ 1D chart of the #1)
//   GET /api/base?q=pepe                      → search Montra tokens by name, symbol or address
//   GET /api/base?token=0x…                   → token stats
//   GET /api/base?ohlcv=0xTOKEN&tf=1h|1d|7d|30d|1y → price chart (USD) for a token

const API = (process.env.MONTRA_API_URL || 'https://api.montramarkets.xyz').replace(/\/$/, '');
const isAddr = s => /^0x[0-9a-fA-F]{40}$/.test(s || '');

const json = (body, status = 200, maxAge = 0) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': maxAge ? `public, max-age=${Math.min(maxAge, 30)}, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 4}` : 'no-store',
  },
});

/* ---------- tiny cache: fresh for ttl, stale copy served if the upstream fails ---------- */
const cache = new Map(), pending = new Map();
async function mt(path, ttl = 30_000) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  if (pending.has(path)) return pending.get(path);
  const p = (async () => {
    const r = await fetch(API + path, { headers: { accept: 'application/json', 'user-agent': 'Inkbot-agent' }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`Montra ${r.status}`);
    const data = await r.json();
    cache.set(path, { at: Date.now(), data });
    if (cache.size > 400) cache.delete(cache.keys().next().value);
    return data;
  })();
  pending.set(path, p);
  try { return await p; }
  catch (e) { if (hit) return hit.data; throw e; }
  finally { pending.delete(path); }
}

const num = v => { if (v == null || v === '') return null; const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : null; };
const img = u => { u = String(u || ''); if (u.startsWith('ipfs://')) return 'https://ipfs.io/ipfs/' + u.slice(7); return /^https:\/\//.test(u) ? u : ''; };
const time = v => { if (v == null) return null; const n = num(v); const d = n != null ? new Date(n < 1e12 ? n * 1000 : n) : new Date(v); return isNaN(d) ? null : d.toISOString(); };

// Montra token card → the pool shape the website and the agent use
function normCard(t) {
  if (!t || !t.address) return null;
  const qs = t.quote?.symbol || 'HYPE';
  return {
    pool: t.address, poolId: t.poolId || null, pair: `${t.symbol || ''} / ${qs}`, dex: 'montra',
    token: { address: t.address, name: t.name || t.symbol || '', symbol: t.symbol || '', image: img(t.imageUrl) }, quote: qs,
    price: num(t.priceUsd), priceQuote: num(t.price),
    ch5m: null, ch1: null, ch6: null, ch24: num(t.change24hPct),
    vol1: num(t.volume1hUsd), vol24: num(t.volume24hUsd),
    liq: num(t.liquidityUsd ?? t.liquidity?.usd), fdv: num(t.marketCapUsd), mcap: num(t.marketCapUsd),
    tx24: num(t.swaps24h) ?? null, swaps: num(t.swaps), holders: num(t.holders), traders1h: num(t.traders1h),
    creator: t.creator || null, createdAt: time(t.launchedAt), graduated: t.graduation?.graduated ?? null,
  };
}
const normList = j => (j?.tokens || []).map(normCard).filter(Boolean);

const SORT = { trending: 'trending', volume: 'volume', tx: 'volume', new: 'new', mcap: 'mcap', holders: 'holders' };
async function getList(list, page) {
  if (list === 'gainers' || list === 'losers') {
    // no gainers feed: rank the 100 most-traded tokens by 24h change
    const all = normList(await mt(`/api/tokens?sort=volume&limit=100&page=1`, 60_000)).filter(p => p.ch24 != null && (p.vol24 ?? 0) > 0);
    all.sort((a, b) => list === 'gainers' ? b.ch24 - a.ch24 : a.ch24 - b.ch24);
    return page > 1 ? [] : all.slice(0, 40);
  }
  return normList(await mt(`/api/tokens?sort=${SORT[list] || 'trending'}&limit=20&page=${page}`, list === 'new' ? 15_000 : 30_000));
}

const TF = { // timeframe → Montra candle interval and window
  '1h': ['1m', 3600e3], '1d': ['15m', 86400e3], '7d': ['1h', 7 * 86400e3], '30d': ['4h', 30 * 86400e3], '1y': ['1d', 365 * 86400e3],
};
async function getOhlcv(token, tf) {
  const [interval, span] = TF[tf] || TF['1d'];
  const to = Date.now(), from = to - span;
  const [j, card] = await Promise.all([
    mt(`/api/tokens/${token}/candles?interval=${interval}&from=${Math.floor(from / 60e3) * 60e3}&limit=2000`, tf === '1h' ? 20_000 : 60_000),
    getToken(token).catch(() => null),
  ]);
  const rows = Array.isArray(j) ? j : (j?.candles || []);
  // candles are priced in the quote asset: convert to USD with the token's current USD/quote ratio
  const k = card?.price && card?.priceQuote ? card.price / card.priceQuote : 1;
  return rows.map(c => {
    const o = num(c.open), cl = num(c.close), h = num(c.high) ?? Math.max(o ?? cl, cl), l = num(c.low) ?? Math.min(o ?? cl, cl);
    return [num(c.t), o * k, h * k, l * k, cl * k, num(c.volumeQuote) * k];
  }).filter(r => r[0] != null && Number.isFinite(r[4])).sort((a, b) => a[0] - b[0]);
}

async function getToken(addr) {
  const j = await mt(`/api/tokens/${addr.toLowerCase()}`, 30_000);
  const c = normCard(j?.token || j) || {};
  return {
    address: c.token?.address || addr, name: c.token?.name || '', symbol: c.token?.symbol || '', image: c.token?.image || '',
    price: c.price ?? null, priceQuote: c.priceQuote ?? null, fdv: c.fdv ?? null, mcap: c.mcap ?? null, liq: c.liq ?? null,
    vol24: c.vol24 ?? null, ch24: c.ch24 ?? null, ch1: null, tx24: c.tx24 ?? null, holders: c.holders ?? null,
    pool: c.token?.address ? addr.toLowerCase() : null, side: 'base', dex: 'montra', creator: c.creator || null,
    pools: c.token?.address ? 1 : 0, createdAt: c.createdAt || null,
  };
}

// Used by the AI agent (website chat and X bot): same data as the Radar page
export const market = {
  list: (kind, page = 1) => getList(kind, page),
  token: addr => getToken(addr),
  search: async q => normList(await mt(`/api/tokens?search=${encodeURIComponent(q)}&limit=20`, 30_000)),
};

export async function handleBase(request) {
  const u = new URL(request.url), q = u.searchParams;
  try {
    if (q.get('ohlcv')) {
      const t = q.get('ohlcv'); if (!isAddr(t)) return json({ error: 'bad_pool' }, 400);
      return json({ pool: t, tf: q.get('tf') || '1d', candles: await getOhlcv(t.toLowerCase(), q.get('tf')) }, 200, 30);
    }
    if (q.get('token')) {
      const addr = q.get('token'); if (!isAddr(addr)) return json({ error: 'bad_address' }, 400);
      return json({ token: await getToken(addr.toLowerCase()) }, 200, 30);
    }
    if (q.get('q')) {
      const s = q.get('q').trim().slice(0, 80); if (!s) return json({ pools: [] });
      return json({ pools: await market.search(s) }, 200, 30);
    }
    if (q.get('spotlight')) {
      const [tr, vo, ga] = await Promise.all([getList('trending', 1), getList('volume', 1), getList('gainers', 1)]);
      const top = tr[0] || null, byVol = vo[0] || null, gainer = ga[0] || null;
      const chart = top ? await getOhlcv(top.pool, '1d').catch(() => []) : [];
      return json({ trending: top, volume: byVol, gainer, chart, updatedAt: new Date().toISOString() }, 200, 30);
    }
    const list = q.get('list') || 'trending', page = Math.min(10, Math.max(1, parseInt(q.get('page'), 10) || 1));
    return json({ list, page, pools: await getList(list, page), source: 'Montra' }, 200, list === 'new' ? 15 : 30);
  } catch (e) {
    console.error('[base]', e.message);
    return json({ error: 'base_unavailable' }, 502);
  }
}
