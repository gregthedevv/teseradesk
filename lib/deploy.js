// Launch a token on Montra (Elysium) from a user's Inkbot (Privy) wallet — used by POST /api/x/launch.
// Same launch flow as the @askinkbot bot (see lib/montra.js).
import { sendTx } from './privy.js';
import { launchOnMontra, balanceOf as bal } from './montra.js';

export const balanceOf = address => bal(address);

// wallet = { id, address } ; returns { txHash, address, poolId }
export async function launchToken(wallet, { name, symbol, image, imageBytes, imageType, description, socials, feeTo = [], prebuy = 0n, feePct = null, antiSnipe = null }){
  return launchOnMontra({
    wallet, send: tx => sendTx(wallet.id, tx, wallet.address),
    name, symbol, logo: image || '', logoBytes: imageBytes || null, logoType: imageType || '',
    description: description || 'Launched with Inkbot', socials: socials || [], feeTo, prebuy, feePct, antiSnipe,
  });
}
