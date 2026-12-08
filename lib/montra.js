// Launch a token on Montra (Elysium) from an Inkbot wallet. Shared by the website (lib/xauth.js, lib/launch-wallet.js)
// and the X bot (copied to bot/montra.js). Tokens launched here are ordinary Montra launches: they show on
// montramarkets.xyz and trade in their own Uniswap v4 pool from the first block.
//
// Flow (montramarkets.xyz/docs/build):
//   1. factory = Registry.get("factory")                      Registry 0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7
//   2. launchFee(), configCount(), getConfig(id)              → first enabled row quoted in native HYPE
//   3. logo + metadata JSON uploaded to api.montramarkets.xyz (POST /api/metadata/image, /api/metadata)
//   4. launch(LaunchParams) payable, value = launchFee (+ first buy on a native row), simulated before sending
//   5. Builder code appended to the calldata (ERC-8021 suffix) so Montra credits the launch to Inkbot
//
// Env (all optional):
//   MONTRA_BUILDER_CODE     your registered builder code (montramarkets.xyz/builders) — 25% of Montra's fee on these
//                           tokens for 90 days. Without it launches work the same, just uncredited.
//   MONTRA_CONFIG_ID        force a launch row; default = first enabled row quoted in native HYPE
//   MONTRA_FACTORY          skip the registry lookup
import { createPublicClient, http, encodeFunctionData, decodeFunctionResult } from 'viem';
import { chain, RPC, ZERO, MONTRA_API } from './chain.js';

export const MONTRA_REGISTRY = '0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7';
const isAddr = s => /^0x[0-9a-fA-F]{40}$/.test(s || '');
export const publicClient = createPublicClient({ chain, transport: http(RPC) });
export const montraConfigured = () => true;   // everything is read live from Montra's registry

// LaunchFactory.launch — selector 0x579ba2d5 (checked against Montra's contract reference)
const S = (name, type, components) => components ? { name, type, components } : { name, type };
const LAUNCH_PARAMS = S('p', 'tuple', [
  S('name', 'string'), S('symbol', 'string'), S('metadataURI', 'string'),
  S('profile', 'tuple', [S('logo', 'string'), S('description', 'string'),
    S('socials', 'tuple', [S('telegram', 'string'), S('twitter', 'string'), S('discord', 'string'), S('website', 'string'), S('extra', 'string')])]),
  S('configId', 'uint256'), S('supply', 'uint256'), S('salt', 'bytes32'),
  S('feeRecipients', 'address[]'), S('feeShares', 'uint16[]'),
  S('firstBuyAmount', 'uint256'), S('firstBuyMinOut', 'uint256'),
  S('permit', 'tuple', [S('deadline', 'uint256'), S('v', 'uint8'), S('r', 'bytes32'), S('s', 'bytes32')]),
]);
export const FACTORY_ABI = [
  { type: 'function', name: 'launch', stateMutability: 'payable', inputs: [LAUNCH_PARAMS], outputs: [S('token', 'address'), S('poolId', 'bytes32')] },
  { type: 'function', name: 'launchFee', stateMutability: 'view', inputs: [], outputs: [S('', 'uint256')] },
  { type: 'function', name: 'configCount', stateMutability: 'view', inputs: [], outputs: [S('', 'uint256')] },
];
const REGISTRY_ABI = [{ type: 'function', name: 'get', stateMutability: 'view', inputs: [S('key', 'bytes32')], outputs: [S('', 'address')] }];

const key32 = s => '0x' + Buffer.from(s, 'utf8').toString('hex').padEnd(64, '0');   // same as viem stringToHex(s, { size: 32 })
let factoryCache = null;
export async function montraFactory(){
  if (isAddr(process.env.MONTRA_FACTORY)) return process.env.MONTRA_FACTORY;
  if (factoryCache && Date.now() - factoryCache.at < 3600_000) return factoryCache.addr;
  const addr = await publicClient.readContract({ address: MONTRA_REGISTRY, abi: REGISTRY_ABI, functionName: 'get', args: [key32('factory')] });
  if (!isAddr(addr) || /^0x0{40}$/i.test(addr)) throw new Error('montra_no_factory');
  factoryCache = { at: Date.now(), addr };
  return addr;
}

