// POST /api/launch/prepare — launch a token on Montra (Elysium) from the visitor's OWN browser wallet (MetaMask, Rabby, …).
// The server checks the wallet's "Welcome to Inkbot!" signature, uploads the logo and metadata to Montra, builds the
// launch transaction (with Inkbot's builder code) and dry-runs it from that address. The browser wallet then signs and
// sends it, so Inkbot never holds the funds and the visitor pays Montra's launch fee and gas directly.
import { checkWalletProof } from './wallet-verify.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const recent = new Map();
const tooMany = key => { const now = Date.now(), l = (recent.get(key) || []).filter(t => now - t < 10 * 60_000); recent.set(key, l); if (recent.size > 5000) recent.clear(); return l.length >= 3; };

export async function handleLaunchPrepare(request, ip = 'anon'){
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const o = request.headers.get('origin'); if (o && o !== new URL(request.url).origin) return json({ error: 'bad_origin' }, 403);
  const { prepareMontraLaunch } = await import('./montra.js');
  let b; try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const address = String(b.address || '');
  let proof;
  try { proof = await checkWalletProof(request, { address, message: b.message, signature: b.signature }, 24 * 3600_000); }
  catch (e) { console.error('[launch-wallet] verify', e.message); return json({ error: 'verify_failed' }, 502); }
  if (proof !== 'ok') return json({ error: 'wallet_not_verified' }, 401);

  const name = String(b.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
  const symbol = String(b.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const description = String(b.description || '').trim().slice(0, 500);
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.imageData || ''));
  if (!name) return json({ error: 'bad_name' }, 400);
  if (!symbol) return json({ error: 'bad_symbol' }, 400);
  if (!m) return json({ error: 'image_required' }, 400);
  const imgBuf = Buffer.from(m[2], 'base64');
  if (imgBuf.length < 100 || imgBuf.length > 1_500_000) return json({ error: 'bad_image' }, 400);
  const socials = (Array.isArray(b.socials) ? b.socials : []).slice(0, 3)
    .filter(x => x && /^https:\/\//i.test(String(x.url || '')) && ['x', 'website', 'telegram'].includes(x.platform))
    .map(x => ({ platform: x.platform, url: String(x.url).slice(0, 200) }));
  const { parseFeeTo, parsePrebuy } = await import('./montra.js');
  const fee = parseFeeTo(String(b.feeTo || '').slice(0, 400));
  if (fee.error) return json({ error: fee.error }, 400);
  const pb = parsePrebuy(b.prebuy);
  if (pb.error) return json({ error: pb.error, max: pb.max }, 400);
  const feePct = b.fee == null || b.fee === '' ? null : Number(b.fee);
  if (feePct != null && ![1, 2, 3, 5, 10].includes(feePct)) return json({ error: 'bad_fee_tier' }, 400);
  const antiSnipe = typeof b.antiSnipe === 'boolean' ? b.antiSnipe : null;
  if (tooMany(address.toLowerCase()) || tooMany('ip:' + ip)) return json({ error: 'cooldown' }, 429);

  [address.toLowerCase(), 'ip:' + ip].forEach(k => recent.get(k).push(Date.now()));

  try {
    const tx = await prepareMontraLaunch({ from: address, name, symbol, logoBytes: imgBuf, logoType: m[1], description, socials, feeTo: fee.list, prebuy: pb.wei, feePct, antiSnipe });
    return json({ tx: { to: tx.to, data: tx.data, value: tx.value.toString(), gas: tx.gas ? tx.gas.toString() : null }, predicted: tx.predicted, image: tx.image });
  } catch (e) {
    const msg = String(e?.message || e);
    console.error('[launch-wallet]', msg);
    return json({ error: /insufficient funds/i.test(msg) ? 'low_balance' : /^montra_fee_tier|^montra_antisnipe/.test(msg) ? 'fee_tier_unavailable' : /^montra_prebuy_quote/.test(msg) ? 'prebuy_unavailable' : /^montra_no_native_row|^montra_no_enabled_config/.test(msg) ? 'launch_closed' : /^montra_upload/.test(msg) ? 'upload_failed' : /^montra_rejected/.test(msg) ? 'launch_rejected' : 'launch_failed', detail: msg.slice(0, 200) }, 502);
  }
}

// GET /api/launch/options — the fee-per-trade tiers and anti-snipe choices Montra offers right now on HYPE launches
export async function handleLaunchOptions(){
  try {
    const { launchOptions } = await import('./montra.js');
    return new Response(JSON.stringify(await launchOptions()), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60, s-maxage=300' } });
  } catch (e) {
    console.error('[launch-options]', e.message);
    return new Response(JSON.stringify({ tiers: [1], antiSnipe: [], error: 'options_unavailable' }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
}
