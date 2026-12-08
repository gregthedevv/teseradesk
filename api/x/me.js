// Vercel function: Sign in with X — me
import { handleX } from '../../lib/xauth.js';
export function GET(request) { return handleX(request, 'me'); }
