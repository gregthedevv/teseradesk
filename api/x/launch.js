// Vercel function: launch a token on Montra (Elysium) from the user's Inkbot wallet
import { handleX } from '../../lib/xauth.js';
export function POST(request) { return handleX(request, 'launch'); }
