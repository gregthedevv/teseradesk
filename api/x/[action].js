// Vercel function: Sign in with X + agent-wallet actions, one function for all /api/x/<action> routes
// (kept as a single function so the project stays under the Hobby plan's 12-function limit)
import { handleX } from '../../lib/xauth.js';
const ACTIONS = new Set(['login', 'callback', 'me', 'logout', 'withdraw', 'swap', 'launch', 'fees', 'claim']);
function run(request){
  const action = new URL(request.url).pathname.split('/').filter(Boolean).pop();
  if (!ACTIONS.has(action)) return Response.json({ error: 'not found' }, { status: 404 });
  return handleX(request, action);
}
export const GET = run;
export const POST = run;
