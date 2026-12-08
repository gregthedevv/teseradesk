# Tessera Desk

One AI agent with two jobs: it trades perps on autopilot in **paper mode**, and it helps you write code.
Live at [tesseradesk.app](https://tesseradesk.app).

Paper mode means every order is simulated against live prices and kept in the visitor's browser. No funds move,
and nothing is sent to an exchange or a blockchain.

## Pages

| Page | What it is |
| --- | --- |
| `/` | Home: hero, live markets, what the agent does, FAQ |
| `/app` | **Desk**: the autopilot. Set limits, press Start, read each decision |
| `/agent` | **Agent**: the same AI as a coding assistant |
| `/markets` | **Markets**: trade the same paper account by hand (HYPE, UBTC, UETH, USOL perps) |
| `/docs`, `/terms`, `/privacy` | Docs and legal |

## Layout

```
public/            the website (static HTML, CSS and JS, no build step)
  index.html  styles.css  main.js     home
  app.html    autopilot.css/.js       Desk (autopilot)
  agent.html  chat.css/.js            Agent (coding) and the chat widget
  markets.html markets.css/.js        Markets (manual paper trading)
  paper.js                            the paper account shared by Desk and Markets
  gmx.js                              Live mode: builds the GMX (Arbitrum) orders your wallet sends after you approve
  vendor/ethers.umd.min.js            ethers 6.17 (MIT), loaded only when Live mode is opened
  docs.html terms.html privacy.html legal.css
api/desk.js        Vercel function: POST /api/desk
lib/auth.js        Google sign-in check (GET/POST /api/auth)
lib/desk-agent.js  the agent: modes "autopilot", "code" and "ask"
server.js          run everything locally with `npm start`
```

## Setup

| Where | Variable | What it is |
| --- | --- | --- |
| Vercel | `ANTHROPIC_API_KEY` | Claude API key. **Required** for the autopilot and the agent |
| Vercel | `GOOGLE_CLIENT_ID` | Google OAuth Web client ID. Needed for "Continue with Google". Without it that button is shown as not set up |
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