// getConfig(id) returns a struct of static fields only: read it word by word, so a field added by Montra later
// cannot break decoding. Word 1 = quote asset; the last two words = enabled, exists.
// LaunchConfig order (Montra contract reference): moduleSetId, quote, baseSupply, tickSpacing, startTick, graduationTicks,
// lpLineTicks, totalFeePips (7), totalFeeMinPips, protocolFeePips, lpFeePips, earlyBuyFeeStartPips (11), earlyBuyFeeWindow (12), …
// Fee per trade is in pips (1,000,000 = 100%): Montra's launch page offers 1%, 2%, 3%, 5% and 10%.
export const FEE_TIERS = [1, 2, 3, 5, 10];
const TIER_PIPS = new Set(FEE_TIERS.map(p => p * 10000));
async function readRow(factory, id){
  const data = '0xa81b2f8d' + BigInt(id).toString(16).padStart(64, '0');   // getConfig(uint256)
  const r = await publicClient.call({ to: factory, data });
  const hex = (r.data || '0x').slice(2), words = [];
  for (let i = 0; i + 64 <= hex.length; i += 64) words.push(hex.slice(i, i + 64));
  if (words.length < 4) return null;
  const n = i => (i < words.length ? Number(BigInt('0x' + words[i]) & 0xffffffffn) : null);
  const quote = '0x' + words[1].slice(24), enabled = BigInt('0x' + words[words.length - 2]) === 1n, exists = BigInt('0x' + words[words.length - 1]) === 1n;
  // fee per trade: word 7 per the reference; if Montra ever reorders, take the first word in 3–12 that is a known tier
  let fee = n(7); if (!TIER_PIPS.has(fee)) fee = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n).find(v => TIER_PIPS.has(v)) ?? null;
  const early = words.length >= 20 ? n(11) : null;
  return { id: BigInt(id), quote, enabled: enabled && exists, feePct: fee ? fee / 10000 : null,
    antiSnipe: early == null || fee == null ? null : early > fee };
}
const rowsCache = { at: 0, rows: null };
export async function launchRows(){
  if (rowsCache.rows && Date.now() - rowsCache.at < 300_000) return rowsCache.rows;
  const factory = await montraFactory();
  const n = Number(await publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: 'configCount' }));
  const rows = (await Promise.all(Array.from({ length: Math.min(n, 60) }, (_, id) => readRow(factory, id).catch(() => null)))).filter(r => r?.enabled);
  rowsCache.at = Date.now(); rowsCache.rows = rows;
  return rows;
}
// Launch options a creator can pick on Inkbot: HYPE-quoted rows, by fee per trade and anti-snipe
export async function launchOptions(){
  const rows = (await launchRows()).filter(r => /^0x0{40}$/i.test(r.quote));
  const tiers = [...new Set(rows.map(r => r.feePct).filter(Boolean))].sort((a, b) => a - b);
  return { tiers, antiSnipe: [...new Set(rows.map(r => r.antiSnipe).filter(v => v != null))] };
}
async function pickConfig(factory, { feePct = null, antiSnipe = null } = {}){
  if (process.env.MONTRA_CONFIG_ID != null && process.env.MONTRA_CONFIG_ID !== '' && feePct == null) return { id: BigInt(process.env.MONTRA_CONFIG_ID), quote: ZERO };
  const rows = await launchRows();
  const native = rows.filter(r => /^0x0{40}$/i.test(r.quote));
  if (!native.length) throw new Error(rows.length ? 'montra_no_native_row' : 'montra_no_enabled_config');
  if (feePct == null && antiSnipe == null) return native.find(r => r.feePct === 1 && r.antiSnipe !== true) || native[0];
  let pick = native.filter(r => feePct == null || r.feePct === Number(feePct));
  if (!pick.length) throw new Error('montra_fee_tier');
  if (antiSnipe != null){ const m = pick.filter(r => r.antiSnipe === antiSnipe); if (m.length) pick = m; else if (pick.some(r => r.antiSnipe != null)) throw new Error('montra_antisnipe'); }
  return pick[0];
}

// ERC-8021 builder suffix: code bytes + length byte + schema 00 + 0x8021 × 8
export function builderSuffix(code = process.env.MONTRA_BUILDER_CODE){
  code = String(code || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,31}$/.test(code)) return '';
  const hex = Buffer.from(code, 'ascii').toString('hex');
  return hex + code.length.toString(16).padStart(2, '0') + '00' + '8021'.repeat(8);
}

