// Vercel function: POST /api/rpc → read-only Elysium JSON-RPC for the browser
import { handleRpc } from '../lib/rpc-proxy.js';
export function POST(request) { return handleRpc(request, (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'anon'); }
