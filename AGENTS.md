# Project notes

AI coding agents read this file before every change. Add anything they should always remember about this project. Human contributors: see `CONTRIBUTING.md`.

## Longtail Scout AI

Independent project for an AI-powered Solana token discovery dashboard. Nothing here is shared with other projects. Never connect this repository to, merge it with, or push it to another project's repository.

- **Stack:** Next.js 16.5 (App Router, Turbopack) · React 19 · TypeScript strict · Tailwind CSS 4 · Recharts 3 · custom SVG icons (no icon library) · Bun 1.4.5 as package manager (`bun.lock`).
- **Phase:** 1–5 done (live CoinGecko data, a New feed with DexScreener, AI research with Gemini + Groq backup). Phase 6 (accounts: email code + Solana wallet sign-in, profile, cross-device sync, libSQL database) is in. Not hosted yet; delivered alerts come later.

## Architecture rules

- Screens never import `@/lib/mock/*` directly. Server pages call `getDataSource()` in `src/lib/data/resolve.ts` (server-only), which returns the CoinGecko provider (`src/lib/data/coingecko/provider.ts`) when `COINGECKO_API_KEY` is set and the `ltsai.source` cookie isn't `mock`, otherwise `mockProvider`. Both implement `DataProvider` (`src/lib/data/provider.ts`).
- Every `TokenMetrics` field except `safetyFlags` may be `null`. Show `orDash(...)` ("—"), sort with `compareNullable`, total with `sumKnown`; never substitute 0. Filters exclude values that cannot be verified when a threshold is active.
- Never present simulated or templated content as live: live failures show `src/app/error.tsx`, never mock data; AI research runs only on live data and the simulated demo is always labelled simulated; labels follow `source` / `token.source`.
- Route params reach CoinGecko only after validation: `isSolanaAddress` for mints, `isCoinId` plus a known-id check (tracked list or daily mint map) for coin ids; misses are remembered for 5 minutes. Never add a code path that sends an unvalidated slug upstream.
- Upstream cost controls (keep them when changing data code): `src/proxy.ts` limits each visitor to 40 token pages a minute (prefetches excluded; per process, so a hosted deploy also needs a platform rule); untracked mints go through `takeLookup()` (60/min) and a free DexScreener check before any CoinGecko call; `guardClient` pauses CoinGecko after unauthorized/rate-limited errors and logs failures without secrets; slugs are only cached as missing when the lookups really answered (never during an outage or cold start).
- `getStatus()` reports `stale` (last rebuild failed, old list served for at most 15 min) and `partial` (a market page or daily map missing); the shell badge shows "Live · delayed" / "Live · partial". Never show old or partial live data as plain "Live".
- The live universe is ~1,500 coins (6 × 250 `/coins/markets`, category solana-ecosystem) + trending on-chain tokens, built by `buildUniverse` at most once a minute (process memo + `once`). List pages get `forList(tokens)` (no score factors/profile/chart); `useScoredTokens` recomputes scores client-side — any component that shows factors must get its tokens through that hook.
- Logos come only from CoinGecko image hosts (`safeImageUrl`), rendered with `next/image` `unoptimized`; `images.unoptimized` keeps the optimizer proxy off. About-card links are https only, built from validated handles.
- Don't copy pool age into a coin's `ageDays` (pool ≠ token age); unknown security checks stay unchecked (`riskUnknown`).
- The Longtail Score is a pure function in `src/lib/score.ts` (`computeScore`). Default weights: volume 30, momentum 20, liquidity quality 20, data quality 15, market-cap suitability 15 (owner-approved model, 2026-12-07). Users can change weights in Settings; `validateWeights` requires 0–100 each and a sum of exactly 100. Missing inputs are `null`, never 0: the factor is left out, the total is rescaled, and below `MIN_COVERAGE` (60%) the total is `null`. Risk (`riskFor`) comes only from safety flags and never feeds the score. Do not move scoring logic into components; screens apply custom weights through `useScoredTokens` / `useScoredToken`.
- All mock timestamps derive from `MOCK_NOW` in `src/lib/mock/clock.ts` so SSR and client render identically.
- Mock series use seeded PRNGs (`hashString` + `seededRandom` in `src/lib/utils.ts`). Never introduce `Math.random()` in data modules — it breaks hydration.
- Preferences and watchlist persist to localStorage via the two providers in `src/components/providers/`. Preference changes set `data-density` / `data-reduced-motion` on `<html>`.
- Design tokens live in `@theme` inside `src/app/globals.css`, with light-theme overrides on `html[data-theme="light"]` (dark navy/indigo + purple is the default; owner-approved palette, 2026-12-07). Use token classes, never arbitrary hex: `bg-brand` (solid purple fill, white text; `btn-brand` for the gradient button), `text-accent` (purple text/links), `text-mint` / `text-rose` (up / down, good / bad), `bg-glass/[0.05]` for overlays (never `bg-white/…`), `bg-panel`, `border-line`, `text-ink` / `text-muted` / `text-dim`. In SVG/Recharts props and inline styles use `var(--color-…)` strings; build SVG ids from sanitised strings, never raw colours. Both themes must stay readable.
- The theme preference (`Preferences.theme`) is applied as `data-theme` on `<html>` by the preferences provider; a pre-paint script in `src/app/layout.tsx` reads the same localStorage key so a saved light theme never flashes dark. Keep the key in sync with `STORAGE_KEY`.
- Animations (card `reveal`, hero `glow-orb`, `CountUp`) are decorative, use opacity/transform only, and switch off with reduced motion (OS setting or the app preference). `CountUp` renders the real value first and only animates the existing text node.
- Currency conversion: on live data USD→SOL comes from the live SOL price and EUR/GBP from CoinGecko `/exchange_rates` (`src/lib/data/fx.ts`: validated bands, 10-minute memo, last good rates for ≤ 24 h, else the fixed table labelled as demo rates). The simulated dataset always uses the fixed table in `src/lib/currency.ts`. `FxRatesProvider` (root layout) sets the rates before anything renders; convert only with `convertFromUsd` / `convertToUsd`, never by reading `FX_RATES`. USD is the default.

