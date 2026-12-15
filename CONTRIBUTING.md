# Contributing to Longtail Scout AI

Thanks for your interest in improving Longtail Scout AI. Bug reports, fixes, docs and design polish are all welcome.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Current scope

The app shows live Solana data from the CoinGecko Pro API when a key is configured, and a labelled simulated dataset otherwise.

- CoinGecko, DexScreener and the Solana RPC are called from the server only (`src/lib/data/coingecko/`, `src/lib/data/dexscreener/`, `src/lib/data/solana/`). `SOLANA_RPC_URL` may carry a key, so it is never logged or put in an error message. DexScreener needs no key and gets no credentials. AI research calls Gemini (`GEMINI_API_KEY`) and the Groq backup (`GROQ_API_KEY`) from the server only. No third-party analytics (self-hosted, anonymous counts only).
- A DexScreener boost is paid promotion: always label it as paid, never as a quality signal.
- New third-party hosts (scripts, images, fonts, APIs) must be added to the Content-Security-Policy in `src/proxy.ts`, and must not be reachable from user-controlled input.
- Provider names are not shown in the UI. The one exception is the footer credit line ("Data: CoinGecko · DexScreener"), which the data terms require. Link labels say "Chart" or "Market page", and fact sources say "Market data" or "Pair data".
- Alerts (`src/lib/alerts/`, `public/sw.js`) run only on live data and only for signed-in users. Never send an unvalidated token id upstream, never accept a push endpoint outside the known push services, and keep `sw.js` free of caching and request interception.
- Monitoring is self-hosted (`src/lib/telemetry/`): no third-party analytics or error services, and nothing personal is stored (no IPs, user ids, emails, cookies or full URLs). Keep it that way.
- Accounts (`src/lib/auth/`, `src/lib/db/`, `src/app/api/auth/`, `src/app/api/me/`) are passwordless: a 6-digit email code or a Solana wallet signature. Session tokens and codes are stored only as hashes. Every JSON route goes through `readJsonRequest` (same-origin, JSON only, size cap). Never log a code, token or full email address, and never add a `NEXT_PUBLIC_` secret. Wallet sign-in only ever calls `signMessage`, never a transaction.
- AI research (`src/lib/ai/`) sends only the allow-listed facts from `buildFactSheet` to the AI provider. Don't add creator-written text, user data or anything secret to the prompt; keep citations mandatory and validation strict; unit tests must stub `fetch`.
- The liquidation calculator on token pages (`src/lib/liquidation.ts`, `src/components/market/liquidation-calculator.tsx`) is arithmetic on what the visitor types. Keep it labelled as an estimate and "Not financial advice", never present it as market data, and don't store or send its inputs.
- Whale trades (`src/lib/whales.ts`, `src/lib/data/whales/`, `src/components/whales/`) are public on-chain records. Call the wallet the transaction's sender (it can be a bot, a router or an exchange), never present a large trade as a signal, keep `WHALE_NOTE` (with "Not financial advice") under every whale list, and never link a trade to a visitor or store anything about visitors with it. Wallet labels are worked out by this site (`src/lib/whale-labels.ts`) and each must carry the reason shown to visitors; don't add labels without a source that supports them (no sniper, insider or KOL labels). Keep every whale call inside the daily credit caps in `src/lib/data/whales/budget.ts` (about 110k CoinGecko credits a month for whales in total), and keep the whale API routes database-only except the visitor's own wallet lookup, which is capped per network and per day. Whale alerts (`src/lib/alerts/whale-rules.ts`, `whale-alerts.ts`) use only trades the whale refresh already saved (no calls of their own), alert each trade once; tokens followed because of alerts (`watchedWhaleMints`, table `whale_watch`) take places among the 40 followed tokens and never add reads beyond the daily caps, and `whale_watch` keeps only how many accounts watch a token, never which ones; real-time trades of followed wallets (`src/lib/whale-realtime.ts`, `src/lib/data/whales/realtime.ts`) send Helius only wallet addresses, stay inside the daily caps on webhook deliveries and edits, never create a webhook outside the production deploy, and keep their `:rt:` rows out of the public feed and the leaderboards; and say in their text that a large trade is not a signal; validate `alerts.whales` with `whaleAlertPrefsFrom` on both sides.
- Unit tests never call the real API; use the invented fixtures in the `*.test.ts` files.

## Getting set up

