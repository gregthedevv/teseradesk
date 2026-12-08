// Privy server wallets — one Elysium wallet per X account, found by external id "x-<X user id>".
// Env: PRIVY_APP_ID, PRIVY_APP_SECRET (dashboard.privy.io). Keep the secret private: it controls every user wallet.
import { createPublicClient, http } from 'viem';
import { CHAIN_ID, chain, RPC, SEND_RPC } from './chain.js';
const client = createPublicClient({ chain, transport: http(RPC) });
const API = 'https://api.privy.io/v1';
export const privyConfigured = () => !!(process.env.PRIVY_APP_ID && process.env.PRIVY_APP_SECRET);

function headers(){
  const auth = Buffer.from(`${process.env.PRIVY_APP_ID}:${process.env.PRIVY_APP_SECRET}`).toString('base64');
  return { authorization: `Basic ${auth}`, 'privy-app-id': process.env.PRIVY_APP_ID, 'content-type': 'application/json' };
}
async function call(path, init = {}){
  const r = await fetch(API + path, { ...init, headers: { ...headers(), ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data: j };
}
export const externalId = xUserId => `x-${String(xUserId).replace(/[^0-9]/g, '')}`;

// existing wallet for this X user, or null
export async function getWallet(xUserId){
  const r = await call(`/wallets/ext_wal_${externalId(xUserId)}`);
  if (r.ok && r.data && r.data.address) return { id: r.data.id, address: r.data.address };
  if (r.status === 404) return null;
  throw new Error(`privy_get_${r.status}`);
}

// get or create (safe to call on every login)
export async function ensureWallet(xUserId){
  const found = await getWallet(xUserId);
  if (found) return found;
  const r = await call('/wallets', { method: 'POST', body: JSON.stringify({ chain_type: 'ethereum', external_id: externalId(xUserId) }) });
  if (r.ok && r.data.address) return { id: r.data.id, address: r.data.address };
  const again = await getWallet(xUserId); // created concurrently
  if (again) return again;
  throw new Error(`privy_create_${r.status}`);
}

// Send a transaction on Elysium from a user wallet; returns the tx hash.
// Elysium has no public mempool and Privy does not broadcast to it, so Privy only SIGNS (eth_signTransaction)
// and the signed transaction is sent through Montra's RPC (SEND_RPC) for launches, or ELYSIUM_RPC_URL otherwise.
export async function sendTx(walletId, tx, from){
  const hex = v => '0x' + BigInt(v).toString(16);
  const address = from || (await call(`/wallets/${walletId}`)).data?.address;
  if (!address) throw new Error('privy_wallet_unknown');
  const [nonce, fees, gas] = await Promise.all([
    client.getTransactionCount({ address, blockTag: 'pending' }),
    client.estimateFeesPerGas().catch(async () => { const p = await client.getGasPrice(); return { maxFeePerGas: p * 2n, maxPriorityFeePerGas: 0n }; }),
    tx.gas ? Promise.resolve(BigInt(tx.gas)) : client.estimateGas({ account: address, to: tx.to, data: tx.data || '0x', value: BigInt(tx.value || 0) }).then(g => g * 13n / 10n),
  ]);
  const transaction = { from: address, to: tx.to, data: tx.data || '0x', value: hex(tx.value || 0), chain_id: CHAIN_ID, nonce, type: 2,
    gas_limit: hex(gas), max_fee_per_gas: hex(fees.maxFeePerGas), max_priority_fee_per_gas: hex(fees.maxPriorityFeePerGas ?? 0n) };
  const r = await call(`/wallets/${walletId}/rpc`, { method: 'POST', body: JSON.stringify({
    method: 'eth_signTransaction', params: { transaction } }) });   // eth_signTransaction takes only method + params
  const signed = r.data?.data?.signed_transaction || r.data?.signed_transaction;
  if (!r.ok || !signed) throw new Error(r.data?.error || r.data?.message || `privy_sign_${r.status}`);
  // Montra's RPC only delivers Montra transactions; anything else (withdrawals) goes to ELYSIUM_RPC_URL
  const res = await fetch(tx.montra ? SEND_RPC : RPC, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [signed] }), signal: AbortSignal.timeout(20_000) });
  const j = await res.json().catch(() => ({}));
  if (!j.result && tx.montra && /scope/i.test(j.error?.message || '') && RPC !== SEND_RPC){   // Montra's RPC refused it: try the general RPC
    const r2 = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [signed] }), signal: AbortSignal.timeout(20_000) });
    const j2 = await r2.json().catch(() => ({}));
    if (j2.result) return j2.result;
  }
  if (!j.result) throw new Error(`send_failed: ${j.error?.message || res.status}`);
  return j.result;
}