## Conventions

- Numbers in tables and charts use the `num` class plus `font-mono` for alignment.
- Every new screen needs an entry in `TITLES` in `src/components/layout/app-shell.tsx` and in `NAV_ROUTES` (`src/components/layout/nav-config.ts`). Placement lists decide where it shows: `NAV_PRIMARY` (sidebar: Overview, Token Explorer, AI Research, New), `NAV_MORE` (sidebar More menu: Scanner, plus the account entry and theme toggle), `NAV_SECONDARY` (Settings) and `NAV_MOBILE` (phone bottom bar: Overview, Explorer, AI Research, New, Settings). On phones Scanner, profile and theme sit in Settings' "Account & app" group. The watchlist lives only in the top bar (star + count), never in the sidebar, bottom bar or Settings (owner decision, 2026-12-08).
- Keep `npx tsc --noEmit` clean before finishing.

## Verified

- `/`, `/explorer`, `/scanner`, `/new`, `/research`, `/watchlist`, `/settings`, `/login`, `/token/[slug]` all render 200; `/profile` redirects to `/login` when signed out. Email-code sign-in, profile name/photo and watchlist sync across a cleared browser were checked end to end in `next dev` (2026-12-08). Alerts: the in-process check fired in-app alerts from watchlist levels on live data; the production CSP accepts the service worker and manifest. Push delivery itself still needs a real browser with notifications allowed (the preview browser denies them) and, for phones, the hosted https site. Unknown slugs hit `token/[slug]/not-found.tsx` with a 404.
- Production build passes; all 9 routes compile.
- Route checks were HTTP status + SSR HTML inspection plus a localStorage contract probe. The screenshots in `artifacts/` were captured from `next dev`.

## Decisions worth keeping

