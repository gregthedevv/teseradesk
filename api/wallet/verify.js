// Vercel function: POST /api/wallet/verify → checks the "verify you own this wallet" signature (step 2 of Connect wallet)
import { handleWalletVerify } from '../../lib/wallet-verify.js';
export function POST(request) { return handleWalletVerify(request); }
