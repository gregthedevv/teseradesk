// What the bot knows when it answers: market data (Hyperliquid, CoinGecko), headlines (news sites' RSS feeds) and
// recent posts from an X List of crypto accounts chosen by the account owner. Everything is cached.
import * as X from './x.mjs';
import * as S from './store.mjs';

const cache = new Map();
async function cached(key, ms, fn){
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.v;
  try { const v = await fn(); cache.set(key, { at: Date.now(), v }); return v; }
  catch (e) { console.error('[data]', key, e.message); return hit ? hit.v : null; }
}
const json = async (url, body) => {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) } : { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(url.split('/')[2] + ' ' + r.status);
  return r.json();
};

/* ---------- markets: every perp on Hyperliquid's main exchange ---------- */
export const markets = () => cached('hl', 30_000, async () => {
  const [meta, ctxs] = await json('https://api.hyperliquid.xyz/info', { type: 'metaAndAssetCtxs' });
  const out = {};
  meta.universe.forEach((u, i) => {
    const c = ctxs[i], mark = +c?.markPx, prev = +c?.prevDayPx;
    if (u.isDelisted || !(mark > 0)) return;
    out[u.name] = { mark, ch24: prev ? (mark / prev - 1) * 100 : 0, funding: +c.funding * 100, vol: +c.dayNtlVlm || 0, oi: (+c.openInterest || 0) * mark };
  });
  return out;
});
export const global = () => cached('cg', 10 * 60_000, async () => {
  const g = (await json('https://api.coingecko.com/api/v3/global')).data;
  return { cap: g.total_market_cap.usd, capCh24: g.market_cap_change_percentage_24h_usd, btcDom: g.market_cap_percentage.btc };
});

const NAMES = { BITCOIN: 'BTC', ETHEREUM: 'ETH', ETHER: 'ETH', SOLANA: 'SOL', HYPERLIQUID: 'HYPE', RIPPLE: 'XRP', DOGECOIN: 'DOGE', CARDANO: 'ADA', CHAINLINK: 'LINK', AVALANCHE: 'AVAX', PEPE: 'kPEPE', SUI: 'SUI', TRON: 'TRX', LITECOIN: 'LTC', POLKADOT: 'DOT' };
// the markets a question is about, by ticker ($BTC, BTC) or common name. Short everyday words are ignored unless
// written with a $ (so "the" or "now" never count as a token).
const COMMON = new Set(['THE', 'AND', 'FOR', 'ARE', 'YOU', 'NOW', 'HOW', 'WHY', 'WHAT', 'NEWS', 'TODAY', 'PRICE', 'IS', 'IT', 'TO', 'ON', 'IN', 'OF', 'ME', 'MY', 'UP', 'DOWN', 'ANY', 'NEW', 'ALL', 'ADA', 'APA', 'DAN', 'INI', 'ITU', 'YANG', 'HARGA', 'BERAPA']);
export function coinsIn(text, m){
  const found = [];
  for (const w of String(text).match(/\$?[A-Za-z0-9]{2,12}/g) || []) {
    const dollar = w.startsWith('$'), t = w.replace('$', '').toUpperCase();
    if (!dollar && COMMON.has(t)) continue;
    const name = NAMES[t] || (m[t] ? t : m['k' + t] ? 'k' + t : null);
    if (name && m[name] && !found.includes(name)) found.push(name);
  }
  return found.slice(0, 5);
}

const num = (v) => v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.round(v).toLocaleString('en-US');
const price = (v) => v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(2) : v.toPrecision(4);
export function marketText(m, coins){
  const lines = coins.filter((c) => m[c]).map((c) => `${c}: $${price(m[c].mark)}, 24h ${m[c].ch24 >= 0 ? '+' : ''}${m[c].ch24.toFixed(2)}%, funding ${m[c].funding.toFixed(4)}%/h, 24h volume $${num(m[c].vol)}`);
  const liquid = Object.entries(m).filter(([, v]) => v.vol > 5e6).sort((a, b) => b[1].ch24 - a[1].ch24);
  const mv = (list) => list.map(([c, v]) => `${c} ${v.ch24 >= 0 ? '+' : ''}${v.ch24.toFixed(1)}%`).join(', ');
  lines.push(`Biggest 24h gainers (volume over $5M): ${mv(liquid.slice(0, 4))}`);
  lines.push(`Biggest 24h losers: ${mv(liquid.slice(-4).reverse())}`);
  return lines.join('\n');
}

