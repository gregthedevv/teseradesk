// Vercel function: POST /api/desk → chat with the Tessera Desk AI (Claude + live Hyperliquid prices)
import { handleDesk } from '../lib/desk-agent.js';
export function POST(request) {
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'anon';
  return handleDesk(request, ip);
}
