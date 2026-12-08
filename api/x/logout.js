// Vercel function: Sign in with X — logout
import { handleX } from '../../lib/xauth.js';
export function POST(request) { return handleX(request, 'logout'); }
