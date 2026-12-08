// Sign in with X (OAuth 2.0 + PKCE). The session lives in a signed, HTTP-only cookie — no database.
//   GET  /api/x/login     → redirect to X
//   GET  /api/x/callback  → X sends the user back here; we read their profile and set the session
//   GET  /api/x/me        → { configured, user }
//   POST /api/x/logout    → clears the session
//   POST /api/x/launch    → launch a token on Montra (Elysium) from the user's Inkbot wallet
//   POST /api/x/swap      → buy or sell a Montra token from the agent wallet (LaunchRouter)
//   GET  /api/x/fees      → creator fees waiting in Montra pools for the user's agent wallet
//   POST /api/x/claim     → claim one pool's creator fees into the agent wallet
//   POST /api/x/withdraw  → send HYPE or a token from the user's Inkbot wallet to another address
// With PRIVY_APP_ID/PRIVY_APP_SECRET set, every X login gets (or finds) its own Elysium wallet.
// Env: X_CLIENT_ID, X_CLIENT_SECRET (from developer.x.com), SESSION_SECRET (any long random text),
//      optional X_CALLBACK_URL (defaults to https://<your-domain>/api/x/callback).
import { createHmac, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { privyConfigured, ensureWallet, sendTx } from './privy.js';
import { getWallet } from './privy.js';
import { RPC } from './chain.js';

const AUTH = 'https://x.com/i/oauth2/authorize';
const TOKEN = 'https://api.x.com/2/oauth2/token';
const ME = 'https://api.x.com/2/users/me?user.fields=profile_image_url,verified';
const SESSION = 'hp_x', FLOW = 'hp_x_flow', DAY = 86400;

const b64u = buf => Buffer.from(buf).toString('base64url');
const configured = () => !!(process.env.X_CLIENT_ID && process.env.SESSION_SECRET);

function sign(obj){
  const body = b64u(JSON.stringify(obj));
  const mac = createHmac('sha256', process.env.SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verify(tok){
  if (!tok || !tok.includes('.')) return null;
  const [body, mac] = tok.split('.');
  const want = createHmac('sha256', process.env.SESSION_SECRET).update(body).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try { const o = JSON.parse(Buffer.from(body, 'base64url').toString()); return o.exp && o.exp > Date.now()/1000 ? o : null; } catch { return null; }
}
function cookies(request){
  const out = {}; for (const p of (request.headers.get('cookie') || '').split(';')){ const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i+1).trim()); }
  return out;
}
const cookie = (name, val, maxAge, secure) => `${name}=${encodeURIComponent(val)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });
const redirect = (to, setCookies = []) => { const h = new Headers({ location: to, 'cache-control': 'no-store' }); setCookies.forEach(c => h.append('set-cookie', c)); return new Response(null, { status: 302, headers: h }); };

function origin(request){
  const u = new URL(request.url);
  const proto = request.headers.get('x-forwarded-proto') || u.protocol.replace(':', '');
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || u.host;
  return `${proto}://${host}`;
}
const callbackUrl = request => process.env.X_CALLBACK_URL || `${origin(request)}/api/x/callback`;