// Upload the logo (from a URL we host) and the metadata document to Montra. Returns { image, metadata } URIs.
async function postJson(path, body, type){
  const r = await fetch(MONTRA_API + path, { method: 'POST', headers: { 'content-type': type }, body, signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.uri) throw new Error(`montra_upload: ${j.error || r.status}`);
  return j.uri;
}
export async function uploadMetadata({ name, symbol, logo, logoBytes, logoType, description, socials }){
  let image = '';
  if (logoBytes){
    if (logoBytes.length > 2_000_000) throw new Error('montra_upload: image_too_large');
    image = await postJson('/api/metadata/image', logoBytes, logoType || 'image/png');
  } else if (logo){
    const r = await fetch(logo, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error('montra_upload: logo_fetch');
    const type = (r.headers.get('content-type') || 'image/png').split(';')[0];
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 2_000_000) throw new Error('montra_upload: image_too_large');   // Montra's limit is 2 MB
    image = await postJson('/api/metadata/image', buf, /^image\/(png|jpeg|webp|gif)$/.test(type) ? type : 'image/png');
  }
  const doc = { name, symbol, description: description || '', image };
  for (const k of ['website', 'twitter', 'telegram', 'discord']) if (socials[k]) doc[k] = socials[k];
  const metadata = await postJson('/api/metadata', JSON.stringify(doc), 'application/json');
  return { image, metadata };
}

// "0xA" → all fees to 0xA · "0xA 70, 0xB 30" (or "0xA 70% 0xB 30%") → split · "0xA, 0xB" → equal split.
// "holders" → the token pays its holders (Montra's HOLDERS sentinel, address(1)); it can also be one slot of a split.
// Montra: one address with share 10,000, or 2–4 addresses (FeeSplitter) with shares summing to 10,000.
export const HOLDERS = '0x0000000000000000000000000000000000000001';
export function parseFeeTo(text){
  const t = String(text || '').trim(); if (!t) return { list: [] };
  const parts = [...t.matchAll(/(0x[0-9a-fA-F]{40}|\bholders?\b)\s*(?:[:=]?\s*(\d{1,3}(?:[.,]\d{1,2})?)(?![x\d])\s*%?)?/g)];
  if (!parts.length) return { error: 'fee_to_address' };
  if (parts.length > 4) return { error: 'fee_to_max' };
  const addrs = parts.map(m => /^holders?$/i.test(m[1]) ? HOLDERS : m[1]), pcts = parts.map(m => m[2] == null ? null : Number(m[2].replace(',', '.')));
  if (new Set(addrs.map(a => a.toLowerCase())).size !== addrs.length) return { error: 'fee_to_duplicate' };
  if (addrs.some(a => /^0x0{40}$/i.test(a))) return { error: 'fee_to_address' };
  let shares;
  if (pcts.every(p => p == null)) { const each = Math.floor(10000 / addrs.length); shares = addrs.map((_, i) => i === addrs.length - 1 ? 10000 - each * (addrs.length - 1) : each); }
  else if (pcts.some(p => p == null)) return { error: 'fee_to_percent' };
  else { shares = pcts.map(p => Math.round(p * 100)); if (shares.some(x => x <= 0) || shares.reduce((a, b) => a + b, 0) !== 10000) return { error: 'fee_to_percent' }; }
  return { list: addrs.map((address, i) => ({ address, share: shares[i] })) };
}
// "0.25" HYPE → wei; caps with MAX_PREBUY (default 100 HYPE). Returns { wei } or { error }.
export function parsePrebuy(v){
  const s = String(v ?? '').trim().replace(',', '.'); if (!s || s === '0') return { wei: 0n };
  if (!/^\d{1,6}(\.\d{1,18})?$/.test(s)) return { error: 'prebuy_amount' };
  const [i, f = ''] = s.split('.'); const wei = BigInt(i) * 10n ** 18n + BigInt((f + '0'.repeat(18)).slice(0, 18));
  const max = Number(process.env.MAX_PREBUY || '100');
  if (wei > BigInt(Math.round(max * 1e6)) * 10n ** 12n) return { error: 'prebuy_max', max };
  return { wei };
}
export const fromWei = w => { const s = BigInt(w).toString().padStart(19, '0'); const i = s.slice(0, -18), f = s.slice(-18).replace(/0+$/, ''); return f ? `${i}.${f.slice(0, 6)}` : i; };
export const feeText = list => list.map(f => `${f.address.toLowerCase() === HOLDERS ? 'holders' : f.address.slice(0, 6) + '…' + f.address.slice(-4)}${list.length > 1 ? ` ${f.share / 100}%` : ''}`).join(', ');

const randomHex = bytes => '0x' + [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
const SOCIAL_KEYS = { x: 'twitter', twitter: 'twitter', telegram: 'telegram', discord: 'discord', website: 'website' };
const ZERO32 = '0x' + '0'.repeat(64);

// Build (and dry-run) a launch for `from`. Returns { to, data, value, gas, predicted: { token, poolId }, image }.
// Throws montra_… if Montra would reject it (no transaction is sent here).
// prebuy: HYPE (wei) the creator spends on its own token inside the launch transaction — Montra's first buy, at the
// opening price before anyone else can trade. 0 = none.
export async function prepareMontraLaunch({ from, name, symbol, logo = '', logoBytes = null, logoType = '', description = '', socials = [], feeTo = [], prebuy = 0n, feePct = null, antiSnipe = null }){
  prebuy = BigInt(prebuy || 0); if (prebuy < 0n) throw new Error('montra_prebuy');
  if (feeTo.length > 4 || (feeTo.length && feeTo.reduce((a, f) => a + f.share, 0) !== 10000)) throw new Error('montra_fee_split');
  const factory = await montraFactory();
  const soc = {}; for (const s of socials || []){ const k = SOCIAL_KEYS[String(s.platform || '').toLowerCase()]; if (k && s.url) soc[k] = s.url; }
  const [row, fee, meta] = await Promise.all([
    pickConfig(factory, { feePct, antiSnipe }),
    publicClient.readContract({ address: factory, abi: FACTORY_ABI, functionName: 'launchFee' }),
    uploadMetadata({ name, symbol, logo, logoBytes, logoType, description, socials: soc }),
  ]);
  const params = {
    name, symbol, metadataURI: meta.metadata,
    profile: { logo: meta.image, description: description || '', socials: { telegram: soc.telegram || '', twitter: soc.twitter || '', discord: soc.discord || '', website: soc.website || '', extra: '' } },
    configId: row.id, supply: 0n, salt: randomHex(32),
    feeRecipients: feeTo.map(f => f.address), feeShares: feeTo.map(f => f.share),   // empty = creator fees go to the launching wallet
    firstBuyAmount: prebuy, firstBuyMinOut: 0n,   // the first buy runs inside the launch, so nothing can trade before it
    permit: { deadline: 0n, v: 0, r: ZERO32, s: ZERO32 },
  };
  const data = encodeFunctionData({ abi: FACTORY_ABI, functionName: 'launch', args: [params] }) + builderSuffix();
  if (prebuy > 0n && !/^0x0{40}$/i.test(row.quote)) throw new Error('montra_prebuy_quote');
  const value = BigInt(fee) + prebuy;   // launch fee + first buy, both in native HYPE

  let predicted = null;
  try {
    const sim = await publicClient.call({ account: from, to: factory, data, value });
    const [token, poolId] = decodeFunctionResult({ abi: FACTORY_ABI, functionName: 'launch', data: sim.data });
    predicted = { token, poolId };
  } catch (e) {
    const m = String(e?.shortMessage || e?.message || e);
    if (/insufficient funds/i.test(m)) throw new Error('insufficient funds');
    throw new Error(`montra_rejected: ${m.slice(0, 160)}`);
  }
  const gas = await publicClient.estimateGas({ account: from, to: factory, data, value }).then(g => g * 13n / 10n).catch(() => undefined);
  return { to: factory, data, value, gas, predicted, image: meta.image, launchFee: BigInt(fee), prebuy, feePct: row.feePct ?? null };
}

// After the launch transaction: confirm it and read the token address from the factory's TokenLaunched log
// (token is its first indexed topic); falls back to the simulated address while the receipt is pending.
export async function launchResult(txHash, predicted, factory){
  let address = predicted?.token || null, poolId = predicted?.poolId || null;
  try {
    const rc = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 40_000 });
    if (rc.status !== 'success') throw new Error('launch_reverted');
    const logs = rc.logs.filter(l => (!factory || l.address.toLowerCase() === factory.toLowerCase()) && l.topics.length === 4);
    const hit = logs.find(l => address && l.topics[1].slice(26).toLowerCase() === address.slice(2).toLowerCase()) || logs[logs.length - 1];
    if (hit){ address = '0x' + hit.topics[1].slice(26); poolId = hit.topics[3] || poolId; }
  } catch (e) { if (e.message === 'launch_reverted') throw e; }
  return { txHash, address, poolId };
}

// Launch from an Inkbot (Privy) wallet. send(tx) signs and broadcasts { to, data, value, gas } and returns the hash.
export async function launchOnMontra({ wallet, send, ...opts }){
  const tx = await prepareMontraLaunch({ from: wallet.address, ...opts });
  const txHash = await send({ to: tx.to, data: tx.data, value: tx.value, gas: tx.gas, montra: true });
  return launchResult(txHash, tx.predicted, tx.to);
}

export async function balanceOf(address){ return publicClient.getBalance({ address }); }

/* ---------- Montra public API: token details (logo, creator) for lists and token pages ---------- */
const infoCache = new Map();
export async function montraToken(address){
  const k = address.toLowerCase(), hit = infoCache.get(k);
  if (hit && Date.now() - hit.at < 120_000) return hit.v;
  let v = null;
  try {
    const r = await fetch(`${MONTRA_API}/api/tokens/${k}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (r.ok) v = await r.json();
  } catch {}
  infoCache.set(k, { at: Date.now(), v });
  if (infoCache.size > 2000) infoCache.delete(infoCache.keys().next().value);
  return v;
}
