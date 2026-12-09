// Tessera Desk — local server (npm start). On Vercel you don't need this file:
// Vercel serves /public and runs the functions in /api automatically.
//   GET  /          → files from ./public (/markets → markets.html, like cleanUrls on Vercel)
//   POST /api/desk  → the Tessera agent: autopilot decisions, coding help, perps questions (needs ANTHROPIC_API_KEY)
// Requires Node.js 18 or newer. No dependencies to install.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

/* ---------- load .env (simple KEY=VALUE lines) before the agent module reads it ---------- */
try {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env file — use real environment variables */ }

const { handleDesk } = await import('./lib/desk-agent.js');
const { handleLog } = await import('./lib/client-log.js');

// the same response headers Vercel adds (vercel.json), so the content security policy can be tested locally
let SITE_HEADERS = [];
let RUN_HEADERS = [];
try {
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).headers;
  SITE_HEADERS = rules[0].headers || [];
  RUN_HEADERS = (rules.find((r) => r.source.startsWith('/sandbox-run')) || {}).headers || [];
} catch { /* none */ }

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(ROOT, 'public');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json',
  '.txt': 'text/plain', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

/* ---------- bridge Node req/res ↔ Web Request/Response ---------- */
function toRequest(req) {
  const ac = new AbortController(); req.on('close', () => { if (!req.complete) ac.abort(); });
  const init = { method: req.method, headers: req.headers, signal: ac.signal };
  if (req.method !== 'GET' && req.method !== 'HEAD') { init.body = Readable.toWeb(req); init.duplex = 'half'; }
  return { request: new Request(`http://localhost${req.url}`, init), abort: () => ac.abort() };
}
async function send(res, response, abort) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) return res.end();
  res.on('close', () => { abort(); });
  try { for await (const chunk of response.body) res.write(chunk); } catch {}
  res.end();
}

/* ---------- static files ---------- */
function serveStatic(req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  else if (!path.extname(rel)) rel += '.html'; // /markets → markets.html
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    const found = !err && st.isFile(), target = found ? file : path.join(PUBLIC, '404.html');
    fs.stat(target, (e2, st2) => {
      if (e2 || !st2.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      res.writeHead(found ? 200 : 404, { 'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream', 'Content-Length': st2.size,
        ...Object.fromEntries((rel.startsWith('/sandbox-run') ? RUN_HEADERS : SITE_HEADERS).map((h) => [h.key, h.value])) });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(target).pipe(res);
    });
  });
}

/* ---------- router ---------- */
http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  try {
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/desk' && req.method === 'POST') {
        const { request, abort } = toRequest(req);
        const ip = (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'anon';
        return send(res, await handleDesk(request, ip), abort);
      }
      if (pathname === '/api/log' && req.method === 'POST') {
        const { request, abort } = toRequest(req);
        return send(res, await handleLog(request, req.socket.remoteAddress || 'anon'), abort);
      }
      res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"not_found"}');
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
    res.writeHead(405); res.end();
  } catch (e) {
    console.error('[server]', e);
    if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"server_error"}'); }
  }
}).listen(PORT, () => {
  console.log(`Tessera Desk running at http://localhost:${PORT}`);
});
