// Vercel function: GET /api/launch/options → Montra fee-per-trade tiers and anti-snipe choices for HYPE launches
import { handleLaunchOptions } from '../../lib/launch-wallet.js';
export function GET() { return handleLaunchOptions(); }
