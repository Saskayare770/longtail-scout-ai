# LONGTAIL SCOUT AI

An AI-powered Solana token discovery and market intelligence dashboard. Built for the long tail — the thousands of small-cap tokens where liquidity depth, holder spread and volume momentum actually tell a story.

**Live demo: <https://www.longtailscout.io>** — open to everyone; browsing needs no account.

> **Live Solana market data (CoinGecko and DexScreener)** when a CoinGecko Pro API key is configured on the server; otherwise a clearly labelled simulated dataset. Optional accounts (a one-time email code or a Solana wallet signature) keep your watchlist, settings and research on every device. No trading. Nothing here is financial advice — see [Disclaimer](#disclaimer).

![Market Overview](artifacts/01-overview-desktop.png)

## Features

- **Market Overview** — KPI tiles, 30-day market-cap chart, the largest coins (stablecoins and pegged tokens left out), sector rotation heatmap, live-style signal feed, scanner highlights (ranked by score, the same top tokens the Scanner opens with) and an AI market brief.
- **Token Explorer** — 3,000+ Solana coins with logos; search by name, symbol, CoinGecko id or mint address; tier, sector and risk filters, a score floor and a sortable, paginated table with 7-day sparklines.
- **Bubbles** — up to 1,000 of the most traded Solana tokens as floating bubbles, plus the market's top 10 coins (BTC, ETH, BNB, …, marked with a dashed ring): green moved up, red moved down over 1h, 24h or 7d, sized by the move, 24h volume or market cap, filtered by sector. The Overview shows a large preview card that opens it. The bubbles drift and bump into each other; drag one anywhere or flick it to throw it, and pause the motion with one button (it stays still with reduced motion). Tap a bubble for its mint address, figures and a link to its page; a List view shows the same tokens as a table. "Share picture" makes a PNG of the bubbles in your browser (the share sheet on phones, a download elsewhere) and "Post on X" opens a ready-made post you send yourself. Stablecoins and tokens with under $50K of 24h trading are left out (for 250 bubbles and more the minimum steps down to as little as $1K, and the screen says which), and unknown moves are counted, never drawn as zero. The bubbles are drawn on a canvas, so 1,000 still move smoothly; keyboard and screen-reader users get a button per bubble.
- **Whales** — large single trades ($10K and up) in up to 40 tokens most traded in Solana's busiest pools with real liquidity (picked every 15 minutes; busy tokens read every 10 minutes, quieter ones every 20 to 60), read from the blockchain's trade records: buy or sell, size, price, time, the sending wallet and the transaction, with links to Solscan. Filter by size ($10K–$500K+), side, token and profitable wallets; a flow chart shows each token's whale buys against sells over 24 hours. Wallets get labels worked out by the site from public records — Smart money, Profitable, Whale, New, Bot-like, Repeat, Top holder or an exchange's name — and every label says why. Tabs show the trades, a card per token (money in and out, how many wallets bought and sold) and two wallet leaderboards; each wallet has a page with its trades, its place in the tokens' top-trader and top-holder lists, its age and, on request, its full profit and holdings. The Overview shows the latest large trades in a card (the way in on phones), and each token page lists its own whale trades, top traders and top holders in the Trade flow tab and marks large buys and sells on the price chart. The wallet is the transaction's sender (it can be a bot, a router or an exchange), and a large trade is not a signal to buy or sell. Live data only.
- **Longtail Scanner** — persistent filters (liquidity, age, holders, score, sectors, high-risk toggle, "require verified data") with ranked candidates, an unverified count and a live score breakdown.
- **New** — brand-new Solana pools and memecoins from CoinGecko's on-chain feed plus DexScreener's latest profiles, boosts and community takeovers, with age, 5m/1h/24h moves, liquidity, buys/sells and a link to the DexScreener chart. Paid boosts are labelled as paid.
- **Longtail Score** — a transparent, unit-tested research score with published default weights you can change in Settings. Every factor explains itself, missing data is never counted as zero, and risk flags are shown separately (see [Architecture](#architecture)).
- **AI Research** — pick a template (risk review, compare 2–5 tokens, explain a 24h move) and tokens by symbol, name or mint address (a pasted address of a token outside the list is looked up), optionally ask a short question, and get an answer in English or Somali from an AI model (Google Gemini, with Groq as backup). Every statement cites the exact data it used, unknown data is listed as unknown, and you can see everything that was sent. Not financial advice.
- **Token identity** — every token shows its mint address with a copy icon (lists, New feed, Watchlist and the token page), because symbols are not unique. Tokens that share a symbol get a "×2" badge and a warning; tokenized stocks show the company and the issuer (e.g. "Micron Technology · Backpack") and label their market cap "Token market cap", the value of that issuer's tokens, not the company's. When a coin has no Solana mint (native SOL, a coin from another chain), the copy icon still works and a warning says what it copies.
- **Token Details** — logo, real price chart, score radar, recent trades, risk profile, sector peers and an About section (description, website, X, Telegram, Solscan, ATH/ATL, supply, categories).
- **Watchlist** — star tokens, set price levels and keep notes. Saved in your browser, and in your account when you are signed in.
- **Alerts** — when a watched token crosses a price level you set, or moves more than your chosen % in 24 hours, you get a notification on your phone and laptop (Web Push, no email needed) and an entry in the Alerts list. Prices are checked on the server every few minutes on live data, even when the app is closed. On iPhone, add the app to the Home Screen first (iOS 16.4+). Whale alerts (off until you turn them on) add large trades in your tokens, every whale trade of a wallet you follow (bell on the Whales leaderboards and wallet pages) and several wallets buying one token within an hour, for the tokens the whale tracker follows; the tracker adds up to 20 tokens people turn whale alerts on for (from a token page or their watchlist), the most watched first. With a Helius API key (`HELIUS_API_KEY`, production only) the followed wallets are watched in real time through a Helius webhook: their swaps of $10K or more in any token alert within about a minute (up to 200 wallets across the site, with daily caps on Helius credits).
- **Accounts** — sign up or sign in with a 6-digit code sent by email, or by signing a one-time message with a Solana wallet (Phantom, Solflare, Backpack and other Wallet Standard wallets; no transaction, no fee). On a phone without a wallet extension, "Open in Phantom / Solflare / Backpack" reopens the page inside the wallet app. Link both to one account. A profile with your name and photo. Your watchlist, settings and AI research history sync to every device you sign in on. Delete the account and everything in it at any time.
- **Settings** — currency (USD, EUR, GBP, SOL), display density, sparklines, reduced motion, scanner defaults, score weights, alert thresholds and AI research options.
- **Dark and light themes** — navy/indigo with a purple accent, or a lavender light theme; switch with the moon/sun toggle under More in the sidebar, or in Settings on phones. Gradient charts, a glowing hero and subtle entrance animations that switch off with reduced motion.
- **Command palette and shortcuts** — `⌘K` / `Ctrl+K` to jump to any screen or token; `G` then `O`/`E`/`B`/`S`/`N`/`R`/`W`/`,` opens a screen.
- **Responsive** — a desktop sidebar with a More menu (Scanner, account, theme); on phones a five-item bottom bar (Overview, Explorer, AI Research, New, Settings) with Bubbles, Scanner, profile and theme inside Settings, and Whales reached from its Overview card. The watchlist star stays in the top bar, and a back arrow sits left of the page title on every page except the Overview. Touch targets grow on touch devices.
- **Deterministic** — a fixed mock clock and seeded data mean server and client render identically, every time.

## Tech stack

- Next.js 16.5 (App Router, Turbopack) · React 19 · TypeScript (strict)
- Tailwind CSS 4 · Recharts 3 · custom SVG icons
- libSQL / SQLite for accounts (`@libsql/client`) · nodemailer for sign-in emails
- Vitest for unit tests · ESLint (`eslint-config-next`)
- Bun as package manager

## Prerequisites

- [Bun](https://bun.sh) **1.4.5** or newer (recommended — the lockfile is `bun.lock`), **or**
- [Node.js](https://nodejs.org) **20.9** or newer with npm
- Git

## Installation

```bash
git clone https://github.com/Saskayare770/longtail-scout-ai.git
cd longtail-scout-ai
bun install
bun run dev
```

Open <http://localhost:3000>.

Using npm instead of Bun works too (`npm install`, then `npm run dev`). npm doesn't read `bun.lock`, so dependency versions may resolve slightly differently.

The first `dev` or `build` needs network access once so `next/font` can download the Inter and JetBrains Mono fonts. After that they are served locally. The browser loads token logos from CoinGecko's and DexScreener's image hosts (allow-listed in the CSP); every API call goes through the server.

## Setup and environment variables

**No environment variables are required to run the app.** Without a key it uses the built-in simulated dataset. Add `COINGECKO_API_KEY` to get live data:

1. Get a CoinGecko API key from the [developer dashboard](https://www.coingecko.com/en/developers/dashboard). A paid (Pro) key is required; several endpoints used here need the Analyst plan or above.
2. Put it in `.env.local` (gitignored) as `COINGECKO_API_KEY=...` — never in chat, code or a `NEXT_PUBLIC_` variable.
3. Restart the server. Live data becomes the default. If live data fails, the error page offers the simulated dataset, and a banner switches back.

To override something locally, copy the template and edit the copy:

```bash
cp .env.example .env.local
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `COINGECKO_API_KEY` | No | CoinGecko Pro API key for live data. Server-side only — never prefix with `NEXT_PUBLIC_`. Without it the app uses the simulated dataset. |
| `SOLANA_RPC_URL` | No | Solana RPC endpoint (https) for on-chain checks and the network card, e.g. a Helius URL with its key. Server-side only. Unset: the public `api.mainnet-beta.solana.com` (no largest-holder list there). `off` turns on-chain reads off. |
| `GEMINI_API_KEY` | No | Google AI Studio key for AI research (`gemini-3.5-flash-lite`). Server-side only. |
| `GROQ_API_KEY` | No | Groq key, the backup AI provider (`openai/gpt-oss-120b`): used when Gemini fails, for visitors in the EEA, UK or Switzerland, or alone when no Gemini key is set. Server-side only. |
| `AUTH_SECRET` | For accounts | At least 32 random characters; signs sign-in codes. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. |
| `SMTP_USER` / `SMTP_PASS` | For email sign-in | The mailbox that sends sign-in codes and its app password. Use a Gmail account created only for the app, never a personal one. |
| `SMTP_HOST` / `SMTP_PORT` / `MAIL_FROM` | No | Defaults: `smtp.gmail.com`, `465`, `Longtail Scout <SMTP_USER>`. |
| `AUTH_DEV_CODES` | No | `true` prints sign-in codes in the server terminal when SMTP is not set up. Local testing only; ignored when `SITE_URL` is set. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | No | Web Push keys for alerts. Leave empty: a key pair is generated once and stored in the database. |
| `VAPID_SUBJECT` | No | Contact the push services see (`https:` URL or `mailto:`). Default: `SITE_URL`, then the project's repository URL. |
| `ALERTS_WORKER` / `ALERT_INTERVAL_MINUTES` | No | `off` stops the in-process alert check; minutes between checks (default 5). |
| `CRON_SECRET` | Serverless hosting | Secret (16+ characters) for the scheduled `GET /api/cron/alerts` on hosts without a long-running server (schedule it every `ALERT_INTERVAL_MINUTES`). |
| `TRUSTED_PROXY_HOPS` | For hosting | How many proxies append to X-Forwarded-For (default 1). |
| `LIBSQL_URL` / `LIBSQL_AUTH_TOKEN` | For hosting | Accounts database. Empty means a local SQLite file at `data/app.db` (gitignored). A hosted deploy needs a libSQL server such as Turso; serverless hosts refuse to start without one. |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | For hosting | The names Vercel's Turso integration sets; read when `LIBSQL_URL` is empty. |
| `SITE_URL` | For hosting | Public https address; used for link previews, canonical links, robots.txt and sitemap.xml, and switches off `AUTH_DEV_CODES`. When it is a custom domain, page visits to the production `*.vercel.app` address redirect there. |
| `GOOGLE_SITE_VERIFICATION` | No | Google Search Console's HTML-tag token (public). Not needed when the domain is verified by DNS. |
| `CONTACT_EMAIL` | No | Contact address on `/privacy` and `/terms` (the app's own mailbox, never a personal one). Empty: the pages point to the GitHub repository. |
| `FREECODE_PREVIEW_HOST` | No | Extra hostname allowed to load dev-server resources when `next dev` is reached through a preview proxy instead of `localhost`. Leave empty for normal local development. |

`.env*` files are gitignored; only `.env.example` (placeholders, no real values) is tracked. Never commit secrets.

### Accounts and sign-in emails

Accounts work without any mail setup for wallet sign-in. For email codes:

1. Create a new Gmail account only for the app (not your personal one) and turn on 2-Step Verification.
2. Create an app password for it (Google Account → Security → App passwords).
3. Put `SMTP_USER=<that address>`, `SMTP_PASS=<the app password>` and a random `AUTH_SECRET` in `.env.local`, then restart.

For local testing without mail, set `AUTH_SECRET` and `AUTH_DEV_CODES=true`; codes then appear in the server terminal. The local database is created at `data/app.db` on first use.

## Development commands

| Command | Description |
| --- | --- |
| `bun run dev` | Start the dev server on port 3000 |
| `bun run build` | Production build |
| `bun run start` | Serve the production build |
| `bun run test` | Run unit tests once (writes `test-results/junit.xml`) |
| `bun run test:watch` | Run unit tests in watch mode |
| `bun run typecheck` | TypeScript check (`tsc --noEmit`) |
| `bun run lint` | ESLint (same as `npx eslint .`) |

Before opening a pull request, `typecheck`, `lint`, `test` and `build` should all pass.

## Testing

Unit tests use [Vitest](https://vitest.dev) and live next to the code they cover (`*.test.ts` / `*.test.tsx`, 109 files and 1150 tests). They cover the Longtail Score, formatting and selectors, the CoinGecko and DexScreener clients and normalisers, the Solana RPC client and parsers, live exchange rates, AI research (Gemini, Groq, validation), accounts (sign-in, sessions, sync, wallets), alerts, the proxy (rate limit, CSP, redirects) and telemetry. They never call a real API.

```bash
bun run test          # run once
bun run test:watch    # re-run on change
```

Every push and pull request to `main` runs typecheck, lint, tests and a production build in GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

## Screens

| Route | Screen |
| --- | --- |
| `/` | Market Overview — KPIs, 30-day cap chart, sector rotation, signal feed, AI brief |
| `/explorer` | Token Explorer — search, tier/sector/risk filters, score floor, sortable table |
| `/bubbles` | Bubbles — up to 1,000 of the most traded tokens plus the top 10 coins as bubbles by 1h/24h/7d move, share picture and post on X |
| `/whales` | Whales — $10K+ trades in up to 40 of the most traded Solana tokens with wallet labels, filters by size, side, token and profitable wallets, token cards, wallet leaderboards, 24h whale flow (live data only) |
| `/whales/wallet/[address]` | One wallet — labels and why, whale trades, top-trader and top-holder rows, age, full profit and holdings on request (not indexed) |
| `/scanner` | Longtail Scanner — persistent filters, ranked candidates, live score breakdown |
| `/new` | New — fresh Solana pools and memecoins (live data only) |
| `/research` | AI Research — AI runs from live data (templates, optional question, English/Somali); a labelled simulated demo on the mock dataset |
| `/token/[slug]` | Token Details — price chart, score radar, trade flow, risk profile, peers |
| `/watchlist` | Watchlist — saved tokens, price thresholds, notes |
| `/settings` | Settings — currency, display, scanner defaults, score model, alerts, AI; on phones also account, Scanner and theme |
| `/login` | Sign in or create an account — email code or Solana wallet |
| `/profile` | Profile — name, photo, linked email and wallet, sign out, delete account |
| `/alerts` | Alerts — recent alerts, notifications on this device, your alert rules |
| `/privacy` | Privacy Policy — what is stored, why, retention, processors (with a Somali summary) |
| `/terms` | Terms of Use — research only, not financial advice (with a Somali summary) |

Desktop and mobile captures of every screen live in [`artifacts/`](artifacts/).

<p>
  <img src="artifacts/01-overview-mobile.png" alt="Overview on a phone" width="220" />
  <img src="artifacts/09-alerts-mobile.png" alt="Alerts on a phone" width="220" />
  <img src="artifacts/10-sign-in-mobile.png" alt="Sign in on a phone" width="220" />
</p>

![Longtail Scanner](artifacts/03-scanner-desktop.png)

## Data providers

| Provider | Status | Notes |
| --- | --- | --- |
| CoinGecko Pro API (`coingecko`) | Default when `COINGECKO_API_KEY` is set | Live Solana on-chain data, read on the server only. |
| Solana RPC (`SOLANA_RPC_URL`, public endpoint by default) | Used alongside CoinGecko on live data | Reads mint accounts, the largest token accounts and network status straight from the blockchain (see [Solana integration](#solana-integration)). |
| DexScreener public API | Used alongside CoinGecko on live data | Free, no key. New-token profiles, boosts, takeovers and pair data (price, liquidity, buys/sells, links) for new listings and mint pages. |
| Simulated dataset (`mock`) | Fallback without a key, or chosen on the error page when live data fails (a banner switches back) | Deterministic demo data, labelled "simulated" everywhere. |

The UI never mixes the two: the badge in the top bar, the sidebar and the footer always show which source served the page, and every live figure carries its fetch time. If CoinGecko fails, pages show an error — they never fall back to simulated numbers silently.

**What the live source provides** (all server-side, cached by Next's fetch cache):

| Data | CoinGecko endpoint | Cache |
| --- | --- | --- |
| Coin list (~3,000 coins): logo, price, 1h/24h/7d change, market cap, FDV, volume, 7-day sparkline | `/coins/markets?category=solana-ecosystem` (12 × 250) | 10 min |
| Coin → Solana mint map, sector membership | `/coins/list?include_platform=true`, category lists (incl. `solana-meme-coins`) | 1 day |
| On-chain liquidity for coins with a mint | `/onchain/networks/solana/tokens/multi/{addresses}` | 1 h |
| Trending on-chain tokens not on the coin list | `/onchain/networks/solana/trending_pools` (2 pages) | 5 min |
| Coin page: About, links, ATH/ATL, supply, price history (7-day and 90-day series; 24H comes from the 7-day hourly points) | `/coins/{id}`, `/coins/{id}/market_chart` | 5–30 min |
| Holders, mint/freeze authority, honeypot, GeckoTerminal score, categories | `/onchain/networks/solana/tokens/{address}/info` | 1 h |
| Token facts for the lists: holder counts (6 coins per scheduled run, each about once a day) and listing dates (first day of `days=max`, 10 coins per run, once per coin) | `/onchain/.../tokens/{mint}/info`, `/coins/{id}/market_chart?days=max` | stored in the database |
| Token page: price chart and 7-day change | `/onchain/.../tokens/{address}/ohlcv/{day,hour}` | 5–15 min |
| Token page: recent trades | `/onchain/networks/solana/pools/{pool}/trades` | 10 min |
| SOL price and chart | `/simple/price`, `/coins/solana/market_chart` | 5–60 min |
| New on Solana: brand-new pools | `/onchain/networks/solana/new_pools` (3 pages) | 3 min |

**DexScreener** (`https://api.dexscreener.com`, free, no key, no credentials sent):

| Data | DexScreener endpoint | Cache |
| --- | --- | --- |
| Tokens that just added a profile | `/token-profiles/latest/v1` | 2 min |
| Paid boosts | `/token-boosts/latest/v1` | 2 min |
| Community takeovers | `/community-takeovers/latest/v1` | 2 min |
| Pair data for new listings and mint pages | `/tokens/v1/solana/{up to 30 mints}` | 2 min |

DexScreener allows about 60 requests a minute on the profile/boost endpoints and 300 on pair endpoints. The new-listings feed is rebuilt at most once a minute per server and shared by all visitors, so a page view does not add requests. DexScreener data is only shown when it comes back; if it fails, the list keeps the CoinGecko pools and the DexScreener source counts show 0.

The coin list is built at most once every 5 minutes per server, only by pages that show it, and shared by all visitors and by the server's pages and API routes alike; answers CoinGecko produced less than their cache lifetime ago are reused from memory instead of being read and parsed again, so a rebuild reads only what changed. A cold build waits at most ~20 seconds and keeps filling the cache in the background. Expected use is roughly 7–10k credits a day for the list plus about 3,200 for the token facts — about 300–400k a month, inside a 500k/month plan. Token pages only accept tracked coin ids or real Solana mints. A mint the app does not track is first checked on the free DexScreener API; CoinGecko is only asked about mints that trade somewhere, at most 60 new lookups a minute per server, and each visitor can open at most 40 token pages a minute (`src/proxy.ts`). If a refresh fails, the last list is shown for at most 15 minutes and the top bar says "Live · delayed" (it also does when a cached coin page is more than 20 minutes old or the SOL price more than 10); its hint says which of these it is and the time of the data, and old data is never called a failed refresh. While sectors or liquidity are still loading it says "Live · partial". After an auth error or a persistent rate limit, CoinGecko calls pause briefly instead of piling up; during the pause pages are still served from what is already cached, and only requests that would have to reach CoinGecko fail. The key is sent only in the `x-cg-pro-api-key` header to the fixed Pro API host.

**Not available from CoinGecko**, so shown as "—" or left out on live data: social activity, Solana-ecosystem total market cap, new-pool counts, and week-over-week history. On live data the "Longtail heat" index is price breadth instead (`src/lib/heat.ts`): the share of tracked tokens that moved up, 60% weight on 24h and 40% on 7 days, moves under ±0.5% left out, "—" with fewer than 20 movers. Signals on live data are rule-based (e.g. 24h volume above market cap, a 10%+ hourly move, pool liquidity of 10–100% of market cap, a token younger than two days) and state the measured value — no narrative is invented. Pools worth more than the whole market cap (wrapped SOL, stale supply figures) are not a depth reading and raise no signal.

**Token facts** (`src/lib/data/facts/`): holder counts and listing dates for the ~3,000 listed coins are too costly to fetch per page view, so the scheduled run (the 5-minute cron, or the in-process timer) fills them a few coins at a time into the `token_facts` table: about 3,200 holder calls a day and, once, about 3,000 listing calls (then new coins only) — roughly 20% of a 500k/month plan. Every server reads the table once per 10 minutes. A coin's **age** is the days since its first CoinGecko price (its pool can be much younger, and old pools carry re-index dates); for tokens only traded on a DEX it is the age of their main pool. Holder counts older than 3 days are not shown.

## Solana integration

Solana data comes from three places: the **Solana blockchain itself** through a JSON-RPC endpoint, and two indexers, CoinGecko (its Solana network endpoints) and DexScreener. Every call is made by the server; the browser's Content-Security-Policy only lets it connect to the site itself.

**Straight from the blockchain (Solana JSON-RPC, `src/lib/data/solana/`):**

| What | RPC method | Used for |
| --- | --- | --- |
| Mint account | `getAccountInfo` (`jsonParsed`) | Token pages: mint and freeze authority, SPL Token or Token-2022, on-chain supply and decimals, and Token-2022 extensions. Risky extensions (transfer fee, permanent delegate, transfer hook, frozen-by-default accounts, paused or non-transferable tokens) count as confirmed risk flags. The chain's answer replaces the indexer's for the two authorities. |
| Largest token accounts | `getTokenLargestAccounts` | Token pages: the ten largest token accounts and their share of supply (they include pools, exchanges and burn addresses, so this is shown for information and never changes the risk level). Needs a dedicated endpoint: the public one refuses this method. The call is slow on widely held tokens, so the page shows first and the list streams in when it arrives (up to about 10 seconds). |
| Network status | `getRecentPerformanceSamples`, `getEpochInfo` | Overview: transactions per second (non-vote, 5-minute average), slot time, current slot, block height and epoch progress. |

The endpoint is `SOLANA_RPC_URL` (any https RPC, for example Helius with its key in the URL; server-side only, never logged), or the public `https://api.mainnet-beta.solana.com` when unset. Only real mint addresses (base58 that decodes to 32 bytes) are sent. Answers are kept per server (mints 10 minutes, largest accounts 15 minutes, network 30 seconds), at most 120 new mints are looked up a minute, and a rate-limited method pauses for a minute. Every on-chain read is optional: without an answer a page shows what the indexers reported.

**From the indexers:**

| What | Endpoint | Used for |
| --- | --- | --- |
| Solana coins | CoinGecko `/coins/markets?category=solana-ecosystem` | The ~3,000-coin list |
| Mint addresses | CoinGecko `/coins/list?include_platform=true` (the `solana` platform) | Linking each coin to its SPL mint |
| Solana on-chain data | CoinGecko `/onchain/networks/solana/…`: `tokens/multi`, `tokens/{mint}/info`, `tokens/{mint}/ohlcv`, `pools/{pool}/trades`, `trending_pools`, `new_pools` | Liquidity, holders, mint/freeze authority, honeypot check, charts, recent trades, trending and brand-new pools |
| Solana pairs | DexScreener `/tokens/v1/solana/{mints}` | New tokens, pair data, alert prices for mints CoinGecko has not indexed yet |
| Wallet sign-in | Injected and Wallet Standard wallets (Phantom, Solflare, Backpack) | The wallet signs a one-time text message (`signMessage`, never a transaction); the server checks the Ed25519 signature with Node crypto (`/api/auth/wallet/nonce`, `/api/auth/wallet/verify`) |
| Explorer links | `https://solscan.io/token/{mint}`, `https://solscan.io/account/{address}` | The About card; authorities and token accounts in the On-chain checks card |

A token page accepts a tracked coin id or a Solana mint address in base58 form, for example [`/token/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`](https://www.longtailscout.io/token/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263) (BONK). Anything else is rejected before an API call is made.

## Architecture

Screens never import mock data directly. Server pages call `getDataSource()` in `src/lib/data/resolve.ts`, which returns a `DataProvider` (`src/lib/data/provider.ts`): the CoinGecko provider (`src/lib/data/coingecko/`) or the simulated one (`src/lib/data/mock-provider.ts`). Every metric may be `null` (not reported); the UI shows "—" and never treats it as zero.

### Longtail Score

The Longtail Score (`src/lib/score.ts`) is a pure, deterministic, unit-tested function. It is a **research indicator, not a probability of profit or an investment recommendation**.

| Factor | Default weight | Measures |
| --- | --- | --- |
| Volume activity | 30% | 24h volume and turnover (volume ÷ market cap) |
| Momentum | 20% | Price change over 1h, 24h and 7d |
| Liquidity quality | 20% | Pool depth and liquidity ÷ market cap |
| Data quality | 15% | Share of core inputs present, reduced as data ages |
| Market-cap suitability | 15% | Full marks in the $5M–$150M long-tail band |

- **Configurable weights.** Change them under Settings → Score model. A set is only accepted if every weight is 0–100 and they add up to exactly 100%.
- **Missing data is never zero.** A factor without data is marked "n/a" and left out; the total is rescaled over the factors that have data, and the score shows its coverage. Below 60% coverage the token is not scored at all.
- **Stale data is flagged.** Inputs older than 60 minutes at scan time lower the data-quality factor and mark the score as stale.
- **Explained.** Each factor carries a one-line reason quoting the inputs it used, and every score records its scan time.
- **Risk is separate.** Risk levels come only from open contract/distribution flags (0 = low, 1–2 = medium, 3+ = high) and never change the score.

```
.
├── artifacts/          # Screenshots used in this README
├── src/
│   ├── app/            # Routes; each screen is a server page + client island
│   ├── components/
│   │   ├── charts/     # Recharts wrappers (cap, price, sector, radar)
│   │   ├── layout/     # Shell, sidebar, topbar, command palette
│   │   ├── market/     # Domain components (token table, feeds, score pills)
│   │   ├── providers/  # Preferences, watchlist, toasts
│   │   └── ui/         # Primitives (card, badge, button, controls, sparkline)
│   └── lib/
│       ├── data/       # DataProvider interface + mock implementation
│       ├── mock/       # Deterministic dataset (seeded, fixed clock)
│       ├── score.ts    # Longtail Score
│       ├── format.ts   # Money, percent, compact, relative time
│       └── types.ts    # Domain types
└── test-results/       # Generated JUnit output (gitignored, not source)
```

- In the simulated dataset, `MOCK_NOW` in `src/lib/mock/clock.ts` anchors every timestamp so server and client render identically.
- Mock series use seeded PRNGs, never `Math.random()`, so pages hydrate without mismatches.
- Preferences and watchlist persist to `localStorage`, and to the account when signed in (see Accounts).
- Currency conversion uses live rates on live data (SOL from the live SOL price, EUR/GBP refreshed every 10 minutes); the simulated dataset keeps a fixed table so its numbers stay reproducible.

## Deployment

A standard Next.js app, so any Node.js host works. Set `COINGECKO_API_KEY` as a **server** environment variable on the host for live data (never commit it):

```bash
bun install --frozen-lockfile
bun run build
bun run start        # serves on port 3000; use `bun run start -- -p <port>` to change it
```

It also deploys to Vercel or any platform with Next.js support. Set `SITE_URL` (your public https address) so link previews, `robots.txt` and `sitemap.xml` use absolute URLs.

Security headers: in production every page gets a per-request nonce Content-Security-Policy (`src/proxy.ts`: scripts only from the site, logos only from the CoinGecko/DexScreener image hosts, no framing), plus HSTS, `nosniff`, a strict referrer policy, a locked-down permissions policy and `X-Frame-Options` (`next.config.ts`). `robots.txt` keeps crawlers off token pages, which cost API calls, and off the account pages. Profile photos are served from `/api/avatar/<id>` with `nosniff` and a sandboxing CSP after their type is checked from the file's bytes.

Before going public: the per-visitor limits (token pages in `src/proxy.ts`, AI research in `src/lib/ai/limits.ts`, sign-in per network) count per server process and identify visitors by `X-Forwarded-For`, so run behind a proxy that overwrites that header (Vercel does; a bare `next start` on the internet does not), add a platform rate-limit rule (e.g. Vercel Firewall) for `/token/*`, `/api/research` and `/api/auth/email/start`, and watch CoinGecko credit and Gemini quota use on a preview deploy first.

### Vercel (free Hobby plan)

1. Import the GitHub repository in Vercel. Before the first deploy, paste the contents of your `.env.local` into **Environment Variables** (Vercel accepts a pasted `.env` file). Leave out `AUTH_DEV_CODES`.
2. **Storage → Turso**: create a database and connect it to the project. It sets `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`, which the app reads.
3. Set `SITE_URL` to the project's https address and redeploy.
4. Alerts: Hobby cron jobs run at most daily, so something else must call `GET /api/cron/alerts` every 5 minutes with the header `Authorization: Bearer <CRON_SECRET>`. The live site uses a free [cron-job.org](https://cron-job.org) job. `.github/workflows/alerts.yml` does the same from GitHub Actions (repository secret `CRON_SECRET`, same value as on Vercel, and repository variable `ALERTS_SITE_URL`), but GitHub may start new schedules late or not at all. `vercel.json` adds a daily Vercel cron as a backup (it also runs the database cleanup) and turns off preview builds for Dependabot branches, so they never run with the project's secrets.
5. Optional, real-time whale alerts for followed wallets: add `HELIUS_API_KEY` (Production only) and redeploy. The next call of `GET /api/cron/alerts` creates one Helius webhook pointed at `SITE_URL/api/webhooks/helius` once someone follows a wallet; its answer's `realtime` field shows what it did.

### Custom domain and search

Some networks block `*.vercel.app` addresses, and a domain of your own is easier to find and share.

1. Buy a domain (Vercel → Domains, or any registrar).
2. Vercel → the project → Settings → Domains → add the domain and `www`; let one redirect to the other (Vercel recommends the bare domain → `www`, as on the live site). Follow the DNS steps until Vercel shows "Valid Configuration".
3. Only then set `SITE_URL` to the address that serves the pages (live: `https://www.longtailscout.io`) and redeploy. Page visits to the `*.vercel.app` address now redirect (308) to the domain; API routes are not redirected, so scheduled calls keep working.
4. Change the GitHub repository variable `ALERTS_SITE_URL` to the new address.
5. Google Search Console: add the domain (DNS verification, or `GOOGLE_SITE_VERIFICATION` with a URL-prefix property) and submit `https://<your domain>/sitemap.xml`.

Visitors sign in again on the new address and turn notifications on again per device; data a signed-out visitor kept only in the browser stays with the old address. Every page has a title, a description and a link-preview image (`src/app/opengraph-image.tsx`); the public screens carry canonical links and are listed in the sitemap, while token pages (API cost) and personal pages (watchlist, settings, account) stay out of search.

Accounts need a database the host can write to. The default local file (`data/app.db`) does not survive on serverless hosts such as Vercel, so set `LIBSQL_URL` and `LIBSQL_AUTH_TOKEN` (for example Turso) before deploying. Sign-in limits are kept in the database (per email, per network for code sends, site-wide sends, wrong codes, new accounts), so they hold across serverless instances; a per-process limit per network sits in front. AI research limits are kept in the database too. The token-page limit is per process: on Vercel, a Firewall rate-limit rule covers `/token/*`, `/api/research` and `/api/auth/email/start` (60 requests a minute per IP, router prefetches excluded). Visitor addresses are read from X-Forwarded-For (right-most entry; set `TRUSTED_PROXY_HOPS` if more than one proxy appends to it) — a server reached directly with no proxy cannot tell visitors apart. Set `SITE_URL` before going public: wallet sign-in only works on that address, and cross-site requests are checked against it. AI research routes visitors in the EEA, UK and Switzerland to the backup provider using the host's country header (`x-vercel-ip-country` on Vercel, `cf-ipcountry` behind Cloudflare); without one, every visitor gets Gemini first.

Pages render on demand (they read the data-source cookie), and CoinGecko responses are cached by Next's fetch cache, so traffic does not multiply API usage.

## Limitations

A research and discovery tool — it never trades, holds funds or asks a wallet to sign a transaction (wallet sign-in signs a one-time text message only):

- **Solana ecosystem as CoinGecko defines it.** The ~3,000 coins are CoinGecko's "Solana Ecosystem" category by market cap, which includes stablecoins and bridged majors (USDT, wrapped BTC/ETH); use the tier filter for the long tail.
- **Symbols are not unique.** Several tokens can share a symbol, and one company can have many tokenized-stock tokens from different issuers, each with its own market cap (for example Micron: Backpack, Ondo, bStocks…). Compare the mint address, not the symbol; a tokenized stock's market cap is only its issuer's tokens.
- **List view vs token page.** In lists, security checks are not loaded for coin-list tokens (they would cost thousands of calls); they show as unchecked and the scanner counts them as unverified. Opening a token loads them. Holders and age in lists come from the stored token facts: after a fresh deploy they fill in over about a day, and "—" means not known yet.
- **New listings are the riskiest corner of the market.** The New on Solana list shows market data only — mint/freeze authority, honeypot and holder checks run when you open a token, not in the list. A DexScreener "boost" is paid promotion, not a quality signal. Many new tokens go to zero.
- **First load after a restart is slow.** CoinGecko's 250-coin pages can take 10–50 seconds; the first build waits at most ~20s, then pages are served from cache.
- **Coverage gaps are real gaps.** About a quarter of pools report no market cap; holder data is a CoinGecko beta; honeypot checks are often "unknown" (mint and freeze authority are read from the blockchain when the RPC answers). Missing values are shown as "—", and unknown security checks keep risk at "medium" at best.
- **AI Research uses free AI tiers.** It needs `GEMINI_API_KEY` and/or `GROQ_API_KEY` on the server and runs only on live data. Groq answers when Gemini fails and for visitors in the EEA, UK or Switzerland. Only public market figures and the app's own derived values are sent (never token descriptions or anything about you); on the free tier Google may use prompts to improve its products. Free quota is small, so runs are limited to 5 an hour per visitor and 300 a day for the whole site, identical questions are answered from a 15-minute cache, and the model has no web access — it can only explain the data the app already shows.
- **Alerts need an account, live data and a secure address.** The server checks prices every few minutes (not tick by tick), only for signed-in users and only on live data. Notifications need https (or localhost) and permission on each device; on iPhone/iPad only after Add to Home Screen. Phones can't reach a server on your own computer's localhost, so phone alerts need the hosted https site. On Vercel's free plan the 5-minute checks come from an outside scheduler (a cron-job.org job on the live site); if it stops, the daily Vercel cron still checks once a day.
- **Sync needs an account.** Signed out, preferences, the watchlist and research history live only in this browser's `localStorage`. Signed in, they are also saved to your account: the first sign-in in a browser merges what was there (the account's settings win), later visits take the account copy so changes made on other devices show up, and signing out removes the account's data from that browser. Edits to the same list on two devices at once are last-write-wins.
- **Exchange rates.** Prices are fetched in USD. On live data EUR/GBP/SOL use live rates (up to 10 minutes old; Settings shows when they were updated); if they can't be fetched, the app falls back to the fixed demo table and says so.
- **Accounts are passwordless.** Sign-in is by email code or wallet signature only, so there is no password to reset; losing access to both the email and the wallet means losing the account.

## Roadmap

- **Done:** live market data across every screen, a New feed, configurable Longtail Score, honest missing-data handling, AI research with Gemini and a Groq backup (phase 5), accounts with email-code and wallet sign-in, profiles and cross-device sync (phase 6).
- **Also done:** price alerts by Web Push on phones and laptops, self-hosted error and page-view counts (no third-party service, nothing personal), live exchange rates, wallet sign-in on phones.
- **Hosting:** runs on Vercel (free Hobby plan) with a Turso database; alert checks are scheduled by GitHub Actions.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, project rules and the pull-request checklist. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Please don't report security issues in public issues. See [SECURITY.md](SECURITY.md) for how to report a vulnerability privately.

## License

[MIT](LICENSE)

## Disclaimer

Longtail Scout AI is a research tool, **not financial, investment or trading advice**. Live data comes from CoinGecko as-is and may be incomplete, delayed or wrong; the Longtail Score is a research indicator, not a probability of profit. In the simulated dataset, token names and tickers refer to real Solana projects for realism only; the prices, scores, risk flags, research text and contract addresses shown next to them are fabricated and say nothing about those projects. This project is not affiliated with, endorsed by, or sponsored by any of them. Do your own research before making any financial decision.
