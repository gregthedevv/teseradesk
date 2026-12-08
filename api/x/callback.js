// Vercel function: Sign in with X — callback
import { handleX } from '../../lib/xauth.js';
export function GET(request) { return handleX(request, 'callback'); }
