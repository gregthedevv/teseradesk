// Inkbot X bot — runs 24/7 (Railway / Render).
// AI agent: with ANTHROPIC_API_KEY set, any mention in plain language is handled by Claude (prices, trending,
// wallet balance, how-to, and launching a token when clearly asked). Without the key it works as before.
// Classic command (always works, no AI needed):
//   @YourBot deploy Token Name ticker $TICKER [tax 3] [antisnipe on] [prebuy 0.1] [fee to 0xADDRESS]
//   tax = Montra's fee per trade (1, 2, 3, 5 or 10%, default 1%)   (e.g. @askinkbot deploy MoonCat ticker $MCAT)   (attach an image to use it as the logo)
//   fee to 0xA → all creator fees to 0xA · fee to holders → the token pays its holders
//   fee to 0xA 70, 0xB 30 → split (2–4 slots, percentages add up to 100; "holders" can be one slot)
// The token is launched on Montra (Elysium) from the author's own Inkbot wallet (created when they connect X
// on the website), so the author pays the launch fee + gas, is the token creator, and the launch shows on Montra.
import fs from 'node:fs';
import http from 'node:http';
import { launchOnMontra, publicClient, parseFeeTo, feeText, parsePrebuy, fromWei } from './montra.js';
import { CHAIN_NAME } from './chain.js';
import * as X from './x.js';
import { getWallet, sendTx } from './privy.js';
import { runAgent, aiEnabled, marketTools, PRODUCT_FACTS, SAFETY } from './agent.js';
import { market } from './market.js';

const NEED = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET', 'PRIVY_APP_ID', 'PRIVY_APP_SECRET'];
const missing = NEED.filter(k => !process.env[k]);
if (missing.length) { console.error('Missing environment variables:', missing.join(', ')); process.exit(1); }

const POLL = Math.max(20, Number(process.env.POLL_SECONDS) || 60) * 1000;
const MIN_HYPE = Number(process.env.MIN_HYPE || '0.005');          // HYPE the author's wallet must hold (launch fee + gas)
const COOLDOWN = (Number(process.env.COOLDOWN_MINUTES) || 10) * 60_000; // one launch per author per N minutes
const SITE_URL = (process.env.SITE_URL || 'https://www.askinkbot.app').replace(/\/$/, ''); // link in launch replies
const STATE = process.env.STATE_FILE || './state.json';
// AI usage limits (cost control): per author and global
const AI_COOLDOWN = (Number(process.env.AI_COOLDOWN_SECONDS) || 20) * 1000;
const AI_DAILY = Number(process.env.AI_DAILY_LIMIT_PER_USER) || 30;
const AI_HOURLY = Number(process.env.AI_MAX_PER_HOUR) || 300;
const aiUse = new Map(); let aiHour = { t: 0, n: 0 };
function aiAllowed(author){
  const now = Date.now(), day = new Date().toISOString().slice(0, 10);
  const u = aiUse.get(author) || { last: 0, day, n: 0 };
  if (u.day !== day){ u.day = day; u.n = 0; }
  if (now - aiHour.t > 3_600_000) aiHour = { t: now, n: 0 };
  if (now - u.last < AI_COOLDOWN) return 'cooldown';
  if (u.n >= AI_DAILY) return 'daily';
  if (aiHour.n >= AI_HOURLY) return 'busy';
  u.last = now; u.n++; aiHour.n++; aiUse.set(author, u); return 'ok';
}

/* ---------- small persistent state (last handled mention) ---------- */
let state = {}; try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch {}
const save = () => { try { fs.writeFileSync(STATE, JSON.stringify(state)); } catch (e) { console.error('[state]', e.message); } };
const lastLaunch = new Map(), handled = new Set();

