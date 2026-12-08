// Token lists for the Tokens page and token details: every token launched on Montra (Elysium), from Montra's
// public API (same source as the Radar, lib/base.js).
//
//   GET /api/launches?list=new|trending|top|gainers|active[&offset=…]
//   GET /api/launches?list=search&q=pepe
//   GET /api/launches?token=0x…            (one token, for the detail page)
import { market } from './base.js';
import { montraToken } from './montra.js';

// Description and links of a Montra token: from its token card, else from its metadata document
// (name, symbol, description, image, website, twitter, telegram, discord — set at launch).
const meta = new Map();
const gate = u => { u = String(u || '').trim(); if (u.startsWith('ipfs://')) return 'https://ipfs.io/ipfs/' + u.slice(7); if (u.startsWith('/')) return 'https://api.montramarkets.xyz' + u; return /^https:\/\//.test(u) ? u : ''; };
const pick = (o, keys) => { for (const k of keys){ const v = k.split('.').reduce((a, p) => a?.[p], o); if (v != null && v !== '') return v; } return null; };
const link = (platform, v) => { v = String(v || '').trim(); if (!v) return null;
  if (platform === 'x' && !/^https?:/i.test(v)) v = 'https://x.com/' + v.replace(/^@/, '');
  if (platform === 'telegram' && !/^https?:/i.test(v)) v = 'https://t.me/' + v.replace(/^@/, '');
  if (platform === 'website' && !/^https?:/i.test(v)) v = 'https://' + v;
  v = v.replace(/^http:\/\//i, 'https://'); return /^https:\/\/[^\s]+$/.test(v) ? { platform, url: v.slice(0, 200) } : null; };
async function about(address){
  const k = address.toLowerCase(), hit = meta.get(k);
  if (hit && Date.now() - hit.at < 600_000) return hit.v;
  let v = { description: '', socials: [] };
  try {
    const t = await montraToken(k), c = t?.token ? { ...t, ...t.token } : (t || {});
    let d = { description: pick(c, ['description', 'profile.description', 'metadata.description']),
      website: pick(c, ['website', 'socials.website', 'profile.socials.website', 'links.website', 'metadata.website']),
      twitter: pick(c, ['twitter', 'socials.twitter', 'profile.socials.twitter', 'links.twitter', 'metadata.twitter']),
      telegram: pick(c, ['telegram', 'socials.telegram', 'profile.socials.telegram', 'links.telegram', 'metadata.telegram']) };
    const uri = gate(pick(c, ['metadataURI', 'metadataUri', 'metadataUrl', 'tokenURI', 'metadata.uri']));
    if (uri && (!d.description || (!d.website && !d.twitter && !d.telegram))){
      const r = await fetch(uri, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6_000) }).catch(() => null);
      const j = r && r.ok ? await r.json().catch(() => null) : null;
      if (j) d = { description: d.description || j.description, website: d.website || j.website || j.external_url, twitter: d.twitter || j.twitter || j.x, telegram: d.telegram || j.telegram };
    }
    v = { description: String(d.description || '').slice(0, 1000), socials: [link('x', d.twitter), link('telegram', d.telegram), link('website', d.website)].filter(Boolean) };
  } catch {}
  meta.set(k, { at: Date.now(), v }); if (meta.size > 2000) meta.delete(meta.keys().next().value);
  return v;
}

const isAddr = s => /^0x[0-9a-fA-F]{40}$/.test(s || '');
const json = (body, status = 200, maxAge = 0) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json',
    'Cache-Control': maxAge ? `public, max-age=${Math.min(maxAge, 30)}, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 4}` : 'no-store' },
});

// pool (lib/base.js shape) → token card shape used by the website
const toToken = p => ({
  address: p.token.address, name: p.token.name || p.token.symbol, symbol: p.token.symbol, image: p.token.image,
  createdAt: p.createdAt, price: p.price, ch24: p.ch24, ch1: p.ch1, vol24: p.vol24, tx24: p.tx24, liq: p.liq,
  mcap: p.mcap ?? p.fdv, fdv: p.fdv, pool: p.pool, pair: p.quote, holders: p.holders ?? null, creator: p.creator || null, type: null,
});
const LIST = { new: 'new', trending: 'trending', top: 'mcap', gainers: 'gainers', active: 'volume' };

export async function handleLaunches(request){
  const u = new URL(request.url), q = u.searchParams;
  try {
    const token = (q.get('token') || '').trim();
    if (token){
      if (!isAddr(token)) return json({ error: 'bad_address' }, 400);
      const [m, info] = await Promise.all([market.token(token.toLowerCase()).catch(() => null), about(token)]);
      if (!m || !m.symbol) return json({ token: null }, 404, 30);
      const t = { address: token, name: m?.name || '', symbol: m?.symbol || '', image: info?.image || m?.image || '', price: m?.price ?? null,
        mcap: m?.mcap ?? m?.fdv ?? null, fdv: m?.fdv ?? null, liq: m?.liq ?? null, vol24: m?.vol24 ?? null, ch24: m?.ch24 ?? null, tx24: m?.tx24 ?? null,
        createdAt: m?.createdAt || null, creator: m?.creator || null, holders: m?.holders ?? null, description: info?.description || '', socials: info?.socials || [], type: info?.type || null };
      return json({ token: t }, 200, 30);
    }
    const list = q.get('list') || 'trending';
    const offset = Math.max(0, Math.min(400, parseInt(q.get('offset') || q.get('cursor') || '0', 10) || 0));
    const page = Math.floor(offset / 20) + 1;
    let pools;
    if (list === 'search'){ const s = (q.get('q') || '').trim().slice(0, 80); pools = s ? await market.search(s) : []; }
    else if (LIST[list]) pools = await market.list(LIST[list], page);
    else return json({ error: 'unknown_list' }, 400);
    const tokens = pools.map(toToken).filter(t => t.address);
    const next = list !== 'search' && list !== 'gainers' && tokens.length >= 15 && page < 10 ? String(offset + 20) : null;
    return json({ list, tokens, cursor: next, fetchedAt: new Date().toISOString() }, 200, list === 'new' ? 15 : 60);
  } catch (e) {
    console.error('[launches]', e.message);
    return json({ error: 'launches_unavailable' }, 502);
  }
}
