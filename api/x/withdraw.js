// Vercel function: Sign in with X — withdraw from the user's Inkbot wallet
import { handleX } from '../../lib/xauth.js';
export function POST(request) { return handleX(request, 'withdraw'); }
