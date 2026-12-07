import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { AppShell, type ShellTicker } from "@/components/layout/app-shell";
import { PreferencesProvider } from "@/components/providers/preferences-provider";
import { ToastProvider } from "@/components/providers/toast-provider";
import { WatchlistProvider } from "@/components/providers/watchlist-provider";
import { CoinGeckoError } from "@/lib/data/coingecko/client";
import { getDataSource } from "@/lib/data/resolve";
import type { SourceInfo } from "@/lib/data/source";
import type { PaletteToken } from "@/lib/types";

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
  title: {
    default: "Longtail Scout AI — Solana long-tail intelligence",
    template: "%s · Longtail Scout AI",
  },
  description:
    "AI-powered Solana token discovery and market intelligence. Scan the long tail, score every setup, and research with grounded theses.",
  applicationName: "Longtail Scout AI",
  keywords: ["Solana", "crypto", "token scanner", "market intelligence", "AI research"],
  icons: {
    icon: [
      {
        url:
          "data:image/svg+xml," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#b6f24a"/><path d="M6 23 L12 14.4 L17.2 18.8 L26 8" fill="none" stroke="#0a1206" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="26" cy="8" r="2.6" fill="#0a1206"/></svg>',
          ),
      },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: "#06070a",
  colorScheme: "dark",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { provider, info } = await getDataSource();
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
  } catch (error) {
    if (!(error instanceof CoinGeckoError)) throw error;
    source = { ...info, error: error.kind };
  }
  return (
    <html lang="en" className={`${inter.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <PreferencesProvider>
          <WatchlistProvider>
            <ToastProvider>
              <AppShell tokens={tokens} ticker={ticker} source={source}>
                {children}
              </AppShell>
            </ToastProvider>
          </WatchlistProvider>
        </PreferencesProvider>
      </body>
    </html>
  );
}
