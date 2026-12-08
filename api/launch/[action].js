// Vercel function: /api/launch/options (GET, fee tiers) and /api/launch/prepare (POST, build a launch for the browser wallet)
import { handleLaunchOptions, handleLaunchPrepare } from '../../lib/launch-wallet.js';
function run(request){
  const action = new URL(request.url).pathname.split('/').filter(Boolean).pop();
  if (action === 'options') return handleLaunchOptions();
  if (action === 'prepare') return handleLaunchPrepare(request, (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'anon');
  return Response.json({ error: 'not found' }, { status: 404 });
}
export const GET = run;
export const POST = run;
