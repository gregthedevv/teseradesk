// Vercel function: GET /api/trade?token=0x… → Montra router, pool key and direction for trading on the website
import { handleTrade } from '../lib/trade.js';
export function GET(request) { return handleTrade(request); }