You need [Bun](https://bun.sh) 1.4.5+ (recommended) or Node.js 20.9+ with npm.

```bash
git clone https://github.com/<your-fork>/longtail-scout-ai.git
cd longtail-scout-ai
bun install
bun run dev
```

The app runs at <http://localhost:3000>. No `.env` file is needed; see `.env.example` for the optional variables.

## Workflow

1. Open an issue for anything bigger than a small fix, so the approach can be discussed before you write code.
2. Fork the repository and create a branch from `main` (for example `fix/scanner-sort` or `feat/csv-export`).
3. Keep each pull request focused on one change. Separate refactors from behaviour changes.
4. Write clear commit messages that say what changed and why.
5. Open a pull request against `main` and fill in what changed, why, and how you tested it. Include screenshots for UI changes.

## Before you open a pull request

All four checks must pass:

```bash
bun run typecheck   # tsc --noEmit
bun run lint        # eslint
bun run test        # vitest
bun run build       # next build
```

The same four checks run automatically in GitHub Actions on every pull request.

Add or update tests when you change logic in `src/lib/` (scoring, formatting, selectors).

## Project rules

These keep the app consistent and deterministic. Pull requests that break them will be asked to change.

**Data and architecture**

- Screens never import `@/lib/mock/*` directly. Server pages call `getDataSource()` in `src/lib/data/resolve.ts`, which returns a `DataProvider` (live CoinGecko or simulated).
- Any metric may be `null` (token metrics, sector change/breadth/shares, chart volume). Display it with `orDash`, sort with `compareNullable`, sum with `sumKnown` — never replace missing data with 0, and never show simulated content as live.
- List pages send tokens without their score (`forList`, and the smaller `forOverview` for the Overview); client screens score them with `useScoredTokens`, which applies the user's weights. If the Overview starts showing another token field, add it to `TokenSummary` and `forOverview` in `src/lib/data/slim.ts`. These lists travel packed (`src/lib/data/wire.ts`): a new list field also needs its column there (pack and unpack), and the round-trip test in `wire.test.ts` should cover it. The Watchlist asks for only the saved tokens (`POST /api/watchlist/tokens`, `src/lib/data/watched.ts`); don't send it the whole list again. The Overview, Explorer and Scanner send only their first screen (`src/lib/data/list-seed.ts`) and load the full list once in the browser (`useTokenList`, `GET /api/tokens`); anything that depends on the user's weights or scanner settings waits for the full list. The AI research page loads its picker list after render (`GET /api/research/tokens`), and the root layout never waits for the token list (the data status streams in through `WithSourceStatus`).
- The Longtail Score is the pure function `computeScore` in `src/lib/score.ts`. Default weights are volume 30, momentum 20, liquidity quality 20, data quality 15, market-cap suitability 15; users can change them, and any set must add up to 100. Missing data must stay `null` — never substitute 0. Risk flags stay separate from the score. Don't move scoring logic into components.
- All mock timestamps derive from `MOCK_NOW` in `src/lib/mock/clock.ts`.
- Mock series use the seeded PRNG (`hashString` + `seededRandom` in `src/lib/utils.ts`). Never use `Math.random()` in data modules — it breaks hydration.
- Currency conversion goes through `convertFromUsd` / `convertToUsd` in `src/lib/currency.ts`: live rates on live data (`src/lib/data/fx.ts`), the fixed demo table on the simulated dataset. Don't read `FX_RATES` directly. USD is the default.
- Preferences and watchlist use `useSyncExternalStore` against a module-level store plus `localStorage` (`src/components/providers/`). Don't convert them to `useEffect` + `setState`.
- Keep the upstream cost controls when changing data code: the token-page limit in `src/proxy.ts` (only real router prefetches are exempt), the untracked-mint lookup budget, and the shared CoinGecko pause in `src/lib/data/coingecko/guard.ts`. Never show stale or partial live data as plain "Live".
- The app runs on serverless hosts, where memory is per instance. Limits that must really hold (sign-in emails, wrong codes, new accounts) are kept in the database (`src/lib/auth/counters.ts`); in-memory windows are only a cheap first line. Deleting expired or old rows belongs in the scheduled cleanup (`src/lib/db/cleanup.ts`), not on the request path. Bump `SCHEMA_VERSION` in `src/lib/db/schema.ts` when a migration changes.
- Holders and age in the lists come from stored token facts (`src/lib/data/facts/`), filled a few coins per scheduled run; never fetch them per list view. A coin's age is the days since its first market price; never copy a pool's age into a coin's `ageDays` (only DEX-only tokens use their pool's age).
- Symbols are not unique: show the mint with a copy icon (`MintLine` in `src/components/market/token-identity.tsx`) wherever a token is listed, keep the copy button outside row links, and when there is no Solana mint copy something else only with a warning (`copyTarget` in `src/lib/identity.ts`). A tokenized stock's market cap is labelled "Token market cap", never shown as the company's value.
- On live data "Longtail heat" is price breadth (`longtailHeat` in `src/lib/heat.ts`), never a social figure; label it as such.

**UI**

- Use the design tokens defined in `@theme` in `src/app/globals.css` (`bg-brand`, `text-accent`, `text-mint`, `bg-glass/[0.05]`, `bg-panel`, `border-line`, …) rather than arbitrary hex values, and check new UI in both the dark and the light theme.
- Numbers in tables and charts use the `num` class plus `font-mono` so they align.
- A new public screen also needs a `description` and `alternates.canonical` in its `metadata` and an entry in `src/app/sitemap.ts`; personal screens get `robots: { index: false }` instead.
- Every new screen needs an entry in `TITLES` in `src/components/layout/app-shell.tsx` and in `NAV_ROUTES` (`src/components/layout/nav-config.ts`). Placement lists decide where it appears: `NAV_PRIMARY` (sidebar), `NAV_MORE` (the sidebar's More menu), `NAV_SECONDARY` (sidebar bottom) and `NAV_MOBILE` (the five-item phone bottom bar). The watchlist lives only in the top bar.
- The command palette loads its tokens from `GET /api/palette` when first opened; don't pass large lists through the root layout, which ships with every page.
- Only pages that show the whole token list may build it (`getTokens()` / `getMarket()`): a build costs about 0.7 s of CPU, which the host bills. The layout's status labels use `getShellStatus()`, and other pages borrow the last build with `peekTokens()`, which may be null.
- Interactive elements smaller than 32px get `pointer-coarse:min-h-9` (or `pointer-coarse:size-9` for icon buttons) so touch targets grow without changing desktop spacing.

**Secrets and data**

- Never commit API keys, tokens, passwords or real `.env` files. `.env*` is gitignored; only `.env.example` with empty placeholders is tracked.
- Don't add personal data to mock datasets, screenshots or tests.

## Reporting bugs and requesting features

Open a GitHub issue with:

- what you expected and what happened instead,
- steps to reproduce (route, settings, browser),
- screenshots if the problem is visual.

**Security issues are different:** please follow [SECURITY.md](SECURITY.md) and don't post them in public issues.

## Licence

Longtail Scout AI is released under the [MIT License](LICENSE). By submitting a contribution you agree that it is licensed under the same terms.
