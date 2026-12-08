// Vercel function: claim creator fees from a Montra pool into the user's agent wallet
import { handleX } from '../../lib/xauth.js';
export function POST(request) { return handleX(request, 'claim'); }
