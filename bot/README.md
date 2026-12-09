# @tesseradesk bot on X

Answers crypto questions people ask by mentioning @tesseradesk (prices, markets, news), and posts a short market
update at set hours. It runs on its own, separately from the website: deploy this folder to Railway.

Where its answers come from:

- Prices, 24h change, funding and volume for every perp on Hyperliquid's main exchange
- Total crypto market cap and BTC dominance from CoinGecko
- Headlines from CoinDesk, Cointelegraph, Decrypt and The Block (RSS)
- Recent posts from an X List of crypto accounts you choose

It never tells anyone to buy or sell, never predicts prices, never tags other accounts, and treats headlines and
posts from X as untrusted text.

## Run it on Railway

1. New service → Deploy from GitHub repo → `gregthedevv/teseradesk`.
2. Settings → Root Directory: `/bot`. Start command: `npm start` (Railway usually finds it).
3. Variables: the settings below. Start with `DRY_RUN=1` and read the logs: the bot writes what it would post.
4. When the drafts look right, remove `DRY_RUN` and redeploy.

## Settings

| Variable | Needed | What it is |
|---|---|---|
| `X_CLIENT_ID`, `X_CLIENT_SECRET` | yes | OAuth 2.0 Client ID and Secret of your app in the X Developer Console |
| `X_ACCESS_TOKEN`, `X_REFRESH_TOKEN` | yes | OAuth 2.0 Access Token and Refresh Token made for the bot account (needs tweet.read, tweet.write, users.read, offline.access; list.read to read your List). The bot renews the access token every two hours by itself |
| `X_BEARER_TOKEN` | advised | The app's Bearer Token. Used for reading mentions and your List |
| `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_SECRET` | only for old apps | OAuth 1.0a instead of OAuth 2.0. X no longer offers it for apps made from December 2026 |
| `ANTHROPIC_API_KEY` | yes | Same key as the website |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | yes | The same Upstash store as the website (copy from Vercel). It keeps the renewed X sign-in and what was already answered across restarts |
| `X_LIST_ID` | advised | Number at the end of your X List's link: the accounts the bot reads for news |
| `POST_HOURS_WIB` | no | Hours for the market update, Jakarta time. Default `8,20` |
| `DRY_RUN` | no | `1` = write posts to the log only |
| `POLL_SECONDS` | no | How often mentions are read. Default 90, lowest 60 |
| `MAX_REPLIES_PER_HOUR` | no | All replies together. Default 30 |
| `MAX_REPLIES_PER_USER_HOUR` | no | Replies to one person. Default 3 |
| `X_LIST_EVERY_MIN`, `X_LIST_POSTS` | no | How often the list is read (default 120 min) and how many posts (default 15) |
| `NEWS_FEEDS` | no | Comma-separated RSS links, to replace the default news sites |
| `AI_MODEL` | no | Default `claude-haiku-5-5` |

## Cost of reading X

X bills each post read. With the defaults: mentions as they arrive, plus 15 list posts every 2 hours
(about 180 a day). The log prints a count of X reads every 6 hours.

## Test

`node test.mjs` checks the bot offline, with X, the AI and every data source faked.
