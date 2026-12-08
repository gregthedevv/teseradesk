# Inkbot — an AI agent on Elysium

Inkbot is an AI agent for **Elysium** (Kinetiq's Layer 2 for Hyperliquid, chain ID 99901, gas paid in HYPE). People tag
**@askinkbot** on X in plain language to look up tokens, see what is trending, check their wallet or launch a token on
**Montra**, the Elysium launchpad. Every launch is a normal Montra launch: it shows on montramarkets.xyz straight away
and trades in its own Uniswap v4 pool from the first block. The website adds live token lists, **Radar** (every Montra
token, with charts), token pages that link to Montra for trading, a Launch page and an "Ask the agent" chat.

Black-and-white design with a halftone (ink dot) logo. Market data (token logos, charts, price changes) is in colour.

Pages (☰ menu): **Home · Tokens · Launch · Agent on X · Trade · Radar · What it does · Introduction · How it works ·
Fees · FAQ · Docs**, plus a page per token (`#token-0x…`).

```
inkbot/
├── public/               ← the website: index.html (app), terms.html, privacy.html, og.png, icons
├── api/                  ← Vercel serverless functions
│   ├── launches.js       ← GET  /api/launches       token lists (new, trending, top, gainers, most traded, search) + one token
│   ├── base.js           ← GET  /api/base           Radar: every Montra token (trending, volume, gainers, new, search, token, chart)
│   ├── markets.js        ← GET  /api/markets        HYPE and major coin prices (CoinGecko)
│   ├── rpc.js            ← POST /api/rpc            read-only Elysium RPC for the browser
│   ├── launch/prepare.js ← POST /api/launch/prepare build + simulate a Montra launch for a browser wallet
│   ├── agent.js          ← POST /api/agent          "Ask the agent" chat (Claude)
│   ├── wallet/verify.js  ← POST /api/wallet/verify  Connect wallet, step 2: checks the ownership signature
│   └── x/                ← Sign in with X, account, withdraw and launch from the agent wallet
├── lib/                  ← shared server logic: chain.js (Elysium settings), montra.js (launches), base.js (Montra market data)
├── bot/                  ← the X bot (runs separately on Railway)
├── server.js             ← run everything locally with `npm start`
└── vercel.json · package.json
```

---

## Quick start: what to set up

| Where | Variable | What it is | Needed for |
| --- | --- | --- | --- |
| Vercel + Railway | `MONTRA_BUILDER_CODE` | Your Montra builder code (register at montramarkets.xyz/builders) | Montra credits Inkbot launches to you (recommended) |
| Vercel + Railway | `ELYSIUM_RPC_URL` | An Elysium RPC from a provider (Alchemy, Chainstack…) | Reads and withdrawals (Montra's RPC only sends Montra transactions) |
| Vercel | `X_CLIENT_ID`, `X_CLIENT_SECRET` | OAuth 2.0 keys of the **Inkbot Web** X app | Connect X |
| Vercel | `SESSION_SECRET` | Any random text, 32+ characters | Connect X sessions |
| Vercel | `PRIVY_APP_ID`, `PRIVY_APP_SECRET` | Privy app keys | Agent wallets |
| Vercel | `ANTHROPIC_API_KEY` | Claude API key | "Ask the agent" chat |
| Railway | `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_SECRET` | Keys of the **Inkbot Bot** X app (Read and write) | The X bot |
| Railway | `PRIVY_APP_ID`, `PRIVY_APP_SECRET` | Same as on Vercel | Launching from X |
| Railway | `ANTHROPIC_API_KEY` | Same as on Vercel | AI replies on X |

No Uniswap key and no Vercel Blob store are needed any more: logos go straight to Montra.
After changing variables: **Vercel → Deployments → ⋯ → Redeploy**, and on Railway press **Deploy**.
Never put a key in `public/index.html`, in GitHub, or in a committed `.env` file.

---

## Launching on Montra (lib/montra.js)

Follows Montra's builder docs (montramarkets.xyz/docs/build):

1. The factory address is read from Montra's registry `0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7` (`get("factory")`).
2. `launchFee()` and the launch rows (`configCount()` / `getConfig(id)`) are read live; Inkbot uses the first enabled
   row quoted in native HYPE (override with `MONTRA_CONFIG_ID`).
3. The logo and a metadata document (name, symbol, description, links) are uploaded to `api.montramarkets.xyz`
   (`/api/metadata/image`, `/api/metadata`; images up to 2 MB).
4. `launch(LaunchParams)` (selector `0x579ba2d5`) is built with `value = launchFee`, no first buy, creator fees to the
   launching wallet, and a random salt. `MONTRA_BUILDER_CODE` is appended to the calldata as an ERC-8021 suffix.
5. The exact transaction is **simulated** first; if Montra would revert, nothing is sent and no gas is spent.
6. Agent wallet: Privy **signs** the transaction (`eth_signTransaction`) and Inkbot sends it through Montra's RPC
   (`https://rpc.montramarkets.xyz`). Browser wallet: the visitor's wallet signs and sends it
   (`POST /api/launch/prepare`). The token address comes from the factory's `TokenLaunched` log.

Tax = Montra's fee per trade, picked at launch: 1, 2, 3, 5 or 10% (default 1%), via the matching launch row
(`getConfig(id).totalFeePips`); optional anti-snipe picks a row with an early-buy fee. `GET /api/launch/options` lists
the tiers Montra has open. On X: `tax 3`, `antisnipe on`. The fee is split between holders or the creator, liquidity
(once grown) and Montra.

### Builder programme (revenue)
With `MONTRA_BUILDER_CODE` set, Montra pays a share of its protocol fee on trades in tokens launched through Inkbot
(25% for 90 days per token, paid weekly in HYPE, per Montra's builder page). Inkbot adds no fee of its own.

### Trading
There is no swap box any more. Token pages and the Trade page link to Montra (`montramarkets.xyz/token/<address>` and
`/swap`), where people trade from their own wallet.

---

## X bot

- `@askinkbot deploy Token Name ticker $TICKER` (attach an image for the logo) — launches on Montra from the author's
  agent wallet and replies with the CA, the Montra link and the Inkbot token page.
- Requires Connect X on the website and enough HYPE on Elysium in the agent wallet (`MIN_HYPE`, default 0.005).
- `prebuy 0.1` buys the token with 0.1 HYPE inside the launch transaction (Montra's `firstBuyAmount`, sent as
  part of `value`), so the creator buys at the opening price before anyone else. Max `MAX_PREBUY` (default 100 HYPE).
  Same option on the web Launch form ("Prebuy").
- `fee to 0xADDRESS` sends the creator fees to another wallet; `fee to 0xA… 70, 0xB… 30` splits them (2–4 addresses,
  percentages adding up to 100, or none for an equal split). Same option on the web Launch form ("Fee to").
  It becomes Montra's `feeRecipients` / `feeShares` (shares of 10,000; 2–4 addresses use Montra's FeeSplitter).
- The AI answers market questions with live Montra data and can launch when clearly asked with a name and ticker.
- `bot/agent.js`, `bot/market.js`, `bot/chain.js`, `bot/montra.js` and `bot/privy.js` are copies of the files in `lib/`
  (`market.js` = `lib/base.js`). Keep them identical.

---

## Run it locally
1. Install **Node.js 18+**.
2. Create a `.env` file in the project root with the variables you need.
3. `npm install`, then `npm start`, then open http://localhost:3000.

The bot runs separately: `cd bot`, create `bot/.env` from `bot/.env.example`, `npm install`, `npm start`.

## Optional variables

| Name | Default | Where | What it does |
| --- | --- | --- | --- |
| `SEND_RPC_URL` | `https://rpc.montramarkets.xyz` | Vercel, Railway | Where signed launches are sent |
| `MONTRA_CONFIG_ID` | first enabled HYPE row | Vercel, Railway | Montra launch row to use |
| `MONTRA_FACTORY` | from the registry | Vercel, Railway | Skip the registry lookup |
| `MONTRA_API_URL` | `https://api.montramarkets.xyz` | Vercel, Railway | Montra public API |
| `EXPLORER_URL` | `https://elysium.kinetiq.xyz/explorer` | Vercel, Railway | Block explorer |
| `MIN_HYPE` | `0.005` | Vercel, Railway | Minimum agent-wallet balance before trying a launch |
| `AI_MODEL` | `claude-haiku-5-5` | Vercel, Railway | Claude model |
| `AGENT_PER_MINUTE` / `AGENT_PER_DAY` | `8` / `80` | Vercel | Website chat limits per visitor |
| `COINGECKO_API_KEY` | – | Vercel, Railway | CoinGecko demo key (optional) |
| `RPC_RATE_LIMIT` | `240` | Vercel | Browser RPC reads per visitor per minute through `/api/rpc` |
| `POLL_SECONDS` | `60` (min 20) | Railway | How often the bot checks mentions |
| `AI_COOLDOWN_SECONDS` / `AI_DAILY_LIMIT_PER_USER` / `AI_MAX_PER_HOUR` | `20` / `30` / `300` | Railway | AI reply limits |
| `COOLDOWN_MINUTES` | `10` | Railway | Minutes between launches per account |
| `REPLY_MAX_CHARS` | `280` | Railway | Reply length; raise it if the bot account has X Premium |
| `SITE_URL` | `https://www.askinkbot.app` | Railway | Website link in launch replies (`/#token-<CA>`) |
| `STATE_FILE` | `./state.json` | Railway | Where the bot stores the last handled mention |

---

## Before going public
- Launches are **real transactions on Elysium mainnet**. This version was checked without network access to Elysium,
  Montra or Privy, so do one test launch with a small amount of HYPE first — from a browser wallet and from an agent wallet.
- Privy must be able to sign for chain 99901 (`eth_signTransaction`). If Privy refuses the chain, browser-wallet launches
  still work.
- Montra's RPC refuses anything that is not a Montra transaction (`scope` error). Set `ELYSIUM_RPC_URL` to a provider so
  withdrawals and reads work.
- Register the builder code before launches you want credited: a code only counts for launches made after it was registered.
- Terms (`/terms`) and Privacy (`/privacy`) are linked in the footer; have them reviewed for your country.

## Legal
Inkbot is an independent interface and is not affiliated with Montra, Kinetiq or Anthropic. New tokens are extremely
risky and can lose all value. Nothing here is financial advice.
