// Elysium settings shared by the website and the X bot (this file is copied to bot/chain.js).
// Elysium: Kinetiq's Arbitrum Orbit L2 for Hyperliquid (settles to HyperEVM), chain ID 99901, gas paid in HYPE.
import { defineChain } from 'viem';

export const CHAIN_ID = 99901;
export const CHAIN_HEX = '0x1863d';                // 99901
export const CAIP2 = 'eip155:99901';               // Privy
export const CHAIN_NAME = 'Elysium';
export const NATIVE = 'HYPE';
// Montra's RPC delivers Montra transactions (launches and trades), which is all Inkbot sends.
// Set ELYSIUM_RPC_URL to a provider (Alchemy, Chainstack…) for heavier reads; SEND_RPC_URL can override sending.
export const RPC = process.env.ELYSIUM_RPC_URL || process.env.RPC_URL || 'https://rpc.montramarkets.xyz';
export const SEND_RPC = process.env.SEND_RPC_URL || 'https://rpc.montramarkets.xyz';
export const EXPLORER = (process.env.EXPLORER_URL || 'https://elysium.kinetiq.xyz/explorer').replace(/\/$/, '');
export const MONTRA_SITE = 'https://montramarkets.xyz';
export const MONTRA_API = (process.env.MONTRA_API_URL || 'https://api.montramarkets.xyz').replace(/\/$/, '');
export const ZERO = '0x0000000000000000000000000000000000000000';
export const ETH = ZERO;   // native HYPE (name kept for older callers)

export const chain = defineChain({
  id: CHAIN_ID,
  name: CHAIN_NAME,
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
  blockExplorers: { default: { name: 'Elysium Explorer', url: EXPLORER } },
});