export async function handleX(request, action){
  const secure = origin(request).startsWith('https');
  if (action === 'me'){
    if (!configured()) return json({ configured: false, user: null });
    const s = verify(cookies(request)[SESSION]);
    if (!s) return json({ configured: true, user: null });
    const { wid, ...user } = s.user;
    return json({ configured: true, wallets: privyConfigured(), user });
  }
  if (action === 'logout'){
    if (request.method !== 'POST') return json({ error: 'method' }, 405);
    return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION, '', 0, secure) });
  }
  if (action === 'withdraw') return withdraw(request);
  if (action === 'fees') return fees(request);
  if (action === 'claim') return claim(request);
  if (action === 'swap') return swap(request);
  if (action === 'launch') return launch(request);
  if (!configured()) return redirect('/app#x-not-configured');

  if (action === 'login'){
    // always start on the same domain as the callback, or X rejects the request and the cookie is lost
    if (process.env.X_CALLBACK_URL){
      const want = new URL(process.env.X_CALLBACK_URL).origin;
      if (want !== origin(request)) return redirect(`${want}/api/x/login`);
    }
    const verifier = b64u(randomBytes(48)), state = b64u(randomBytes(18));
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const p = new URLSearchParams({ response_type: 'code', client_id: process.env.X_CLIENT_ID, redirect_uri: callbackUrl(request),
      scope: 'users.read tweet.read', state, code_challenge: challenge, code_challenge_method: 'S256' });
    const flow = sign({ state, verifier, exp: Math.floor(Date.now()/1000) + 600 });
    return redirect(`${AUTH}?${p}`, [cookie(FLOW, flow, 600, secure)]);
  }

  if (action === 'callback'){
    const u = new URL(request.url), clear = cookie(FLOW, '', 0, secure);
    if (u.searchParams.get('error')) return redirect('/app#x-cancelled', [clear]);
    const flow = verify(cookies(request)[FLOW]);
    const code = u.searchParams.get('code'), state = u.searchParams.get('state');
    if (!flow || !code || state !== flow.state) return redirect('/app#x-failed', [clear]);
    try {
      const headers = { 'content-type': 'application/x-www-form-urlencoded' };
      const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl(request), code_verifier: flow.verifier, client_id: process.env.X_CLIENT_ID });
      if (process.env.X_CLIENT_SECRET) headers.authorization = 'Basic ' + Buffer.from(`${process.env.X_CLIENT_ID}:${process.env.X_CLIENT_SECRET}`).toString('base64');
      const t = await fetch(TOKEN, { method: 'POST', headers, body });
      const tj = await t.json().catch(() => ({}));
      if (!t.ok || !tj.access_token) { console.error('[x] token', t.status, JSON.stringify(tj).slice(0, 300)); return redirect('/app#x-failed', [clear]); }
      const m = await fetch(ME, { headers: { authorization: `Bearer ${tj.access_token}` } });
      const mj = await m.json().catch(() => ({}));
      const d = mj.data; if (!m.ok || !d) { console.error('[x] me', m.status, JSON.stringify(mj).slice(0, 300)); return redirect('/app#x-failed', [clear]); }
      const user = { id: d.id, username: d.username, name: d.name, image: (d.profile_image_url || '').replace('_normal', '_bigger'), verified: !!d.verified };
      if (privyConfigured()){
        try { const w = await ensureWallet(d.id); user.wallet = w.address; user.wid = w.id; }
        catch (e) { console.error('[x] wallet', e.message); }
      }
      // we keep only the public profile — the access token is not stored
      const session = sign({ user, exp: Math.floor(Date.now()/1000) + 30*DAY });
      return redirect('/app#home', [clear, cookie(SESSION, session, 30*DAY, secure)]);
    } catch (e) { console.error('[x] callback', e.message); return redirect('/app#x-failed', [clear]); }
  }
  return json({ error: 'not_found' }, 404);
}

const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a || '');
const pad = h => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
async function withdraw(request){
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!configured() || !privyConfigured()) return json({ error: 'not_configured' }, 503);
  // only from our own pages (cookie is SameSite=Lax, plus an origin check)
  const o = request.headers.get('origin'); if (o && o !== origin(request)) return json({ error: 'bad_origin' }, 403);
  const s = verify(cookies(request)[SESSION]); if (!s || !s.user.wid) return json({ error: 'login_required' }, 401);
  let b; try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const to = String(b.to || ''), token = String(b.token || ''), amount = String(b.amount || '');
  if (!isAddr(to)) return json({ error: 'bad_to' }, 400);
  if (!/^\d{1,78}$/.test(amount) || BigInt(amount) <= 0n) return json({ error: 'bad_amount' }, 400);
  if (token && !isAddr(token)) return json({ error: 'bad_token' }, 400);
  const tx = token ? { to: token, data: '0xa9059cbb' + pad(to) + pad(BigInt(amount).toString(16)), value: 0 } : { to, data: '0x', value: amount };
  try { const hash = await sendTx(s.user.wid, tx, s.user.wallet); return json({ hash }); }
  catch (e) { console.error('[x] withdraw', e.message); return json({ error: 'send_failed', detail: String(e.message).slice(0, 200) }, 502); }
}

