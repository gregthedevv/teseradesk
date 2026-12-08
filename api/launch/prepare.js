// Vercel function: POST /api/launch/prepare → build a Montra launch for the visitor's own browser wallet to sign
import { handleLaunchPrepare } from '../../lib/launch-wallet.js';
export function POST(request) { return handleLaunchPrepare(request, (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'anon'); }
