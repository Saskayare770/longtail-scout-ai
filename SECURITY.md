# Security Policy

## Supported versions

Longtail Scout AI is a public beta (`0.1.x`), live at https://www.longtailscout.io. Security fixes are made on the `main` branch only.

| Version | Supported |
| --- | --- |
| `main` (0.1.x) | Yes |
| Older commits | No |

## Reporting a vulnerability

**Please don't open a public issue, discussion or pull request for a security problem.**

Report it privately through GitHub instead
([direct link](https://github.com/Saskayare770/longtail-scout-ai/security/advisories/new)):

1. Go to the repository's **Security** tab.
2. Click **Report a vulnerability**.
3. Describe the issue, including:
   - what is affected (file, route or dependency),
   - steps to reproduce or a proof of concept,
   - the impact you expect,
   - any fix you'd suggest.

Only the maintainers can see the report. This is a volunteer project, so responses are best effort. You'll be kept updated in the advisory thread, and credited when a fix is published unless you'd rather stay anonymous.

## Scope

The app renders on a server that calls the CoinGecko Pro API (with a secret key), the public DexScreener API and a Solana RPC endpoint (whose URL may carry a key), then shows that data in the browser. Signed-out visitors keep preferences and the watchlist in their own `localStorage`. Optional accounts (email code or Solana wallet signature) store an email or wallet address, a name and photo, synced preferences, watchlist and research history, alert levels and push subscriptions in a libSQL database, next to anonymous page-view and error counts. Relevant reports include:

- **the server-side API key:** any way to read `COINGECKO_API_KEY` or make it reach the browser, logs or another host;
- **quota abuse:** ways to make the server spend CoinGecko credits, DexScreener calls or Solana RPC credits at scale (for example around the `/token/*` rate limit in `src/proxy.ts` or the untracked-mint lookup budget), or to make every page fail;
- **cache poisoning:** making one visitor's request change what other visitors see;
- **third-party content:** token names, descriptions, links and logos come from token creators via CoinGecko and DexScreener — cross-site scripting, unsafe links (anything other than https, or a link labelled as one site that leads to another) or images from hosts outside the allow-list;
- **AI research** (`POST /api/research`, `src/lib/ai/`): leaking `GEMINI_API_KEY` or `GROQ_API_KEY`, bypassing the per-visitor/daily limits, prompt injection through token names or the question that gets the model to break its rules (advice, invented facts) past validation, or getting non-public data into a prompt;
- **accounts** (`src/lib/auth/`, `src/app/api/auth/`, `src/app/api/me/`): signing in as someone else, guessing or replaying sign-in codes or wallet nonces, linking an email or wallet you don't control, reading or changing another account's data or photo, session theft, cross-site request forgery, or sign-in codes, tokens or addresses leaking into logs or responses;
- **alerts and the scheduled check** (`src/lib/alerts/`, `GET /api/cron/alerts`, `/api/me/push`): running the check without `CRON_SECRET`, registering a push endpoint outside the known push services (server-side request forgery), receiving another account's notifications, or a device that keeps getting notifications after its session ended;
- **self-hosted telemetry** (`src/lib/telemetry/`, `/api/telemetry/*`): getting personal data (addresses, emails, query strings, tokens) stored, or filling the database past its caps;
- **the Content-Security-Policy** set in `src/proxy.ts`, and other headers in `next.config.ts`;
- cross-site scripting or injection through `localStorage`-backed data;
- vulnerable or malicious dependencies (CI runs `bun audit`; Dependabot proposes updates).

Wrong or missing market numbers are data bugs, not security issues — please report those as normal issues. The simulated dataset is labelled as such everywhere; if it is ever shown as live, that is a bug worth reporting too.