/* ---------- command parsing ---------- */
function parse(text, botName){
  const t = text.replace(/https?:\/\/\S+/g, ' ').trim();
  if (!new RegExp(`@${botName}\\b`, 'i').test(t)) return null;             // must tag the bot explicitly
  const body = t.replace(/(^|\s)@\w+/g, ' ').replace(/\s+/g, ' ').trim();
  const m = body.match(/\b(deploy|launch|create)\b(.*)$/i); if (!m) return null;
  let rest = m[2];
  // optional "tax 3" (or "tax 3%"): Montra's fee per trade — 1, 2, 3, 5 or 10% — paid on every buy and sell
  let feePct = null;
  const tm = rest.match(/\b(?:tax|trade\s*fee)\s*[:=]?\s*(\d{1,2}(?:[.,]\d+)?)\s*%?(?:\s*\/\s*\d{1,2}\s*%?)?/i);
  if (tm){ if (/\//.test(tm[0])) return { error: 'tax_split' }; feePct = Number(tm[1].replace(',', '.')); if (![1, 2, 3, 5, 10].includes(feePct)) return { error: 'tax_tier' }; rest = rest.replace(tm[0], ' '); }
  // optional "antisnipe on|off"
  let antiSnipe = null;
  const am = rest.match(/\banti[-\s]?snipe\s*[:=]?\s*(on|off|yes|no)\b/i);
  if (am){ antiSnipe = /^(on|yes)$/i.test(am[1]); rest = rest.replace(am[0], ' '); }
  // optional "fee to 0xA" / "fee to 0xA 70, 0xB 30": who receives the creator fees (default: the author's agent wallet)
  // optional "prebuy 0.1": HYPE the author spends on the token inside the launch itself (Montra's first buy)
  let prebuy = 0n;
  const pm = rest.match(/\b(?:pre-?buy|first\s*buy|dev\s*buy)\s*[:=]?\s*(\d{1,6}(?:[.,]\d{1,18})?)\s*(?:hype\b)?/i);
  if (pm){ const p = parsePrebuy(pm[1]); if (p.error) return { error: p.error, max: p.max }; prebuy = p.wei; rest = rest.replace(pm[0], ' '); }
  let feeTo = [];
  const fm = rest.match(/\bfees?\s+to\b[:\s]*((?:(?:0x[0-9a-fA-F]{40}|holders?\b)(?:[\s,:=%.]|\d(?!x))*(?:and\s+|&\s*)?)+)/i);
  if (fm){ const f = parseFeeTo(fm[1]); if (f.error) return { error: f.error }; feeTo = f.list; rest = rest.replace(fm[0], ' '); }
  else if (/\bfees?\s+to\b/i.test(rest)) return { error: 'fee_to_address' };
  const sym = (rest.match(/\$([A-Za-z0-9]{1,12})\b/) || rest.match(/\(([A-Za-z0-9]{1,12})\)/) || rest.match(/ticker[:\s]+([A-Za-z0-9]{1,12})/i) || [])[1];
  if (!sym) return { error: 'format' };
  let name = rest.replace(/\$[A-Za-z0-9]{1,12}\b|\([A-Za-z0-9]{1,12}\)|ticker[:\s]+[A-Za-z0-9]{1,12}/ig, ' ')
    .replace(/\b(token|coin|called|named|name|symbol|ticker|with|on elysium|on montra|on base|for me|please|pls)\b/ig, ' ').replace(/[^\p{L}\p{N} .'\-]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(a|an|the|my)\s+/i, '').slice(0, 40);
  return { symbol: sym.toUpperCase(), name: name || sym.toUpperCase(), feeTo, prebuy, feePct, antiSnipe };
}

const short = a => a.slice(0, 6) + '…' + a.slice(-4);
// X blocks crypto addresses in posts for the first 7 days after an app is authorized.
// If that happens, reply again without the address (the token page is findable on the website).
const noAddr = text => text
  .replace(/(https?:\/\/\S*?)\/?#token-0x[0-9a-fA-F]{40}/g, '$1') // keep the site link, drop the address from it
  .replace(/CA: 0x[0-9a-fA-F]{40}/g, 'Find it on Inkbot (link in bio) by searching the ticker')
  .replace(/Deposit to: 0x[0-9a-fA-F]{40}/g, 'Your deposit address is under your @username on Inkbot (link in bio)')
  .replace(/0x[0-9a-fA-F]{40}/g, '(see Inkbot, link in bio)');
// X sometimes refuses a reply (crypto addresses, too many links, spam filter). Try simpler versions before giving up,
// so the author always hears back: full text → without extra links → without addresses → a short plain line.
const plain = text => noAddr(text).replace(/https?:\/\/\S+/g, '').replace(/\b[\w-]+\.(?:xyz|app|com)\/\S*/g, '').replace(/\n{3,}/g, '\n\n').trim();
const say = async (id, text) => {
  const tries = [text, text.replace(/\n?Montra: \S+/g, ''), noAddr(text), plain(text)].filter((t, i, a) => t && a.indexOf(t) === i);
  for (let i = 0; i < tries.length; i++){
    try { await X.reply(id, tries[i]); if (i) console.log(`[reply] sent fallback #${i}`); return true; }
    catch (e) {
      console.error(`[reply] attempt ${i + 1} failed`, e.message);
      if (e.status === 429 || e.status === 401) return false;   // rate limit / auth: a simpler text will not help
    }
  }
  return false;
};

// Launch a token on Montra from the author's wallet and reply on X. Returns a short status for the AI.
async function deploy(tw, botName, media, cmd){
  const author = tw.author_id;
  const prev = lastLaunch.get(author) || 0;
  if (Date.now() - prev < COOLDOWN){ await say(tw.id, `One launch every ${COOLDOWN/60000} minutes per account. Please try again a little later.`); return 'cooldown'; }

  const wallet = await getWallet(author);
  if (!wallet){ await say(tw.id, `You don't have an Inkbot wallet yet. Connect your X account on the Inkbot website (link in our bio) and your wallet is created instantly.`); return 'no_wallet'; }
  const bal = await publicClient.getBalance({ address: wallet.address });
  const need = BigInt(Math.round(MIN_HYPE * 1e6)) * 10n ** 12n + (cmd.prebuy || 0n);
  if (bal < need){ await say(tw.id, `Your Inkbot wallet needs at least ${fromWei(need)} HYPE on ${CHAIN_NAME} for the launch fee and gas${cmd.prebuy ? ` plus your ${fromWei(cmd.prebuy)} HYPE prebuy` : ''}.\nDeposit to: ${wallet.address}`); return 'low_balance'; }

  const photo = (tw.attachments?.media_keys || []).map(k => media.get(k)).find(m => m && m.type === 'photo' && m.url);
  lastLaunch.set(author, Date.now());
  console.log(`[launch] ${cmd.name} ($${cmd.symbol}) for ${author} from ${wallet.address}`);
  try {
    const res = await launchOnMontra({ wallet, send: tx => sendTx(wallet.id, tx, wallet.address), name: cmd.name, symbol: cmd.symbol,
      logo: photo ? photo.url : '', description: 'Launched on X via Inkbot', feeTo: cmd.feeTo || [], prebuy: cmd.prebuy || 0n, feePct: cmd.feePct ?? null, antiSnipe: cmd.antiSnipe ?? null });
    const ca = res?.address;
    console.log(`[launch] ok ${cmd.symbol} ${ca} tx ${res.txHash}`);
    const fees = (cmd.feeTo?.length ? `\nFees to: ${feeText(cmd.feeTo)}` : '') + (cmd.prebuy ? `\nPrebuy: ${fromWei(cmd.prebuy)} HYPE` : '') + (cmd.feePct ? `\nTax: ${cmd.feePct}%` : '');
    await say(tw.id, ca ? `$${cmd.symbol} is live on ${CHAIN_NAME}\n\nCA: ${ca}${fees}\n\n${SITE_URL}/#token-${ca}`
                        : `$${cmd.symbol} was submitted to ${CHAIN_NAME}. Check your Inkbot wallet for the contract address.`);
    return 'launched';
  } catch (e) {
    lastLaunch.delete(author);
    const m = String(e?.shortMessage || e?.message || e);
    console.error('[launch] failed', m);
    const why = /insufficient funds/i.test(m) ? `not enough HYPE in your wallet for the launch fee and gas${cmd.prebuy ? ' plus the prebuy' : ''}`
      : /^montra_prebuy_quote/.test(m) ? 'prebuy is only available on HYPE launches right now'
      : /^montra_fee_tier|^montra_antisnipe/.test(m) ? 'Montra has no launch option with that tax / anti-snipe right now'
      : /^montra_no_native_row|^montra_no_enabled_config/.test(m) ? 'Montra has no open launch option right now'
      : /^montra_upload/.test(m) ? 'the logo could not be uploaded to Montra (max 2 MB)'
      : /^montra_fee_split/.test(m) ? 'the fee split must be 1–4 addresses adding up to 100%'
      : /^montra_rejected/.test(m) ? 'Montra did not accept this launch' : 'the network rejected the transaction';
    await say(tw.id, `Launch failed: ${why}. Please try again in a moment.`);
    return 'failed';
  }
}

/* ---------- AI agent reply (Claude + tools) ---------- */
const X_LIMIT = Number(process.env.REPLY_MAX_CHARS) || 280; // raise if the bot account has X Premium (long posts)
const clip = t => { t = String(t || '').trim(); return t.length <= X_LIMIT ? t : t.slice(0, X_LIMIT - 1).replace(/\s+\S*$/, '') + '…'; };

async function aiReply(tw, botName, media, parent){
  const author = tw.author_id;
  const gate = aiAllowed(author);
  if (gate === 'cooldown') return;                               // silently skip rapid-fire mentions
  if (gate === 'daily') return say(tw.id, `You've reached today's limit for questions. Try again tomorrow — launches with "deploy Name ticker $TICKER" still work.`);
  if (gate === 'busy') return say(tw.id, `I'm getting a lot of questions right now. Please try again in a few minutes.`);

  const hasImage = (tw.attachments?.media_keys || []).some(k => media.get(k)?.type === 'photo');
  const tools = [
    ...marketTools(market),
    {
      name: 'my_wallet',
      description: "The user's own Inkbot wallet on Elysium: address and HYPE balance. Use when they ask about their wallet, balance, deposit address or whether they can launch.",
      input_schema: { type: 'object', properties: {} },
      run: async () => {
        const w = await getWallet(author);
        if (!w) return { has_wallet: false, how: 'Connect X on the Inkbot website to create it.' };
        const bal = Number(await publicClient.getBalance({ address: w.address })) / 1e18;
        return { has_wallet: true, address: w.address, hype_balance: Number(bal.toFixed(6)), enough_for_launch: bal >= MIN_HYPE, min_hype_for_launch: MIN_HYPE };
      },
    },
    {
      name: 'launch_token',
      description: 'Launch a new token on Montra (Elysium) for this user, from their own wallet (they pay the launch fee and gas). ONLY call this when the user clearly and explicitly asks to launch/deploy/create a token AND gives both a name and a ticker in this message. Never guess a name or ticker; if one is missing, ask instead. This posts the result reply itself.',
      input_schema: { type: 'object', properties: {
        name: { type: 'string', description: 'Token name exactly as the user wrote it (max 40 chars)' },
        ticker: { type: 'string', description: 'Ticker, letters/numbers only, max 12' },
        tax_pct: { type: 'number', description: 'Optional: fee per trade (tax) on buys and sells — only 1, 2, 3, 5 or 10. Omit for the default 1%.' },
        prebuy: { type: 'string', description: 'Optional: HYPE amount the user wants to buy of their own token inside the launch (e.g. "0.1"), only if they asked for a prebuy / first buy / dev buy. Never invent one.' },
        fee_to: { type: 'string', description: 'Optional: who receives the creator fees, exactly as the user wrote it, e.g. "0xABC…", "holders" or "0xA 70, holders 30" (1–4 slots). Omit to send fees to the user\'s own agent wallet. Never invent an address.' },
      }, required: ['name', 'ticker'] },
      run: async ({ name, ticker, fee_to, prebuy, tax_pct }) => {
        const symbol = String(ticker || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase();
        const nm = String(name || '').replace(/[^\p{L}\p{N} .'\-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
        if (!symbol || !nm) return { error: 'name and ticker are required — ask the user' };
        const f = parseFeeTo(fee_to || '');
        if (f.error) return { error: 'fee_to is invalid: use 1–4 0x addresses, with percentages adding up to 100 when there are several — ask the user' };
        const pb = parsePrebuy(prebuy || '');
        if (pb.error) return { error: `prebuy must be a HYPE amount up to ${pb.max || 100} — ask the user` };
        if (tax_pct != null && ![1, 2, 3, 5, 10].includes(Number(tax_pct))) return { error: 'tax must be 1, 2, 3, 5 or 10% — ask the user' };
        const status = await deploy(tw, botName, media, { name: nm, symbol, feeTo: f.list, prebuy: pb.wei, feePct: tax_pct == null ? null : Number(tax_pct) });
        return { final: true, status };
      },
    },
  ];
  const system = `You are Inkbot, an AI agent on Elysium that lives on X as @${botName}. You reply to a post that mentioned you.
${PRODUCT_FACTS}
${SAFETY}
Style: reply in the same language as the user. Plain text, no markdown, no hashtags. Hard limit ${X_LIMIT} characters, so be brief: lead with the answer, at most one emoji. Use tools for any live data. If the request is unclear, ask one short question.`;
  const ctx = [parent ? `They are replying to this post: """${String(parent).slice(0, 500)}"""` : '', `Image attached: ${hasImage ? 'yes' : 'no'}`].filter(Boolean).join('\n');
  const userText = String(tw.text || '').replace(new RegExp(`@${botName}\\b`, 'ig'), '').trim().slice(0, 1000);
  try {
    const out = await runAgent({ system, tools, messages: [{ role: 'user', content: `${ctx}\n\nPost from the user:\n"""${userText}"""` }] });
    if (out.final) return;                                         // launch_token already replied
    if (out.text) await say(tw.id, clip(out.text));
  } catch (e) {
    console.error('[ai]', e.message);
  }
}

async function handle(tw, botName, media, parent){
  const cmd = parse(tw.text || '', botName);
  if (cmd && !cmd.error) return deploy(tw, botName, media, cmd);  // exact command: no AI needed
  if (cmd && /^tax_/.test(cmd.error)) return say(tw.id, cmd.error === 'tax_split'
    ? `Montra uses one tax for buys and sells. Example: @${botName} deploy MoonCat ticker $MCAT tax 3`
    : `Tax can be 1, 2, 3, 5 or 10%. Example: @${botName} deploy MoonCat ticker $MCAT tax 3`);
  if (cmd && /^prebuy_/.test(cmd.error)) return say(tw.id, cmd.error === 'prebuy_max'
    ? `Prebuy can be at most ${cmd.max} HYPE. Example: @${botName} deploy MoonCat ticker $MCAT prebuy 0.1`
    : `Write the prebuy as a HYPE amount. Example: @${botName} deploy MoonCat ticker $MCAT prebuy 0.1`);
  if (cmd && /^fee_to_/.test(cmd.error)) return say(tw.id, ({
    fee_to_address: 'For "fee to", add a full 0x address.',
    fee_to_max: 'Fees can go to at most 4 addresses.',
    fee_to_duplicate: 'Each fee address can appear only once.',
    fee_to_percent: 'When fees go to several addresses, give each a percentage and make them add up to 100 (or give none to split equally).',
  }[cmd.error]) + ` Example: @${botName} deploy MoonCat ticker $MCAT fee to 0xA… 70, 0xB… 30`);
  if (!new RegExp(`@${botName}\\b`, 'i').test(tw.text || '')) return;
  if (aiEnabled()) return aiReply(tw, botName, media, parent);
  if (!cmd) return;
  return say(tw.id, `To launch a token, post: @${botName} deploy Token Name ticker $TICKER\nAttach an image for the logo.`);
}

async function main(){
  const meRes = await X.me(); const botId = meRes.data.id, botName = meRes.data.username;
  console.log(`Inkbot bot running as @${botName} (${botId}), polling every ${POLL/1000}s · AI ${aiEnabled() ? 'on' : 'off (set ANTHROPIC_API_KEY)'}`);
  if (!state.sinceId && !state.startTime){ state.startTime = new Date(Date.now() - 60_000).toISOString(); save(); } // never replay old mentions
  for (;;){
    try {
      const q = { max_results: '50', 'tweet.fields': 'author_id,created_at,attachments,referenced_tweets', expansions: 'attachments.media_keys,referenced_tweets.id', 'media.fields': 'url,type' };
      if (state.sinceId) q.since_id = state.sinceId; else q.start_time = state.startTime;
      const r = await X.mentions(botId, q);
      const media = new Map((r.includes?.media || []).map(m => [m.media_key, m]));
      const refs = new Map((r.includes?.tweets || []).map(t => [t.id, t.text]));
      const list = (r.data || []).slice().sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
      for (const tw of list){
        if (handled.has(tw.id) || tw.author_id === botId) continue;
        handled.add(tw.id);
        const parentId = (tw.referenced_tweets || []).find(x => x.type === 'replied_to' || x.type === 'quoted')?.id;
        try { await handle(tw, botName, media, parentId ? refs.get(parentId) : null); } catch (e) { console.error('[handle]', e.message); }
        state.sinceId = tw.id; delete state.startTime; save();
      }
      if (r.meta?.newest_id && (!state.sinceId || BigInt(r.meta.newest_id) > BigInt(state.sinceId))) { state.sinceId = r.meta.newest_id; delete state.startTime; save(); }
      if (handled.size > 5000) handled.clear();
    } catch (e) {
      console.error('[poll]', e.message);
      if (e.status === 429 && e.reset) { await new Promise(r => setTimeout(r, Math.max(POLL, Number(e.reset)*1000 - Date.now() + 2000))); continue; }
    }
    await new Promise(r => setTimeout(r, POLL));
  }
}

// tiny health endpoint (some hosts expect a web port)
if (process.env.PORT) http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/plain' }); s.end('ok'); }).listen(process.env.PORT);
main().catch(e => { console.error(e); process.exit(1); });

export { parse };
