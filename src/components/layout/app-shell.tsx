"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { backFallback, NAV_ALL } from "@/components/layout/nav-config";
import { Logo, Sidebar } from "@/components/layout/sidebar";
import { BottomNav, BOTTOM_NAV_SPACE } from "@/components/layout/bottom-nav";
import { CommandPalette } from "@/components/layout/command-palette";
import { DemoBanner } from "@/components/layout/demo-banner";
import type { SourceInfo, SourceStatus } from "@/lib/data/source";
import { delayedText } from "@/lib/data/status-text";
import { WithSourceStatus } from "@/components/layout/source-status";
import { useWatchlist } from "@/components/providers/watchlist-provider";
import { useAlertsFeed } from "@/components/alerts/alerts-feed";
import { useSessionUser } from "@/components/providers/session-provider";
import { XLinks } from "@/components/layout/x-links";
import { SolanaMark } from "@/components/ui/solana-mark";
import { SITE_DESCRIPTION } from "@/lib/seo";
import { formatPct, formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";

const TITLES: Record<string, { title: string; sub: string }> = {
  "/": { title: "Market Overview", sub: "Long-tail intelligence across the Solana ecosystem" },
  "/explorer": { title: "Token Explorer", sub: "Every tracked asset, sortable and filterable" },
  "/bubbles": { title: "Token Bubbles", sub: "What moved up or down, at a glance" },
  "/whales": { title: "Whale Trades", sub: "Large buys and sells in the most traded Solana tokens" },
  "/scanner": { title: "Longtail Scanner", sub: "Find asymmetric setups before they trend" },
  "/new": { title: "New", sub: "Fresh Solana launches and memecoins, as they happen" },
  "/research": { title: "AI Research", sub: "Structured research runs with thesis, risks and sources" },
  "/watchlist": { title: "Watchlist", sub: "Your saved tokens, alerts and notes" },
  "/settings": { title: "Settings", sub: "Display, scanner, score and research preferences" },
  "/login": { title: "Sign in", sub: "Sign in to your Longtail Scout account" },
  "/profile": { title: "Profile", sub: "Your account and personal details" },
  "/alerts": { title: "Alerts", sub: "Price alerts for your watchlist, on this device and your phone" },
  "/privacy": { title: "Privacy Policy", sub: "What is stored, why, and how to delete it" },
  "/terms": { title: "Terms of Use", sub: "Research only: not financial advice, no trading" },
};

/** "G X" shortcut hints from the nav config → route, keyed by the second key ("o", "e", ","…). Covers every route, not only sidebar items. */
const SHORTCUT_ROUTES = new Map<string, string>(
  NAV_ALL.map((item) => [item.shortcut.split(" ")[1].toLowerCase(), item.href]),
);

/** SOL reference price for the top bar. Null fields render as a dash. */
export interface ShellTicker {
  solPrice: number | null;
  solChange24h: number | null;
}

/** The status label: null while the live data is still being checked (never plain "Live" before it is known). */
function statusView(live: boolean, source: SourceInfo | null): { label: string; title: string; dot: string } {
  if (!live) return { label: "Simulated", title: "Simulated demo dataset", dot: "bg-amber text-amber" };
  if (!source) return { label: "Live · checking", title: "Checking the live data", dot: "bg-dim text-dim" };
  return source.error
    ? { label: "Live · error", title: "Live data is unavailable right now", dot: "bg-rose text-rose" }
    : source.stale
      ? { label: "Live · delayed", title: delayedText(source.staleReason, source.staleAsOf).title, dot: "bg-amber text-amber" }
      : source.partial
        ? { label: "Live · partial", title: "Live data is partial: some sources are still loading", dot: "bg-amber text-amber" }
        : { label: "Live", title: "Live market data", dot: "bg-mint text-mint" };
}

export function AppShell({
  children,
  ticker,
  source,
  status,
}: {
  children: React.ReactNode;
  ticker: ShellTicker;
  /** Resolved on the server: the source actually serving this request. */
  source: SourceInfo;
  /** The live data's health, streamed after the first byte (see WithSourceStatus). */
  status: Promise<SourceStatus>;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { items } = useWatchlist();
  // New alerts show as a dot on the watchlist star (the top bar holds only the watchlist, by the owner's choice).
  const unreadAlerts = useAlertsFeed(useSessionUser()?.id ?? null).unread;
  // Same number as the Watchlist page's "saved" count, including tokens outside the current list.
  const count = items.length;
  const live = source.active === "coingecko";
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Pages of this site visited in this tab before the current one (back steps it may take without leaving the
  // site). The installed app has no browser back button, so the top bar carries one.
  const depth = useRef(0);
  const popped = useRef(false);
  // The path last counted: effects may run twice for one page (React's development checks), which must not count as a visit.
  const countedPath = useRef<string | null>(null);
  useEffect(() => {
    const onPop = () => {
      popped.current = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (countedPath.current === null || countedPath.current === pathname) {
      countedPath.current = pathname;
      return;
    }
    countedPath.current = pathname;
    if (popped.current) depth.current = Math.max(0, depth.current - 1);
    else depth.current += 1;
    popped.current = false;
  }, [pathname]);
  const fallback = backFallback(pathname);
  const goBack = () => {
    if (depth.current > 0) router.back();
    else if (fallback) router.push(fallback);
  };

  useEffect(() => {
    // "G" then a letter jumps to a screen (the hints shown in the sidebar), like ⌘K/Ctrl+K opens the palette.
    let pendingG = 0;
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      const key = event.key.toLowerCase();
      if (pendingG && Date.now() - pendingG < 1_200) {
        pendingG = 0;
        const href = SHORTCUT_ROUTES.get(key);
        if (href) {
          event.preventDefault();
          router.push(href);
        }
        return;
      }
      if (key === "g") pendingG = Date.now();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [router]);

  const isTokenDetail = pathname.startsWith("/token/");
  const meta =
    TITLES[pathname] ??
    (pathname.startsWith("/whales/wallet/")
      ? { title: "Whale Wallet", sub: "Labels, whale trades and profit of one Solana wallet" }
      : {
          title: isTokenDetail ? "Token Detail" : "Longtail Scout",
          sub: isTokenDetail ? "Full profile, price chart, score breakdown and risk" : "Solana long-tail intelligence",
        });

  return (
    <div className="app-bg flex min-h-screen">
      {/* First focusable element: lets keyboard users jump past the sidebar and top bar. Hidden until focused. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-[calc(env(safe-area-inset-top)+0.75rem)] focus:z-[100] focus:rounded-lg focus:border focus:border-line-strong focus:bg-panel focus:px-3 focus:py-2 focus:text-[12px] focus:font-medium focus:text-ink focus:shadow-2xl"
      >
        Skip to content
      </a>
      <div className="sticky top-0 hidden h-screen lg:block">
        <Sidebar source={source} status={status} />
      </div>

      <div className={cn("flex min-w-0 flex-1 flex-col", BOTTOM_NAV_SPACE)}>
        <header className="sticky top-0 z-40 border-b border-line bg-void/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-5 lg:px-6">
            {fallback ? (
              // An arrow only (no word), by the owner's choice; the name is for screen readers.
              <button
                type="button"
                onClick={goBack}
                aria-label="Go back"
                className="-ml-1 grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-panel/70 text-muted transition-colors hover:border-line-strong hover:text-ink pointer-coarse:size-9"
              >
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                  <path d="M14.5 5.5 8 12l6.5 6.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : null}
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="truncate text-[14px] font-semibold tracking-tight text-ink">{meta.title}</h1>
                {/*
                  Data status below lg, where the badge on the right and the sidebar are hidden, so phones also see
                  delayed / partial / error. A label, not a control: the top bar's only action is the watchlist star.
                */}
                <WithSourceStatus source={source} status={status}>
                  {(resolved) => {
                    const view = statusView(live, resolved);
                    return (
                      <span
                        title={view.title}
                        className="flex shrink-0 items-center gap-1 rounded-md border border-line bg-panel/70 px-1.5 py-0.5 lg:hidden"
                      >
                        <span className={cn("size-1.5 rounded-full", view.dot)} aria-hidden />
                        <span className="whitespace-nowrap text-[9.5px] font-medium leading-none text-muted">{view.label}</span>
                        <span className="sr-only">: {view.title}</span>
                      </span>
                    );
                  }}
                </WithSourceStatus>
              </div>
              <p className="hidden truncate text-[11px] text-dim lg:block">{meta.sub}</p>
            </div>

            <div className="ml-auto flex items-center gap-2">
              <div className="hidden items-center gap-3 rounded-lg border border-line bg-panel/70 px-2.5 py-1 lg:flex">
                <span className="flex items-center gap-1.5 text-[11px]">
                  <SolanaMark className="h-3.5 w-4 shrink-0" />
                  <span className="sr-only">SOL</span>
                  <span className="num font-mono text-ink">
                    {ticker.solPrice === null ? "—" : formatPrice(ticker.solPrice, "USD")}
                  </span>
                </span>
                {ticker.solChange24h === null ? null : (
                  <span
                    className={cn("num font-mono text-[10.5px]", ticker.solChange24h >= 0 ? "text-mint" : "text-rose")}
                  >
                    {formatPct(ticker.solChange24h)}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="hidden h-8 items-center gap-2 rounded-lg border border-line bg-panel/70 px-2.5 text-[11.5px] text-dim transition-colors hover:border-line-strong hover:text-muted lg:flex"
              >
                <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                  <circle cx="11" cy="11" r="7" />
                  <path d="M16.5 16.5 21 21" strokeLinecap="round" />
                </svg>
                <span>Search</span>
                <kbd className="rounded border border-line bg-glass/[0.04] px-1 py-px font-mono text-[9px]">⌘K</kbd>
              </button>

              <Link
                href="/watchlist"
                aria-current={pathname === "/watchlist" ? "page" : undefined}
                className={cn(
                  "relative grid size-8 place-items-center rounded-lg border bg-panel/70 transition-colors hover:text-ink pointer-coarse:size-9",
                  pathname === "/watchlist" ? "border-accent/50 text-accent" : "border-line text-muted",
                )}
                aria-label={`Watchlist, ${count} ${count === 1 ? "token" : "tokens"}${unreadAlerts > 0 ? `, ${unreadAlerts} new ${unreadAlerts === 1 ? "alert" : "alerts"}` : ""}`}
              >
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                  <path d="M12 3.6l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 17.1l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9z" strokeLinejoin="round" />
                </svg>
                {count > 0 ? (
                  <span className="num absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full btn-brand px-1 text-[8.5px] font-bold">
                    {count}
                  </span>
                ) : null}
                {unreadAlerts > 0 ? (
                  <span className="absolute -bottom-0.5 -left-0.5 size-2.5 rounded-full bg-rose ring-2 ring-void" aria-hidden />
                ) : null}
              </Link>

              <WithSourceStatus source={source} status={status}>
                {(resolved) => {
                  const view = statusView(live, resolved);
                  return (
                    <span
                      title={view.title}
                      className="hidden items-center gap-1.5 rounded-lg border border-line bg-panel/70 px-2 py-1 lg:flex"
                    >
                      <span className={cn("size-1.5 animate-[pulse-dot_2s_ease-in-out_infinite] rounded-full", view.dot)} aria-hidden />
                      <span className="text-[10px] font-medium text-muted">{view.label}</span>
                    </span>
                  );
                }}
              </WithSourceStatus>
            </div>
          </div>
        </header>

        {/*
          Target of the skip link. tabIndex -1 lets it take focus so the next Tab continues inside the page; it is not
          a control, so it draws no focus outline. The scroll margin keeps its top clear of the sticky top bar.
        */}
        <main
          id="main"
          tabIndex={-1}
          className="min-w-0 flex-1 scroll-mt-[calc(3.5rem+env(safe-area-inset-top))] px-4 py-4 outline-none sm:px-5 sm:py-5 lg:px-6 lg:py-6"
        >
          {source.active === "mock" ? <DemoBanner liveAvailable={source.liveAvailable} /> : null}
          {children}
        </main>

        <footer className="mt-auto border-t border-line bg-panel/40 px-4 text-[10.5px] text-dim sm:px-5 lg:px-6">
          {/* The logo and what the site is (the same sentence search engines show), then the X accounts. */}
          <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
              <div className="shrink-0">
                <Logo lazy />
              </div>
              <p className="max-w-md text-[11px] leading-snug text-muted">{SITE_DESCRIPTION}</p>
            </div>
            <XLinks />
          </div>
          <div className="flex flex-col gap-1 border-t border-line/60 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            {/* Attribution required by the data providers' terms: keep it on every page, readable in both themes. */}
            <span>Data: CoinGecko · DexScreener</span>
            <span className="flex flex-wrap items-center gap-x-3">
              <Link href="/privacy" className="hover:text-muted pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center">
                Privacy
              </Link>
              <Link href="/terms" className="hover:text-muted pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center">
                Terms
              </Link>
            </span>
          </div>
        </footer>
      </div>

      <BottomNav />

      {paletteOpen ? (
        // Loads its token list on first open (GET /api/palette) for the source this page was rendered with.
        <CommandPalette onClose={() => setPaletteOpen(false)} source={source.active} />
      ) : null}
    </div>
  );
}
