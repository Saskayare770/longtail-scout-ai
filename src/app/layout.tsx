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
import type { SourceInfo } from "@/lib/data/source";
import type { PaletteToken } from "@/lib/types";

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
    default: "Longtail Scout AI — Solana long-tail intelligence",
    template: "%s · Longtail Scout AI",
  },
  description:
    "Solana token discovery and market intelligence: 1,500+ coins and fresh launches, a transparent Longtail Score and honest risk flags.",
  applicationName: "Longtail Scout AI",
  keywords: ["Solana", "crypto", "token scanner", "market intelligence", "AI research"],
  icons: {
    icon: [
      {
        url:
          "data:image/svg+xml," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#5b21b6"/></linearGradient></defs><rect width="32" height="32" rx="8" fill="url(#g)"/><path d="M6 23 L12 14.4 L17.2 18.8 L26 8" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="26" cy="8" r="2.6" fill="#ffffff"/></svg>',
          ),
      },
    ],
    // Home-screen icon on iPhone/iPad (PNG from src/app/apple-icon.tsx).
    apple: [{ url: "/apple-icon", sizes: "180x180", type: "image/png" }],
  },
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

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { provider, info } = await getDataSource();
  // Set by src/proxy.ts in production (CSP); undefined in development.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // Resolved on the server for every request; null when signed out (or the account database is unavailable).
  const user = await getCurrentUser();
  // The shell (top bar, command palette) must render even if the live source is down;
  // the page itself then shows the error. Nothing is substituted with simulated data.
  let tokens: PaletteToken[] = [];
  let ticker: ShellTicker = { solPrice: null, solChange24h: null };
  let source: SourceInfo = info;
  try {
    const [loadedTokens, market] = await Promise.all([provider.getTokens(), provider.getMarket()]);
    // Only what the shell needs: the full list (1,500+ tokens) stays on the pages that use it.
    tokens = loadedTokens.map((token) => ({
      id: token.id,
      slug: token.slug,
      symbol: token.symbol,
      name: token.name,
      sector: token.sector,
      accent: token.accent,
      mint: token.mint,
      change24h: token.metrics.change24h,
    }));
    ticker = { solPrice: market.solPrice, solChange24h: market.solChange24h };
    const status = await provider.getStatus();
    source = { ...source, stale: status.stale, partial: status.partial };
  } catch (error) {
    if (!(error instanceof CoinGeckoError)) throw error;
    source = { ...info, error: error.kind };
  }
  // Display currencies: live rates on live data, the labelled fixed table on the simulated dataset.
  const fx = await getFxRates(provider.live, ticker.solPrice);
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
                <AppShell tokens={tokens} ticker={ticker} source={source}>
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
