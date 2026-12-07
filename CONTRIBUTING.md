# Contributing to Longtail Scout AI

Thanks for your interest in improving Longtail Scout AI. Bug reports, fixes, docs and design polish are all welcome.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Current scope

The app shows live Solana data from the CoinGecko Pro API when a key is configured, and a labelled simulated dataset otherwise.

- CoinGecko and DexScreener are called from the server only (`src/lib/data/coingecko/`, `src/lib/data/dexscreener/`). DexScreener needs no key and gets no credentials. Gemini (AI research) is called from the server only, with the key in `GEMINI_API_KEY`. No analytics yet.
- A DexScreener boost is paid promotion: always label it as paid, never as a quality signal.
- New third-party hosts (scripts, images, fonts, APIs) must be added to the Content-Security-Policy in `src/proxy.ts`, and must not be reachable from user-controlled input.
- No auth, accounts or database yet (phase 6) — open an issue first if you want to work on it.
- AI research (`src/lib/ai/`) sends only the allow-listed facts from `buildFactSheet` to Gemini. Don't add creator-written text, user data or anything secret to the prompt; keep citations mandatory and validation strict; unit tests must stub `fetch`.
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
- Any metric may be `null`. Display it with `orDash`, sort with `compareNullable`, sum with `sumKnown` — never replace missing data with 0, and never show simulated content as live.
- The Longtail Score is the pure function `computeScore` in `src/lib/score.ts`. Default weights are volume 30, momentum 20, liquidity quality 20, data quality 15, market-cap suitability 15; users can change them, and any set must add up to 100. Missing data must stay `null` — never substitute 0. Risk flags stay separate from the score. Don't move scoring logic into components.
- All mock timestamps derive from `MOCK_NOW` in `src/lib/mock/clock.ts`.
- Mock series use the seeded PRNG (`hashString` + `seededRandom` in `src/lib/utils.ts`). Never use `Math.random()` in data modules — it breaks hydration.
- Currency conversion uses the fixed FX table in `src/lib/currency.ts`. USD is the default.
- Preferences and watchlist use `useSyncExternalStore` against a module-level store plus `localStorage` (`src/components/providers/`). Don't convert them to `useEffect` + `setState`.

**UI**

- Use the design tokens defined in `@theme` in `src/app/globals.css` (`bg-brand`, `text-accent`, `text-mint`, `bg-glass/[0.05]`, `bg-panel`, `border-line`, …) rather than arbitrary hex values, and check new UI in both the dark and the light theme.
- Numbers in tables and charts use the `num` class plus `font-mono` so they align.
- Every new screen needs an entry in `TITLES` in `src/components/layout/app-shell.tsx`, and in `NAV_PRIMARY` / `NAV_SECONDARY` (`src/components/layout/nav-config.ts`) if it should appear in navigation.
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
