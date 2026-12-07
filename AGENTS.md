# Project notes

AI coding agents read this file before every change. Add anything they should always remember about this project. Human contributors: see `CONTRIBUTING.md`.

## Longtail Scout AI

Independent project for an AI-powered Solana token discovery dashboard. Nothing here is shared with other projects. Never connect this repository to, merge it with, or push it to another project's repository.

- **Stack:** Next.js 16.5 (App Router, Turbopack) · React 19 · TypeScript strict · Tailwind CSS 4 · Recharts 3 · custom SVG icons (no icon library) · Bun 1.4.5 as package manager (`bun.lock`).
- **Phase:** 1–4 done; phase 3 (live CoinGecko data) complete, plus a New on Solana feed (CoinGecko new pools + DexScreener). Phase 5 (AI research with Gemini) is in; no auth or database yet (phase 6).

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
- Currency conversion uses a fixed FX table in `src/lib/currency.ts`; USD is the default.

## Conventions

- Numbers in tables and charts use the `num` class plus `font-mono` for alignment.
- Every new screen needs an entry in `TITLES` in `src/components/layout/app-shell.tsx` and in `NAV_PRIMARY`/`NAV_SECONDARY` if it should be navigable.
- Keep `npx tsc --noEmit` clean before finishing.

## Verified

- `/`, `/explorer`, `/scanner`, `/new`, `/research`, `/watchlist`, `/settings`, `/token/[slug]` all render 200. Unknown slugs hit `token/[slug]/not-found.tsx` with a 404.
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
- AI research (`src/lib/ai/`, `POST /api/research`): Gemini free tier, pinned model `gemini-3.5-flash-lite`, key only in `GEMINI_API_KEY` (server, header `x-goog-api-key`). Only the allow-listed public facts from `buildFactSheet` are sent — never creator-written descriptions or links, never anything about the visitor; names and symbols go through `cleanText`. The model must cite fact ids; `parseModelOutput` drops uncited claims and advice/predictions, and a run that fails validation is not shown. Sources, coverage and unknowns are computed by the app, never by the model. Limits live in `src/lib/ai/limits.ts` (5 runs/hour per hashed visitor — IPv6 grouped by /64 — 300/day, concurrency 2, pause after a provider 429, 15-minute cache); runs that fail before reaching the model are refunded. The route checks Content-Length and reads at most 4 KB. The advice filter (`isAdvice`, English + Somali) is best effort; never promise it catches everything. `/research?tokens=` looks up at most one unlisted token and is rate-limited in `src/proxy.ts` like token pages. Bump `PROMPT_VERSION` when rules or schema change. Unit tests never call Gemini.
- Loading screens (`PageSkeleton`) live in the list pages' own `loading.tsx` (the Overview page sits in the `(overview)` route group for that). Never add a `loading.tsx` at the app root or above `/token/[slug]`: streaming would send HTTP 200 before an unknown slug can return its 404.
- `next.config.ts` sends baseline security headers and disables `X-Powered-By`. `X-Frame-Options` / `frame-ancestors` apply in production only, because dev previews embed the app in an iframe. A full CSP waits for real providers and auth.
- `priceSeries` (`src/lib/selectors.ts`) uses a geometric path that ends exactly at the quoted price. A linear path went negative for weekly gains above ~80% and flattened the chart.
- Vitest config is `vitest.config.mts` (ESM), which keeps Vite's config loader warning-free.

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
- Tests: 191 passing across score, format, selectors, CoinGecko client, normaliser, derivations, coin-list helpers and the DexScreener client/normaliser
- Build: 9 routes, all dynamic (they read the data-source cookie)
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

