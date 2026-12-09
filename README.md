# Tessera Desk

One AI agent with two jobs: it trades perps on autopilot (paper mode by default, **Live mode** on the user's own Hyperliquid account), and it helps you write code.
Live at [tesseradesk.app](https://tesseradesk.app).

Paper mode means every order is simulated against live prices and kept in the visitor's browser. No funds move,
and nothing is sent to an exchange or a blockchain. In Live mode the browser signs and sends orders the user approved
straight to Hyperliquid (`public/hl.js`); the site never holds funds or keys.

## Pages

| Page | What it is |
| --- | --- |
| `/` | Home: hero, live markets, what the agent does, FAQ |
| `/app` | **Desk**: the autopilot. Set limits, press Start, read each decision |
| `/agent` | **Agent**: the same AI as a coding assistant |
| `/markets` | **Markets**: trade by hand (every perp on Hyperliquid's main exchange): the same paper account, or Live mode on your own Hyperliquid account |
| `/docs`, `/terms`, `/privacy` | Docs and legal |

## Layout

```
public/            the website (static HTML, CSS and JS, no build step)
  index.html  styles.css  main.js     home
  app.html    autopilot.css/.js       Desk (autopilot)
  agent.html  chat.css/.js            Agent (coding) and the chat widget
  markets.html markets.css/.js        Markets (manual trading: paper, or Live through hl.js)
  paper.js                            the paper account shared by Desk and Markets
  hl.js                               Live mode: signs and sends approved orders to Hyperliquid from the browser
  docs.html terms.html privacy.html legal.css
api/desk.js        Vercel function: POST /api/desk
src/privy.js       sign-in through Privy; `npm run build` bundles it into public/privy/ (Vercel does this on deploy)
build.mjs          the build script (esbuild)
lib/desk-agent.js  the agent: modes "autopilot", "code" and "ask"
server.js          run everything locally with `npm install && npm run build && npm start`
```

## X bot

`bot/` is the @tesseradesk bot on X (crypto answers in mentions, scheduled market updates). It runs separately on Railway; see `bot/README.md`.

## Sign-in

The Sign button uses [Privy](https://privy.io): email, Google or a wallet. Email and Google accounts get a wallet made by Privy.
The Privy App ID is in `src/privy.js`; the site's domain must be listed under allowed origins in the Privy dashboard.

The agent endpoint (`/api/desk`) only answers signed-in visitors: `lib/privy-auth.js` checks the Privy access token against Privy's public keys.

## Setup

| Where | Variable | What it is |
| --- | --- | --- |
| Vercel | `ANTHROPIC_API_KEY` | Claude API key. **Required** for the autopilot and the agent |
| Vercel | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL`, `KV_REST_API_TOKEN`) | Optional. A Redis store for the agent's usage limits (so they survive restarts) and for failure reports from browsers (list `tessera:errors`, latest 200). Without it limits are counted in memory and reports only reach the server log |
| Vercel | `AI_MODEL` | Optional. Defaults to `claude-haiku-5-5` |
| Vercel | `AGENT_PER_MINUTE`, `AGENT_PER_DAY` | Optional chat limits per visitor. Default 8 and 80 |
| Vercel | `AUTOPILOT_PER_MINUTE`, `AUTOPILOT_PER_DAY` | Optional autopilot check limits per visitor. Default 3 and 400 |

After changing variables: **Vercel → Deployments → ⋯ → Redeploy**. Never commit a key or a `.env` file.

## How the autopilot works

On each check the Desk page sends the paper account and the visitor's limits to `/api/desk`. The server adds live
Hyperliquid prices and recent 15-minute closes and asks the model for one structured decision: open, close or hold.
Limits (margin, leverage, position count, allowed markets, a required stop loss) are enforced on the server and again
in the page before anything touches the paper account. A daily equity stop halts it. It runs only while the Desk page
is open and visible.

Market data comes from Hyperliquid's public info API. Nothing on the site is financial advice.