- CoinGecko lives in `src/lib/data/coingecko/`. `client.ts` is `server-only`: the key comes from `COINGECKO_API_KEY` and travels only in the `x-cg-pro-api-key` header; the base URL is fixed to the Pro API (no env override). Errors are `CoinGeckoError` with a stable `kind`; 429/5xx/timeout/network retry with backoff. `normalize.ts` is pure: numbers parse to `null` when missing (never 0), FDV is never used as market cap, unknown security facts stay "unknown". Unit tests use invented fixtures — never real API calls.
- DexScreener lives in `src/lib/data/dexscreener/`. `client.ts` is `server-only`, has a fixed host, sends no credentials and retries once. `normalize.ts` is pure: Solana mints only (`isSolanaAddress`), https links only, images only from allow-listed hosts, pair URLs only on dexscreener.com, missing numbers stay `null`. Link labels come from the URL's real host (`linkFrom`), never from upstream text; a social link pointing at the wrong host is dropped. The New on Solana feed (`loadNewListings` in the CoinGecko provider) is rebuilt at most once a minute (memo + `once`), served stale-while-revalidate for up to 10 minutes, and every stage has a deadline; the overview waits at most 2.5s for it. Mints CoinGecko has not indexed yet get a token page built from their DexScreener pair (`dataProvider: "dexscreener"`, security checks unknown). Listing scores follow the user's weights through `useScoredListings`. Paid boosts must always be labelled as paid; never present a boost as a quality signal.

