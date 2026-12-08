// Vercel function: GET/POST /api/auth → Google sign-in check (see lib/auth.js)
import { handleAuth } from '../lib/auth.js';
const ip = (request) => (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'anon';
export function GET(request) { return handleAuth(request, ip(request)); }
export function POST(request) { return handleAuth(request, ip(request)); }
