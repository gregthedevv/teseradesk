// Creator fees from Montra pools, for tokens launched from an Inkbot agent wallet.
// On Montra the creator's share waits in the pool's LaunchHook until the pool's recipient claims it
// (montramarkets.xyz/docs/fees). Agent wallets are Privy server wallets that cannot connect to montramarkets.xyz,
// so Inkbot claims for them:   LaunchHook.claim(bytes32 poolId, address to) returns (uint256 amount)
//
//   GET  /api/x/fees            → pools paying this wallet, with the amount claimable right now (simulated)
//   POST /api/x/claim {token}   → claim one pool's fees into the agent wallet
import { publicClient } from './montra.js';
import { MONTRA_API, ZERO } from './chain.js';

export const MONTRA_HOOK = '0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec';   // Montra launch hook (default when the API gives none)
const isAddr = s => /^0x[0-9a-fA-F]{40}$/.test(s || '');
const isPool = s => /^0x[0-9a-fA-F]{64}$/.test(s || '');
const pad = h => String(h).replace(/^0x/, '').toLowerCase().padStart(64, '0');
const claimData = (poolId, to) => '0x96c144f0' + pad(poolId) + pad(to);   // claim(bytes32,address)

async function api(path){
  const r = await fetch(MONTRA_API + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`montra_api_${r.status}`);
  return r.json();
}
const pick = (o, keys) => { for (const k of keys){ const v = k.split('.').reduce((a, p) => a?.[p], o); if (v != null && v !== '') return v; } return null; };
const hookOf = t => { const h = pick(t, ['hook', 'pool.hook', 'pool.key.hooks', 'pool.hooks', 'key.hooks', 'config.hook']); return isAddr(h) ? h : MONTRA_HOOK; };

// One pool as { token, symbol, name, image, poolId, hook, quote:{symbol,decimals,native}, recipient }
function lane(t){
  const token = pick(t, ['address', 'token.address', 'token']), poolId = pick(t, ['poolId', 'pool.id', 'pool.poolId', 'token.poolId']);
  if (!isAddr(token) || !isPool(poolId)) return null;
  const q = t.quote || t.token?.quote || {};
  return { token, symbol: pick(t, ['symbol', 'token.symbol']) || '', name: pick(t, ['name', 'token.name']) || '', image: pick(t, ['imageUrl', 'token.imageUrl']) || '',
    poolId, hook: hookOf(t), quote: { symbol: q.symbol || 'HYPE', decimals: Number(q.decimals ?? 18), native: q.native !== false && (!q.address || q.address === ZERO) },
    recipient: pick(t, ['recipient', 'token.recipient']) };
}

// Simulated claim from the wallet: the amount it would receive now (0n if nothing or not the recipient)
async function claimable(l, wallet){
  try {
    const r = await publicClient.call({ account: wallet, to: l.hook, data: claimData(l.poolId, wallet) });
    return r.data && r.data.length >= 66 ? BigInt(r.data.slice(0, 66)) : 0n;
  } catch { return null; }   // reverted: not the recipient, or nothing to claim
}

export async function listFees(wallet){
  const j = await api(`/api/wallets/${wallet.toLowerCase()}/lanes`).catch(() => null);
  let rows = Array.isArray(j) ? j : (j?.lanes || j?.tokens || j?.pools || []);
  if (!rows.length){   // fall back to the tokens this wallet launched
    const l = await api(`/api/tokens?creator=${wallet.toLowerCase()}&limit=50`).catch(() => null);
    rows = l?.tokens || [];
  }
  const lanes = rows.map(lane).filter(Boolean).slice(0, 25);
  const amounts = await Promise.all(lanes.map(l => claimable(l, wallet)));
  return lanes.map((l, i) => ({ ...l, claimable: amounts[i] == null ? null : amounts[i].toString() }));
}

// Find the pool for `token` (must pay this wallet) and build the claim transaction
export async function claimTx(wallet, token){
  const t = await api(`/api/tokens/${token.toLowerCase()}`);
  const l = lane(t?.token ? { ...t.token, pool: t.pool, config: t.config } : t);
  if (!l) throw new Error('claim_no_pool');
  if (isAddr(l.recipient) && l.recipient.toLowerCase() !== wallet.toLowerCase()) throw new Error('claim_not_recipient');
  const amount = await claimable(l, wallet);
  if (amount == null) throw new Error('claim_not_recipient');
  if (amount === 0n) throw new Error('claim_nothing');
  return { tx: { to: l.hook, data: claimData(l.poolId, wallet), value: 0, montra: true }, amount, lane: l };
}
