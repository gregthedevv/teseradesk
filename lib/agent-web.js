// Website chat with the Inkbot agent — POST /api/agent { messages: [{ role: 'user'|'assistant', content }] }
// Same brain as the X bot (lib/agent.js) with read-only market tools. Needs ANTHROPIC_API_KEY.
import { runAgent, aiEnabled, marketTools, PRODUCT_FACTS, SAFETY } from './agent.js';
import { market } from './base.js';

const PER_MIN = Number(process.env.AGENT_PER_MINUTE) || 8;
const PER_DAY = Number(process.env.AGENT_PER_DAY) || 80;
const hits = new Map();
function allowed(ip){
  const now = Date.now(), day = new Date().toISOString().slice(0, 10);
  const h = hits.get(ip) || { day, n: 0, recent: [] };
  if (h.day !== day){ h.day = day; h.n = 0; }
  h.recent = h.recent.filter(t => now - t < 60_000);
  if (h.recent.length >= PER_MIN || h.n >= PER_DAY) return false;
  h.recent.push(now); h.n++; hits.set(ip, h);
  if (hits.size > 20_000) hits.delete(hits.keys().next().value);
  return true;
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const SYSTEM = `You are Inkbot, an AI agent on Elysium, chatting with a visitor on the Inkbot website.
${PRODUCT_FACTS}
${SAFETY}
- On the website you cannot launch tokens or see wallets: send people to the Launch page, Montra or "Connect X" for that.
Style: answer in the user's language, short and clear (under 120 words unless they ask for more). Plain text; simple "-" bullet lines are fine, no markdown headings or tables. Use tools for any live data and say it comes from Montra.`;

export async function handleAgent(request, ip = 'anon'){
  if (!aiEnabled()) return json({ error: 'ai_not_configured', reply: 'The AI agent is not switched on for this site yet (ANTHROPIC_API_KEY is missing).' }, 503);
  if (!allowed(ip)) return json({ error: 'rate_limited', reply: 'Too many questions in a short time — please wait a minute.' }, 429);
  let body; try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const msgs = (Array.isArray(body?.messages) ? body.messages : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-10).map(m => ({ role: m.role, content: m.content.slice(0, 1200) }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return json({ error: 'no_question' }, 400);

  // remember which tokens the tools returned, so the page can link to them (never addresses the model made up)
  const seen = new Map();
  const note = out => { for (const t of [].concat(out || [])) if (t?.address && /^0x[0-9a-fA-F]{40}$/.test(t.address) && seen.size < 6) seen.set(t.address.toLowerCase(), { address: t.address, symbol: t.symbol || '' }); return out; };
  const tools = marketTools(market).map(t => ({ ...t, run: async i => note(await t.run(i)) }));
  try {
    const out = await runAgent({ system: SYSTEM, tools, messages: msgs, maxTokens: 800 });
    return json({ reply: out.text || 'Sorry, I could not answer that.', tokens: [...seen.values()] });
  } catch (e) {
    console.error('[agent]', e.message);
    return json({ error: 'agent_failed', reply: 'The agent is busy right now. Please try again in a moment.' }, 502);
  }
}