async function fees(request){
  if (!configured() || !privyConfigured()) return json({ error: 'not_configured' }, 503);
  const s = verify(cookies(request)[SESSION]); if (!s || !s.user.wallet) return json({ error: 'login_required' }, 401);
  try { const { listFees } = await import('./claim.js'); return json({ wallet: s.user.wallet, pools: await listFees(s.user.wallet) }); }
  catch (e) { console.error('[x] fees', e.message); return json({ error: 'fees_unavailable' }, 502); }
}
async function waitReceipt(hash, ms = 30_000){
  const { publicClient } = await import('./montra.js');
  return publicClient.waitForTransactionReceipt({ hash, timeout: ms }).catch(() => null);
}
async function swap(request){
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!configured() || !privyConfigured()) return json({ error: 'not_configured' }, 503);
  const o = request.headers.get('origin'); if (o && o !== origin(request)) return json({ error: 'bad_origin' }, 403);
  const s = verify(cookies(request)[SESSION]); if (!s || !s.user.wid || !s.user.wallet) return json({ error: 'login_required' }, 401);
  let b; try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const token = String(b.token || ''), side = b.side === 'sell' ? 'sell' : 'buy', amount = String(b.amount || '');
  if (!isAddr(token)) return json({ error: 'bad_token' }, 400);
  if (!/^\d{1,38}$/.test(amount) || BigInt(amount) <= 0n || BigInt(amount) >= (1n << 128n)) return json({ error: 'bad_amount' }, 400);
  try {
    const { swapTxs } = await import('./trade.js');
    const { txs, out, minOut } = await swapTxs(s.user.wallet, token, side, BigInt(amount), b.slippage);
    let approvalHash = null;
    for (const tx of txs){
      if (tx.approve){
        approvalHash = await sendTx(s.user.wid, tx, s.user.wallet);
        const rc = await waitReceipt(approvalHash);
        if (!rc) return json({ error: 'approval_pending', approvalHash }, 202);
        if (rc.status !== 'success') return json({ error: 'approval_failed', approvalHash }, 502);
        continue;
      }
      const hash = await sendTx(s.user.wid, tx, s.user.wallet);
      return json({ hash, approvalHash, out: out.toString(), minOut: minOut.toString() });
    }
    return json({ error: 'swap_failed' }, 502);
  } catch (e) {
    const m = String(e?.shortMessage || e?.message || e); console.error('[x] swap', m);
    return json({ error: /insufficient funds/i.test(m) ? 'insufficient_funds' : /^trade_/.test(m) ? m : 'swap_failed', detail: m.slice(0, 200) }, 502);
  }
}

const lastClaim = new Map();
async function claim(request){
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!configured() || !privyConfigured()) return json({ error: 'not_configured' }, 503);
  const o = request.headers.get('origin'); if (o && o !== origin(request)) return json({ error: 'bad_origin' }, 403);
  const s = verify(cookies(request)[SESSION]); if (!s || !s.user.wid || !s.user.wallet) return json({ error: 'login_required' }, 401);
  let b; try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const token = String(b.token || ''); if (!isAddr(token)) return json({ error: 'bad_token' }, 400);
  if (Date.now() - (lastClaim.get(s.user.id) || 0) < 20_000) return json({ error: 'cooldown' }, 429);
  lastClaim.set(s.user.id, Date.now());
  try {
    const { claimTx } = await import('./claim.js');
    const c = await claimTx(s.user.wallet, token);
    const hash = await sendTx(s.user.wid, c.tx, s.user.wallet);
    return json({ hash, amount: c.amount.toString(), quote: c.lane.quote });
  } catch (e) {
    const m = String(e?.message || e); console.error('[x] claim', m);
    return json({ error: /^claim_(no_pool|not_recipient|nothing)$/.test(m) ? m : 'claim_failed', detail: m.slice(0, 200) }, /^claim_/.test(m) ? 400 : 502);
  }
}

const lastLaunch = new Map();
async function launch(request){
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!configured() || !privyConfigured()) return json({ error: 'not_configured' }, 503);
  const o = request.headers.get('origin'); if (o && o !== origin(request)) return json({ error: 'bad_origin' }, 403);
  const s = verify(cookies(request)[SESSION]); if (!s || !s.user.wid || !s.user.wallet) return json({ error: 'login_required' }, 401);
  let b; try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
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
  const prev = lastLaunch.get(s.user.id) || 0;
  if (Date.now() - prev < 10 * 60_000) return json({ error: 'cooldown' }, 429);
  try {
    const { launchToken, balanceOf } = await import('./deploy.js');
    const minWei = BigInt(Math.round(Number(process.env.MIN_HYPE || '0.005') * 1e18));
    if ((await balanceOf(s.user.wallet)) < minWei + pb.wei) return json({ error: 'low_balance' }, 402);
    lastLaunch.set(s.user.id, Date.now());
    const r = await launchToken({ id: s.user.wid, address: s.user.wallet }, { name, symbol, imageBytes: imgBuf, imageType: m[1], description, socials, feeTo: fee.list, prebuy: pb.wei, feePct, antiSnipe });
    console.log('[x] launch ok', symbol, r.address, r.txHash);
    return json(r);
  } catch (e) {
    lastLaunch.delete(s.user.id);
    const m = String(e?.shortMessage || e?.message || e);
    console.error('[x] launch', m);
    return json({ error: /insufficient funds/i.test(m) ? 'low_balance' : /^montra_fee_tier|^montra_antisnipe/.test(m) ? 'fee_tier_unavailable' : /^montra_prebuy_quote/.test(m) ? 'prebuy_unavailable' : /^montra_no_native_row|^montra_no_enabled_config/.test(m) ? 'launch_closed' : /^montra_upload/.test(m) ? 'upload_failed' : /^montra_rejected/.test(m) ? 'launch_rejected' : 'launch_failed', detail: m.slice(0, 200) }, 502);
  }
}
