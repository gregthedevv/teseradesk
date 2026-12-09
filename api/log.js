// Vercel function: POST /api/log → a browser reports that something failed (see lib/client-log.js)
import { handleLog } from '../lib/client-log.js';
export function POST(request) {
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'anon';
  return handleLog(request, ip);
}
