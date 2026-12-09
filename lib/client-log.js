// Tessera Desk — POST /api/log: a visitor's browser reports that something failed (a script error, or a live action
// such as a deposit or an order that did not go through). Reports are written to the server log, and to the Redis
// store when one is set up (list "tessera:errors", newest first, the latest 200). Nothing here identifies a person:
// wallet addresses and long hex strings are cut out, and no account id or network address is kept.
import { store, pipeline } from './store.js';

const KEEP = 200, PER_MINUTE = 10;
const hits = new Map();
function allowed(ip){
  const now = Date.now(), list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (list.length >= PER_MINUTE) return false;
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.delete(hits.keys().next().value);
  return true;
}
const clean = (v, max) => String(v ?? '').replace(/0x[0-9a-fA-F]{16,}/g, '0x…').replace(/[A-Za-z0-9_-]{40,}/g, '…').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

export async function handleLog(request, ip){
  const none = new Response(null, { status: 204 });
  if (!allowed(ip)) return none;
  let body;
  try { const text = await request.text(); if (text.length > 4000) return none; body = JSON.parse(text); } catch { return none; }
  const entry = {
    at: new Date().toISOString(),
    kind: clean(body?.kind, 24).replace(/[^a-z0-9-]/gi, '') || 'error',
    page: clean(body?.page, 40).replace(/[^a-z0-9/._-]/gi, ''),
    msg: clean(body?.msg, 300),
    where: clean(body?.where, 80),
    device: /Mobi|Android|iPhone/i.test(request.headers.get('user-agent') || '') ? 'phone' : 'computer'
  };
  if (!entry.msg) return none;
  console.error('[client]', JSON.stringify(entry));
  const s = store();
  if (s) { try { await pipeline(s, [['LPUSH', 'tessera:errors', JSON.stringify(entry)], ['LTRIM', 'tessera:errors', 0, KEEP - 1]]); } catch (e) { console.error('[client] not stored:', e?.message || e); } }
  return none;
}
