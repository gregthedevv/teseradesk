// Vercel function: buy or sell a Montra token from the user's Inkbot wallet (LaunchRouter)
import { handleX } from '../../lib/xauth.js';
export function POST(request) { return handleX(request, 'swap'); }
