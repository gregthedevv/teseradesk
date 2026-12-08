// Vercel function: Sign in with X — login
import { handleX } from '../../lib/xauth.js';
export function GET(request) { return handleX(request, 'login'); }
