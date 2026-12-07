# LONGTAIL SCOUT AI

An AI-powered Solana token discovery and market intelligence dashboard. Built for the long tail — the thousands of small-cap tokens where liquidity depth, holder spread and volume momentum actually tell a story.

> **Phase one: complete UI on simulated data.** No external APIs, no accounts, no database. Every price, score and signal on screen is generated locally. Nothing here is financial advice — see [Disclaimer](#disclaimer).

![Market Overview](artifacts/01-overview-desktop.png)

## Features

- **Market Overview** — KPI tiles, 30-day market-cap chart, sector rotation heatmap, live-style signal feed and an AI market brief.
- **Token Explorer** — search plus tier, sector and risk filters, a minimum-score floor and a sortable table with sparklines.
- **Longtail Scanner** — persistent filters (liquidity, age, holders, score, sectors, high-risk toggle) with ranked candidates and a live score breakdown.
- **Longtail Score** — a transparent, unit-tested research score with published default weights you can change in Settings. Every factor explains itself, missing data is never counted as zero, and risk flags are shown separately (see [Architecture](#architecture)).
- **AI Research** — structured research runs (summary, thesis, risks, sources, confidence) so the reasoning can be audited. Simulated locally in this phase.
- **Token Details** — price chart, score radar, trade flow, risk profile and peer comparison for every token.
- **Watchlist** — star tokens, set price thresholds and keep notes. Saved in your browser.
- **Settings** — currency (USD, EUR, GBP, SOL), display density, sparklines, reduced motion, scanner defaults, score weights, alert thresholds and AI research options.
- **Command palette** — `⌘K` / `Ctrl+K` to jump to any screen or token.
- **Responsive** — desktop sidebar, mobile drawer, and larger touch targets on touch devices.
- **Deterministic** — a fixed mock clock and seeded data mean server and client render identically, every time.

## Tech stack

- Next.js 16.5 (App Router, Turbopack) · React 19 · TypeScript (strict)
- Tailwind CSS 4 · Recharts 3 · custom SVG icons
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

The first `dev` or `build` needs network access once so `next/font` can download the Inter and JetBrains Mono fonts. After that they are served locally — the running app makes no third-party requests.

## Setup and environment variables

**No environment variables are required.** The app runs on its built-in simulated dataset out of the box.

To override something locally, copy the template and edit the copy:

```bash
cp .env.example .env.local
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `COINGECKO_API_KEY` | No | CoinGecko Pro API key for live data. Server-side only — never prefix with `NEXT_PUBLIC_`. Without it the app uses the simulated dataset. |
| `FREECODE_PREVIEW_HOST` | No | Extra hostname allowed to load dev-server resources when `next dev` is reached through a preview proxy instead of `localhost`. Leave empty for normal local development. |

`.env*` files are gitignored; only `.env.example` (placeholders, no real values) is tracked. Never commit secrets.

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

Unit tests use [Vitest](https://vitest.dev) and live next to the code they cover (`src/lib/*.test.ts`):

| Suite | Covers |
| --- | --- |
| `score.test.ts` | Longtail Score factors, weight validation, missing and stale data, coverage, grades and risk |
| `format.test.ts` | Money, percent, compact numbers, currency and relative time |
| `selectors.test.ts` | Scanner filters, series resampling, price-chart paths, mock market snapshot |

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
| `/scanner` | Longtail Scanner — persistent filters, ranked candidates, live score breakdown |
| `/research` | AI Research — simulated research runs with thesis, risks and sources |
| `/token/[slug]` | Token Details — price chart, score radar, trade flow, risk profile, peers |
| `/watchlist` | Watchlist — saved tokens, price thresholds, notes |
| `/settings` | Settings — data source, currency, display, scanner defaults, score model, alerts, AI |

Desktop and mobile captures of every screen live in [`artifacts/`](artifacts/).

![Longtail Scanner](artifacts/03-scanner-desktop.png)

## Data providers

| Provider | Status | Notes |
| --- | --- | --- |
| Simulated dataset (`mock`) | Active | Deterministic demo data. Every figure is labelled "simulated" in the UI. |
| CoinGecko (Pro API) | In progress | Stage 1 done: a server-only client (timeouts, retries with backoff, normalised errors, 5-minute cache) and a tested normaliser for Solana pools, token data, holders and security facts. Not yet connected to the screens. |

The UI never mixes the two: the data-source badge in the top bar always shows which provider is serving the screen.

## Architecture

Screens never import mock data directly. They call `resolveProvider()` in `src/lib/data/mock-provider.ts`, which implements `DataProvider` from `src/lib/data/provider.ts`. Adding the CoinGecko provider in phase two means one new implementation — no component changes.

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

- All figures are simulated. `MOCK_NOW` in `src/lib/mock/clock.ts` anchors every timestamp so server and client render identically.
- Mock series use seeded PRNGs, never `Math.random()`, so pages hydrate without mismatches.
- Preferences and watchlist persist to `localStorage` only.
- Currency conversion uses a fixed FX table so numbers stay reproducible.

## Deployment

Phase one is a standard Next.js app with no required environment variables, so any Node.js host works:

```bash
bun install --frozen-lockfile
bun run build
bun run start        # serves on port 3000; use `bun run start -- -p <port>` to change it
```

It also deploys to Vercel or any platform with Next.js support without extra configuration. Responses carry baseline security headers (`nosniff`, a strict referrer policy, a locked-down permissions policy, and clickjacking protection in production), set in `next.config.ts`.

If you deploy it publicly, keep the simulated-data notices visible: the app shows demo figures, not live market data.

## Limitations

Phase one is a complete interface, not a live trading tool:

- **No live market data.** Every price, volume, holder count, score, signal and chart is simulated and frozen at a fixed point in time. The "CoinGecko" option in Settings is a placeholder until phase two.
- **AI Research calls no model.** Research runs are generated locally from the mock dataset; no prompt leaves the browser.
- **Alerts never fire.** Alert thresholds and watchlist price levels are stored, but nothing is monitored and no email or webhook is sent.
- **Browser-only storage.** Preferences and the watchlist live in `localStorage` — no accounts, no sync across devices, and clearing site data resets them.
- **Fixed exchange rates.** Currency conversion uses a static table, not live FX.
- **Keyboard hints.** Only `⌘K` / `Ctrl+K` is wired; the `G O`-style hints next to sidebar items are labels for now.
- **No backend hardening.** There is no server-side data, auth or rate limiting because there is nothing to protect yet. Review this before connecting real data sources.

## Roadmap

- **Phase two:** a real `DataProvider` backed by CoinGecko, replacing the simulated dataset without component changes.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, project rules and the pull-request checklist. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Please don't report security issues in public issues. See [SECURITY.md](SECURITY.md) for how to report a vulnerability privately.

## License

[MIT](LICENSE)

## Disclaimer

Longtail Scout AI is a software demonstration, **not financial, investment or trading advice**. In phase one all market data is simulated. Token names and tickers refer to real Solana projects for realism only; the prices, scores, risk flags, research text and contract addresses shown next to them are fabricated and say nothing about those projects. This project is not affiliated with, endorsed by, or sponsored by any of them. Do your own research before making any financial decision.
