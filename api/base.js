// Vercel function: GET /api/base → every Montra token on Elysium (trending, top volume, gainers, new, search, token, chart)
import { handleBase } from '../lib/base.js';
export function GET(request) { return handleBase(request); }
