// Vercel function: GET /api/launches → token lists and token details (Montra, Elysium)
import { handleLaunches } from '../lib/launches.js';
export function GET(request) { return handleLaunches(request); }