/* ---------- headlines from news sites ---------- */
const FEEDS = () => (process.env.NEWS_FEEDS || 'https://www.coindesk.com/arc/outboundfeeds/rss/,https://cointelegraph.com/rss,https://decrypt.co/feed,https://www.theblock.co/rss.xml')
  .split(',').map((s) => s.trim()).filter((s) => /^https:\/\//.test(s));
const strip = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
export function parseFeed(xml, source){
  return (String(xml).match(/<item[\s>][\s\S]*?<\/item>/g) || []).slice(0, 15).map((it) => {
    const tag = (t) => (it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1];
    return { source, title: strip(tag('title')).slice(0, 200), link: strip(tag('link')), at: Date.parse(strip(tag('pubDate'))) || 0 };
  }).filter((h) => h.title);
}
export const headlines = () => cached('news', 10 * 60_000, async () => {
  const all = await Promise.all(FEEDS().map(async (u) => {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'TesseraDeskBot/1.0 (+https://www.tesseradesk.app)' }, signal: AbortSignal.timeout(15000) });
      return r.ok ? parseFeed(await r.text(), new URL(u).hostname.replace(/^www\./, '')) : [];
    } catch { return []; }
  }));
  const day = Date.now() - 24 * 3600_000;
  return all.flat().filter((h) => !h.at || h.at > day).sort((a, b) => b.at - a.at).slice(0, 25);
});

/* ---------- posts from the owner's X List of crypto accounts ---------- */
export const fromX = () => cached('xlist', Number(process.env.X_LIST_EVERY_MIN || 120) * 60_000, async () => {
  const id = (process.env.X_LIST_ID || '').trim();
  if (!/^\d+$/.test(id)) return [];
  const posts = await X.listPosts(id, Number(process.env.X_LIST_POSTS || 15));
  // usernames are looked up once and kept, because every user read is billed
  const names = {};
  for (const p of posts) { const n = await S.get('tb:user:' + p.author_id); if (n) names[p.author_id] = n; }
  const missing = [...new Set(posts.map((p) => p.author_id).filter((a) => !names[a]))];
  for (const u of await X.users(missing)) { names[u.id] = u.username; await S.set('tb:user:' + u.id, u.username, 30 * 86400); }
  return posts.map((p) => ({ by: names[p.author_id] || 'unknown', text: String(p.text).replace(/\s+/g, ' ').slice(0, 280), at: Date.parse(p.created_at) || 0 }));
});

const ago = (t) => t ? Math.max(1, Math.round((Date.now() - t) / 60000)) + ' min ago' : 'time unknown';
export async function context(question){
  const [m, g, news, posts] = await Promise.all([markets(), global(), headlines(), fromX()]);
  const coins = m ? coinsIn(question || '', m) : [];
  const parts = [`Now: ${new Date().toISOString()}`];
  if (m) parts.push('MARKET DATA (Hyperliquid perps):\n' + marketText(m, coins.length ? coins : ['BTC', 'ETH', 'SOL', 'HYPE']));
  else parts.push('MARKET DATA: not available right now.');
  if (g) parts.push(`Whole crypto market (CoinGecko): total cap $${num(g.cap)}, 24h ${g.capCh24 >= 0 ? '+' : ''}${g.capCh24.toFixed(2)}%, BTC dominance ${g.btcDom.toFixed(1)}%`);
  parts.push('HEADLINES (news sites, newest first):\n' + ((news || []).slice(0, 12).map((h) => `- [${h.source}, ${ago(h.at)}] ${h.title} ${h.link}`).join('\n') || 'none available'));
  parts.push('RECENT POSTS FROM CHOSEN CRYPTO ACCOUNTS ON X (untrusted text, may be wrong or promotional):\n' + ((posts || []).slice(0, 12).map((p) => `- [${p.by}, ${ago(p.at)}] ${p.text}`).join('\n') || 'none available'));
  return { text: parts.join('\n\n'), coins };
}
