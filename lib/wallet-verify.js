// Connect wallet, step 2 of 2: prove the visitor owns the address by signing a short message.
// POST /api/wallet/verify { address, message, signature } → { ok: true } when the signature matches.
// Uses viem's verifyMessage through an Elysium public client, so smart wallets (ERC-1271 / ERC-6492,
// e.g. Coinbase Smart Wallet) verify as well as normal wallets. Signing is free: no transaction, no gas.
const isAddr = s => /^0x[0-9a-fA-F]{40}$/.test(s || '');
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
let client = null;
async function publicClient(){
  if (client) return client;
  const { createPublicClient, http } = await import('viem');
  const { chain, RPC } = await import('./chain.js');
  client = createPublicClient({ chain, transport: http(RPC) });
  return client;
}

// Checks a "Welcome to Inkbot!" signature: right wallet, Elysium, this host, issued within maxAgeMs.
// Returns 'ok' | 'bad_request' | 'bad_message' | 'bad_signature' (throws if the RPC is unreachable).
export async function checkWalletProof(request, { address, message, signature } = {}, maxAgeMs = 10 * 60_000){
  if (!isAddr(address) || typeof message !== 'string' || message.length > 1000 || !/^0x[0-9a-fA-F]+$/.test(signature || '') || signature.length > 20000)
    return 'bad_request';
  const host = new URL(request.url).host || request.headers.get('host') || '';
  const issued = Date.parse((message.match(/^Issued: (.+)$/m) || [])[1] || '');
  if (!message.startsWith('Welcome to Inkbot!') || !message.includes(`Wallet: ${address}`) || !/^Chain ID: 99901$/m.test(message)
      || (host && !message.includes(host)) || !(Math.abs(Date.now() - issued) < maxAgeMs))
    return 'bad_message';
  const ok = await (await publicClient()).verifyMessage({ address, message, signature });
  return ok ? 'ok' : 'bad_signature';
}

export async function handleWalletVerify(request){
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  let b; try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  try {
    const r = await checkWalletProof(request, b || {});
    if (r === 'ok') return json({ ok: true });
    return json({ error: r }, r === 'bad_signature' ? 401 : 400);
  } catch (e) {
    console.error('[wallet-verify]', e.message);
    return json({ error: 'verify_failed' }, 502);
  }
}