- `next.config.ts` sets `agentRules: false` — Next 16 was regenerating AGENTS.md on every dev boot.
- `allowedDevOrigins` lists an optional preview host (`FREECODE_PREVIEW_HOST`, documented in `.env.example`) plus `localhost`/`127.0.0.1`. Next 16 blocks cross-origin dev resources by default, which also kills the HMR client — without this, React never hydrates in `next dev`.
- Preferences and watchlist use `useSyncExternalStore` against a module-level store + localStorage. Do not convert these back to `useEffect` + `setState`; lint rejects it and it caused hydration churn.
- Command palette mounts only while open, so it never needs a state-reset effect.
- `src/proxy.ts` sets a per-request nonce CSP in production. Any new third-party script, image, font or API host must be added there (image hosts come from `IMAGE_HOSTS` in `images.ts`), and inline scripts must carry the nonce (`headers().get("x-nonce")`, as the layout's theme script does). Styles allow `'unsafe-inline'` because of inline style attributes.
- Upstream data is time-stamped with `observedAt` (the response's Date minus Age), so a response replayed from Next's fetch cache shows when it was really produced. Work left running after a page stops waiting goes through `keepAlive()` / `after()` so serverless hosts don't kill it.
- `robots.ts` disallows `/token/` (every token page costs API calls); `sitemap.ts` lists the static screens and stays empty until `SITE_URL` is set.
- Keyboard: `G` + the second key of each nav item's `shortcut` navigates (app-shell); keep the hints in `nav-config.ts` and the handler in sync.
- AI research (`src/lib/ai/`, `POST /api/research`): Gemini free tier, pinned model `gemini-3.5-flash-lite`, key only in `GEMINI_API_KEY` (server, header `x-goog-api-key`). Groq is the backup (decision 2026-12-08): `src/lib/ai/groq.ts`, model `openai/gpt-oss-120b`, key only in `GROQ_API_KEY` (header `Authorization: Bearer`). `providerOrder` sends EEA/UK/CH visitors (country header) to Groq only, everyone else Gemini then Groq; the backup is tried only for rate limits, outages, timeouts, blocks or empty answers — a run that fails validation is final. Each provider is paused on its own 429. Only the allow-listed public facts from `buildFactSheet` are sent — never creator-written descriptions or links, never anything about the visitor; names and symbols go through `cleanText`. The model must cite fact ids; `parseModelOutput` drops uncited claims and advice/predictions, and a run that fails validation is not shown. Sources, coverage and unknowns are computed by the app, never by the model. Limits live in `src/lib/ai/limits.ts` (5 runs/hour per hashed visitor — IPv6 grouped by /64 — 300/day, concurrency 2, pause after a provider 429, 15-minute cache); runs that fail before reaching the model are refunded. The route checks Content-Length and reads at most 4 KB. The advice filter (`isAdvice`, English + Somali) is best effort; never promise it catches everything. `/research?tokens=` looks up at most one unlisted token and is rate-limited in `src/proxy.ts` like token pages. Bump `PROMPT_VERSION` when rules or schema change. Unit tests never call Gemini or Groq.
- Loading screens (`PageSkeleton`) live in the list pages' own `loading.tsx` (the Overview page sits in the `(overview)` route group for that). Never add a `loading.tsx` at the app root or above `/token/[slug]`: streaming would send HTTP 200 before an unknown slug can return its 404.
- `next.config.ts` sends baseline security headers and disables `X-Powered-By`. `X-Frame-Options` / `frame-ancestors` apply in production only, because dev previews embed the app in an iframe. A full CSP waits for real providers and auth.
- `priceSeries` (`src/lib/selectors.ts`) uses a geometric path that ends exactly at the quoted price. A linear path went negative for weekly gains above ~80% and flattened the chart.
- Vitest config is `vitest.config.mts` (ESM), which keeps Vite's config loader warning-free.

## Accounts (phase 6)

- Owner decisions (2026-12-08): sign-up/sign-in by 6-digit email code or Solana wallet signature; profile with name and photo; watchlist, preferences and research history follow the account to every device. Codes are mailed from a Gmail account created only for the app (app password in `SMTP_USER`/`SMTP_PASS`), never the owner's personal Gmail.
- Database: libSQL via `src/lib/db/client.ts` (server-only). `LIBSQL_URL`/`LIBSQL_AUTH_TOKEN` (or `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN`, the names the Vercel Turso integration sets) when set, otherwise `data/app.db` (gitignored); on Vercel/Lambda/Netlify a missing remote database is an error, never a local file. Schema and migrations in `src/lib/db/schema.ts`; all SQL uses bound parameters. A hosted (serverless) deploy needs a remote libSQL database.
- Sessions: random token in the httpOnly, SameSite=Lax cookie from `sessionCookieName()` (`__Host-ltsai_session` in production, Secure; `ltsai_session` in dev). The cookie lives 400 days but the database decides: 30 days, sliding daily; it stores only the token's sha256. `getCurrentUser()` gives up after 1.5 s (signed out, not an error). Removing a sign-in method or "Sign out everywhere" (`POST /api/auth/logout {everywhere:true}`) ends the user's other sessions. The root layout resolves the user on the server (`getCurrentUser()`, null if the database is down) and passes it to `SessionProvider`; there is no client-side token.
- Email codes: `crypto.randomInt`, HMAC-SHA256 with `AUTH_SECRET` (≥32 chars), 10 minutes, 5 wrong tries then deleted, single use; checks and use are single atomic statements. Order is generate → send → store, so a failed send never replaces a pending code. Caps (per process): 10/h per network, 5/h and 15/24h per email, 100/h and 400/24h site-wide sends (Gmail limits; failed sends are refunded), 20 wrong tries per email per 24h. `/api/auth/email/start` answers the same whether or not an account exists. Codes are printed to the terminal only when `AUTH_DEV_CODES=true`, `SITE_URL` is unset and the build is not production. Never log a code, token or full email.
- Wallet discovery (`src/components/account/`): injected providers plus the Wallet Standard registration protocol (`wallet-standard.ts`, no packages); on phones without a wallet, "Open in Phantom / Solflare / Backpack" universal links (`wallet-links.ts`) reopen the current https page inside the wallet app. The Solana Mobile packages are deliberately not used (React Native peer deps, large bundle).
- Wallet sign-in: the server issues a nonce and the exact message (5 minutes, single use, bound to the address, consumed atomically). The domain in the message comes only from `siteOrigin()` (`SITE_URL`, else localhost/127.0.0.1/[::1]/`FREECODE_PREVIEW_HOST` in local runs) — never from request headers, or another site could get a signable message for this one; the wallet only calls `signMessage` — never a transaction; Ed25519 is verified with Node crypto.
- The verify routes take `intent`: "signin" (default) starts a fresh session for that email's/wallet's own account; "link" (profile only, needs a session) fills an empty slot on the current account — 409 if it belongs to another account or the slot holds a different value. New accounts are capped at 200/hour. Shared logic: `src/app/api/auth/finish.ts`. Unlinking never removes the last sign-in method. Deleting the account removes the user, sessions and synced data.
- Every JSON route goes through `readJsonRequest` (`src/lib/http/request.ts`: same-origin, JSON content type, Content-Length check, capped read). With `SITE_URL` set, `sameOrigin` requires that exact Origin. API routes are outside the proxy matcher, so they carry their own limits (`src/lib/auth/limits.ts`, per process; LRU eviction, never a full reset). Visitor addresses come from `clientIp()` (right-most X-Forwarded-For entry, or `TRUSTED_PROXY_HOPS` from the right; IPv4-mapped IPv6 unwrapped), shared with `src/proxy.ts` and AI research.
- Avatars: resized in the browser to 256px WebP/JPEG (metadata dropped), ≤256 KB, type sniffed from magic bytes, served by `/api/avatar/[id]` with `nosniff` and `default-src 'none'; sandbox`.
- Sync (`src/components/account/account-sync.tsx` + `sync-control.ts`): localStorage `ltsai.sync.v1` records whose data the browser holds (`owner`) and which kinds changed here without a confirmed save (`dirty`). On every signed-in load: anonymous data is merged into the account once (account preferences win; watchlists/histories unioned); the account's own data is replaced by the account copy unless marked dirty (so deletions on another device stick); another account's leftovers are never uploaded. Saving starts only after the account copy was read, retries with backoff, and keeps kinds dirty until the server confirms. Sign-out flushes, pauses sync, ends the session (throws if that fails), clears the synced stores and reloads; account deletion clears the same way. Stored preferences and watchlists are validated field by field (`mergePreferences`, watchlist `parse`). Synced kinds and size caps live in `DATA_KINDS` in `src/lib/auth/store.ts`.
- Provider names stay out of the UI (owner decision, 2026-12-08). The one exception is the footer credit "Data: CoinGecko · DexScreener" required by the data terms. Link labels are "Chart" / "Market page"; fact sources are "Market data" / "Pair data"; the research UI does not show model names.

## Alerts (Web Push + in-app)

- Owner decision (2026-12-08): alerts reach phones and laptops without email. Server side in `src/lib/alerts/`: pure rules (`rules.ts`: price above/below with 2% re-arm, 24h move ≥ `priceMovePct` at most once per 12 h, nothing fires on unknown prices or when alerts are off), prices from CoinGecko `/simple/price` (coin ids, ≤250 per call) and the on-chain token price endpoint (mints, ≤30 per call), only when live data is configured. Only ids the live data already knows are priced (`knownLiveIds()` in the provider: universe, New feed, daily mint map — memory only; on a cold process the worker loads the daily mint map once via `warmKnownLiveIds()`); mints must decode to 32 bytes; simulated ids are never priced. At most 100 ids per account, ranked by how many accounts watch them, 1,000 per run. A failed batch loses only its own tokens; the run aborts only on unauthorized/forbidden/rate-limited/paused. All CoinGecko callers share one circuit breaker (`src/lib/data/coingecko/guard.ts`).
- The check runs in-process every `ALERT_INTERVAL_MINUTES` (default 5) via `src/instrumentation.ts` → `startAlertWorker()` (off on Vercel/Lambda/Netlify or with `ALERTS_WORKER=off`); serverless hosts schedule `GET /api/cron/alerts` with `CRON_SECRET` at the same interval — on Vercel Hobby (daily crons only) that is `.github/workflows/alerts.yml` (GitHub Actions every 5 minutes; needs the `CRON_SECRET` secret and the `ALERTS_SITE_URL` variable, skips itself until both exist). A database lease held until `start + interval − 30 s` keeps processes from overlapping; each run has a time budget (45 s cron, 3 min in-process), always releases the lease, and starts from a rotating account so nobody is always last. More than 3 alerts for one user in a run become one summary push.
- Web Push via `web-push`: VAPID keys from env or generated once into `app_secrets`. Subscription endpoints are accepted only on known push services (`fcm.googleapis.com`, `android.googleapis.com`, Mozilla, Apple, Windows — SSRF guard). Each subscription is bound to the session that registered it and to the server key it used; ending a session (sign-out, sign out everywhere, unlink, expiry, deletion) deletes its devices, and mismatched keys are dropped before sending. 404/410 delete a device; other 4xx except 429 count as failures (once per run, dropped after 5); 429/5xx/network errors don't count. The `Topic` header is an HMAC with a server secret. VAPID subject: `VAPID_SUBJECT`, else `SITE_URL`, else the public repo URL — never the mailbox. In the browser, the device's owner is remembered (`ltsai.push.owner.v1`): a page load by anyone else, or signed out, unsubscribes it locally instead of re-registering it.
- Browser side: `public/sw.js` (shows notifications, opens same-site paths only, caches nothing), `src/components/alerts/` (push client, feed, toggle), `/alerts` page, manifest + PNG icons (`src/app/manifest.ts`, `src/app/pwa-icon/`, `src/app/apple-icon.tsx`) so iPhones can install the app. CSP allows `worker-src 'self'` and `manifest-src 'self'`. By owner choice the top bar holds only the watchlist: new alerts show as a dot on the star; Alerts lives under More (desktop) and Settings → Account & app (phones).

## Legal pages

- `/privacy` and `/terms` (owner decision, 2026-12-08: required before going public) share `src/components/legal/legal-page.tsx` and are linked from the footer and the sign-in page. They describe what the code really does — when storage, processors, cookies, retention or AI/push behaviour change, update them in the same change. Contact comes from `CONTACT_EMAIL` (never a personal address by default), otherwise the GitHub repository. Each page carries a short Somali summary.

## Monitoring (self-hosted)

- No third-party analytics or error service. `src/lib/telemetry/` stores daily page-view counts per route template (`/token/[slug]`, unknown paths as `(other)`) and error fingerprints (scrubbed message ≤ 300 chars, route, digest, browser family, counts) in the app database. Never store IPs, user ids, emails, cookies, query strings or full URLs. Page views respect Do Not Track / Global Privacy Control and skip bots; error reports carry no personal data. Retention: errors 30 days, views 180 days; at most 2,000 error fingerprints.
- There is no admin page (owner decision, 2026-12-08: not needed while the code is public and unhosted); the counts stay in the database for later.
- Server errors arrive through `onRequestError` in `src/instrumentation.ts`; browser errors through `useReportError` in `error.tsx` / `global-error.tsx`; views through `PageViewBeacon` in the root layout. Telemetry must never throw into the app.

## Commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | Dev server on port 3000 |
| `bun run build` | Production build (also `npm run build`) |
| `bun run test` | Vitest suite, writes `test-results/junit.xml` |
| `bun run typecheck` | `tsc --noEmit` |
| `npx eslint .` | Lint |

## Touch targets

Touch sizing uses Tailwind's `pointer-coarse:` variant, so phone/tablet targets
grow to >=32px while desktop spacing stays exactly as designed. Any new
interactive element smaller than 32px should get a `pointer-coarse:min-h-9`
(or `pointer-coarse:size-9` for icon buttons) rather than being enlarged
unconditionally.

## Quality gates

- TypeScript: clean (`tsc --noEmit`)
- ESLint: clean at repo root (`npx eslint .`)
- Tests: 643 passing (59 files) across score, format, selectors, data clients and normalisers, live FX, AI research (Gemini, Groq, provider order, validation), navigation, research UI, accounts (store, crypto, sync, wallet discovery and links), alerts (rules, subscriptions, prices, store, push, worker, routes, client feed) and telemetry
- Build: all routes dynamic (they read the data-source and session cookies)
- CI: `.github/workflows/ci.yml` runs typecheck, lint, test and build on every push/PR to `main`
- Scope: no CoinGecko calls, no other project touched
- Licence: MIT (`LICENSE`). Repo is open source; keep it that way. Don't change
  the licence without the owner's explicit approval.
- Secrets: none in the repo. `.env*` is gitignored except `.env.example`, which
  holds empty placeholders only.
- Community docs: `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
  `SECURITY.md`. Keep `CONTRIBUTING.md` in sync with the rules in this file.
- Git: default branch `main`. The only remote is this project's own
  `longtail-scout-ai` repository. Pushing and publishing need the owner's
  explicit approval.


<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
