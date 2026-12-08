// POST /api/rpc — read-only JSON-RPC proxy to Elysium for the browser (balances, token info, receipts).
// The public RPC can block browser requests (CORS) and is rate limited; going through the server fixes both,
// and lets RPC_URL point to a provider (Alchemy etc.) without exposing its key. Writes are never forwarded:
// browser-wallet transactions are sent by the wallet itself.
import { RPC } from './chain.js';

const ALLOWED = new Set(['eth_chainId', 'eth_blockNumber', 'eth_getBalance', 'eth_call', 'eth_getTransactionReceipt',
  'eth_getTransactionByHash', 'eth_getCode', 'eth_estimateGas', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_getBlockByNumber']);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const hits = new Map();
function limited(ip){
  const now = Date.now(), h = hits.get(ip) || { t: now, n: 0 };
  if (now - h.t > 60_000){ h.t = now; h.n = 0; }
  h.n++; hits.set(ip, h); if (hits.size > 5000) hits.clear();
  return h.n > (Number(process.env.RPC_RATE_LIMIT) || 240);   // requests per visitor per minute
}

export async function handleRpc(request, ip = 'anon'){
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (limited(ip)) return json({ jsonrpc: '2.0', id: null, error: { code: 429, message: 'rate_limited' } }, 429);
  let b; try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const list = Array.isArray(b) ? b : [b];
  if (!list.length || list.length > 20 || list.some(x => !x || !ALLOWED.has(x.method)))
    return json({ jsonrpc: '2.0', id: b?.id ?? null, error: { code: -32601, message: 'method_not_allowed' } }, 400);
  try {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b), signal: AbortSignal.timeout(15_000) });
    const text = await r.text();
    return new Response(text, { status: r.ok ? 200 : 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[rpc]', e.message);
    return json({ jsonrpc: '2.0', id: b?.id ?? null, error: { code: -32603, message: 'rpc_unavailable' } }, 502);
  }
}
