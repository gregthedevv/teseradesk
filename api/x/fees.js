// Vercel function: creator fees waiting in Montra pools for the user's agent wallet
import { handleX } from '../../lib/xauth.js';
export function GET(request) { return handleX(request, 'fees'); }
