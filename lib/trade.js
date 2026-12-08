// Trading Montra tokens from the Inkbot website, through Montra's LaunchRouter (montramarkets.xyz/docs/build, "Read, quote and trade").
//   GET /api/trade?token=0x…   → router, pool key and direction, so the browser can quote (eth_call) and build the swap itself
// Agent-wallet trades go through POST /api/x/swap (lib/xauth.js), which uses swapTxs() below.
//
// LaunchRouter.quoteExactIn(PoolKey key, bool zeroForOne, uint128 amountIn) → amountOut after every fee (not view: eth_call it)
// LaunchRouter.swapExactIn((PoolKey key, bool zeroForOne, uint128 amountIn, uint128 minAmountOut, address recipient, uint256 deadline)) payable
// A buy is zeroForOne == quoteIsCurrency0. A native (HYPE) input is sent as msg.value. An ERC-20 input needs approve(router) first.
import { publicClient, MONTRA_REGISTRY, montraToken } from './montra.js';
import { MONTRA_HOOK } from './claim.js';
import { ZERO } from './chain.js';

const isAddr = s => /^0x[0-9a-fA-F]{40}$/.test(s || '');
const isPool = s => /^0x[0-9a-fA-F]{64}$/.test(s || '');
const w = v => BigInt(v).toString(16).padStart(64, '0');
const wa = a => a.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const wi = n => (BigInt(n) < 0n ? (1n << 256n) + BigInt(n) : BigInt(n)).toString(16).padStart(64, '0');   // int24 → two's complement word
const key32 = s => '0x' + Buffer.from(s, 'utf8').toString('hex').padEnd(64, '0');

let routerCache = null;
async function router(){
  if (isAddr(process.env.MONTRA_ROUTER)) return process.env.MONTRA_ROUTER;
  if (routerCache && Date.now() - routerCache.at < 3600_000) return routerCache.addr;
  const r = await publicClient.call({ to: MONTRA_REGISTRY, data: '0x8eaa6ac0' + key32('router').slice(2) });   // get(bytes32)
  const addr = '0x' + (r.data || '0x').slice(-40);
  if (!isAddr(addr) || /^0x0{40}$/.test(addr)) throw new Error('trade_no_router');
  routerCache = { at: Date.now(), addr };
  return addr;
}

const pick = (o, keys) => { for (const k of keys){ const v = k.split('.').reduce((a, p) => a?.[p], o); if (v != null && v !== '') return v; } return null; };
const cache = new Map();
export async function tradeInfo(token){
  const k = token.toLowerCase(), hit = cache.get(k);
  if (hit && Date.now() - hit.at < 300_000) return hit.v;
  const t = await montraToken(k); if (!t) throw new Error('trade_not_montra');
  const card = t.token ? { ...t.token, pool: t.pool } : t;
  const poolId = pick(card, ['poolId', 'pool.id', 'pool.poolId']); if (!isPool(poolId)) throw new Error('trade_not_montra');
  const hookGuess = pick(card, ['hook', 'pool.hook', 'pool.key.hooks', 'pool.hooks']);
  const hook = isAddr(hookGuess) ? hookGuess : MONTRA_HOOK;
  const [rk, rt] = await Promise.all([publicClient.call({ to: hook, data: '0xca266dfe' + poolId.slice(2) }), router()]);   // poolKey(bytes32)
  const h = (rk.data || '0x').slice(2);
  if (h.length < 320) throw new Error('trade_no_pool');
  const word = i => h.slice(i * 64, i * 64 + 64);
  const tick = BigInt('0x' + word(3)); const ts = tick >= (1n << 255n) ? tick - (1n << 256n) : tick;
  const key = { currency0: '0x' + word(0).slice(24), currency1: '0x' + word(1).slice(24), fee: Number(BigInt('0x' + word(2))), tickSpacing: Number(ts), hooks: '0x' + word(4).slice(24) };
  const q = card.quote || {}, quote = { address: isAddr(q.address) ? q.address : ZERO, symbol: q.symbol || 'HYPE', decimals: Number(q.decimals ?? 18) };
  quote.native = /^0x0{40}$/.test(quote.address);
  const v = { token: card.address || token, symbol: card.symbol || '', router: rt, key, buyZeroForOne: key.currency0.toLowerCase() === quote.address.toLowerCase(), quote };
  cache.set(k, { at: Date.now(), v }); if (cache.size > 500) cache.clear();
  return v;
}

const keyWords = k => wa(k.currency0) + wa(k.currency1) + w(k.fee) + wi(k.tickSpacing) + wa(k.hooks);
export const quoteData = (info, zeroForOne, amountIn) => '0x9efe7d00' + keyWords(info.key) + w(zeroForOne ? 1 : 0) + w(amountIn);
export const swapData = (info, zeroForOne, amountIn, minOut, recipient, deadline) =>
  '0x9bfaf204' + keyWords(info.key) + w(zeroForOne ? 1 : 0) + w(amountIn) + w(minOut) + wa(recipient) + w(deadline);

export async function quote(info, side, amountIn){
  const zfo = side === 'buy' ? info.buyZeroForOne : !info.buyZeroForOne;
  const r = await publicClient.call({ to: info.router, data: quoteData(info, zfo, amountIn) });
  return BigInt((r.data || '0x0').slice(0, 66));
}

// The transactions an agent-wallet trade needs: [approve?] + swap. side: 'buy' (pay quote asset) | 'sell' (pay the token).
export async function swapTxs(wallet, token, side, amountIn, slippagePct = 3){
  const info = await tradeInfo(token);
  const zfo = side === 'buy' ? info.buyZeroForOne : !info.buyZeroForOne;
  const out = await quote(info, side, amountIn);
  if (out <= 0n) throw new Error('trade_no_quote');
  const minOut = out * BigInt(Math.round((100 - Math.min(50, Math.max(0.1, Number(slippagePct) || 3))) * 100)) / 10000n;
  const input = side === 'buy' ? info.quote.address : info.token;
  const native = side === 'buy' && info.quote.native;
  const txs = [];
  if (!native){
    const r = await publicClient.call({ to: input, data: '0xdd62ed3e' + wa(wallet) + wa(info.router) });   // allowance(owner, router)
    if (BigInt((r.data || '0x0').slice(0, 66)) < amountIn) txs.push({ to: input, data: '0x095ea7b3' + wa(info.router) + w(amountIn), value: 0, montra: true, approve: true });
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  txs.push({ to: info.router, data: swapData(info, zfo, amountIn, minOut, wallet, deadline), value: native ? amountIn : 0n, montra: true });
  return { txs, out, minOut, info };
}

export async function handleTrade(request){
  const json = (b, s = 200, age = 0) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': age ? `public, max-age=${age}` : 'no-store' } });
  const token = new URL(request.url).searchParams.get('token') || '';
  if (!isAddr(token)) return json({ error: 'bad_token' }, 400);
  try { return json(await tradeInfo(token), 200, 60); }
  catch (e) { const m = String(e.message || e); console.error('[trade]', m); return json({ error: /^trade_/.test(m) ? m : 'trade_unavailable' }, /^trade_not|^trade_no_pool/.test(m) ? 404 : 502); }
}
