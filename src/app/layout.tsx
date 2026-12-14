import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { AppShell, type ShellTicker } from "@/components/layout/app-shell";
import { PreferencesProvider } from "@/components/providers/preferences-provider";
import { SessionProvider } from "@/components/providers/session-provider";
import { AccountSync } from "@/components/account/account-sync";
import { getCurrentUser } from "@/lib/auth/session";
import { getFxRates } from "@/lib/data/fx";
import { FxRatesProvider } from "@/components/providers/fx-rates-provider";
import { PageViewBeacon } from "@/components/telemetry/page-view-beacon";
import { ToastProvider } from "@/components/providers/toast-provider";
import { WatchlistProvider } from "@/components/providers/watchlist-provider";
import { CoinGeckoError } from "@/lib/data/coingecko/client";
import { getDataSource } from "@/lib/data/resolve";
import { siteUrl } from "@/lib/site";
import { OPEN_GRAPH_BASE, SITE_DESCRIPTION, SITE_TITLE, TWITTER_BASE } from "@/lib/seo";
import type { SourceStatus } from "@/lib/data/source";
import type { DataProvider, MarketTicker } from "@/lib/data/provider";

/**
 * Runs before first paint so a saved light theme never flashes dark and the
 * in-app reduced-motion setting already applies to the first entrance
 * animations. It reads the preferences key (see STORAGE_KEY in
 * preferences-provider.tsx) and only sets data attributes and theme-color.
 */
const THEME_SCRIPT = `try{var p=JSON.parse(localStorage.getItem("ltsai.preferences.v1")||"{}")||{};var d=document.documentElement.dataset;var light=p.theme==="light";d.theme=light?"light":"dark";d.reducedMotion=String(p.reducedMotion===true);d.density=p.density==="compact"?"compact":"cozy";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",light?"#eceefa":"#121430")}catch(e){}`;

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  // Absolute URLs for link previews once the site is hosted (SITE_URL); omitted until then.
  metadataBase: siteUrl() ?? undefined,
  title: {
    default: SITE_TITLE,
    template: "%s · Longtail Scout AI",
  },
  description:
    "Solana token discovery and market intelligence: 3,000+ coins and fresh launches, a transparent Longtail Score and honest risk flags.",
  applicationName: "Longtail Scout AI",
  keywords: ["Solana", "Solana tokens", "crypto", "token scanner", "new Solana tokens", "market intelligence", "AI research"],
  icons: {
    // The owner's logo (public/brand/, made from the source artwork): favicon.ico for browsers, and PNGs in
    // multiples of 48px, which is what Google shows next to search results.
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/brand/icon-48.png", sizes: "48x48", type: "image/png" },
      { url: "/brand/icon-96.png", sizes: "96x96", type: "image/png" },
      { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    // Home-screen icon on iPhone/iPad.
    apple: [{ url: "/brand/apple-icon-180.png", sizes: "180x180", type: "image/png" }],
  },
  // Link previews (WhatsApp, Telegram, X, …). The image is src/app/opengraph-image.tsx.
  // Pages that set their own title use pageMetadata() (src/lib/seo.ts), which gives previews the same title.
  openGraph: { ...OPEN_GRAPH_BASE, title: SITE_TITLE, description: SITE_DESCRIPTION },
  twitter: { ...TWITTER_BASE, title: SITE_TITLE, description: SITE_DESCRIPTION },
  // Google Search Console's HTML-tag check (a public token, not a secret); DNS verification needs no code.
  ...(process.env.GOOGLE_SITE_VERIFICATION?.trim()
    ? { verification: { google: process.env.GOOGLE_SITE_VERIFICATION.trim() } }
    : {}),
  // Installed on a phone's home screen, it opens like an app (needed for alerts on iPhone).
  // "black" gives the status bar its own opaque black strip with white text, readable over both the
  // dark and the light theme ("black-translucent" put white clock text over the light header). The
  // header still pads by env(safe-area-inset-top), which is 0 here, in case the style changes again.
  appleWebApp: { capable: true, title: "Longtail Scout", statusBarStyle: "black" },
};

export const viewport: Viewport = {
  themeColor: "#121430",
  colorScheme: "dark light",
  // Lets the mobile bottom bar pad itself with env(safe-area-inset-bottom) on notched phones.
  viewportFit: "cover",
};

const NO_TICKER: ShellTicker = { solPrice: null, solChange24h: null };

/**
 * How long the status labels wait, after the layout's own loads, for the page to start loading the list.
 * A list page asks for it as soon as it starts rendering, within a few milliseconds of the layout.
 */
const LIST_START_WAIT_MS = 500;

/**
 * The live data's health for the status labels, streamed to them after the first byte. On a page that
 * shows the list (Overview, Explorer, Scanner) it waits for that list and reports on it; the layout never
 * builds the ~3,000-token list itself, so pages without it (token pages, Settings, sign-in…) cost no
 * build (about a second of CPU each). `ready` is the layout's own loads (session, SOL quote): the page
 * renders alongside the layout, so a list page has normally asked for the list by the time they are
 * done. Never rejects (an unreachable source is reported as an error).
 */
async function shellStatus(provider: DataProvider, ready: Promise<unknown>): Promise<SourceStatus> {
  try {
    await ready.catch(() => undefined);
    return await provider.getShellStatus(LIST_START_WAIT_MS);
  } catch (error) {
    return { error: error instanceof CoinGeckoError ? error.kind : "unavailable", stale: false, staleReason: null, staleAsOf: null, partial: false };
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { provider, info } = await getDataSource();
  // Set by src/proxy.ts in production (CSP); undefined in development.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // The shell (top bar, command palette) must render even if the live source is down;
  // the page itself then shows the error. Nothing is substituted with simulated data.
  // The command palette loads its token list from /api/palette the first time it opens,
  // so the 3,000+ entries no longer ride along with every page.
  // The first byte waits only for the session and the SOL quote (one cached call), together.
  const tickerLoad: Promise<MarketTicker> = provider.getTicker().catch(() => NO_TICKER);
  const ready = Promise.all([
    // Resolved on the server for every request; null when signed out (or the account database is unavailable).
    getCurrentUser(),
    // Display currencies: live rates on live data, the labelled fixed table on the simulated dataset.
    tickerLoad.then(async (ticker) => ({ ticker, fx: await getFxRates(provider.live, ticker.solPrice) })),
  ]);
  const status = shellStatus(provider, ready);
  const [user, { ticker, fx }] = await ready;
  return (
    <html lang="en" data-theme="dark" className={`${inter.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <SessionProvider user={user}>
        <PreferencesProvider>
          <WatchlistProvider>
            <AccountSync />
            <PageViewBeacon />
            <ToastProvider>
              <FxRatesProvider value={fx}>
                <AppShell ticker={ticker} source={info} status={status}>
                  {children}
                </AppShell>
              </FxRatesProvider>
            </ToastProvider>
          </WatchlistProvider>
        </PreferencesProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
