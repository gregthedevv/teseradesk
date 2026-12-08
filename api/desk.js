// Vercel function: POST /api/desk → the Tessera agent (autopilot decisions, coding help, perps questions)
import { handleDesk } from '../lib/desk-agent.js';
export function POST(request) {
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'anon';
  return handleDesk(request, ip);
}
