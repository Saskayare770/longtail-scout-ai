"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { NAV_PRIMARY, NAV_SECONDARY } from "@/components/layout/nav-config";
import { Sidebar } from "@/components/layout/sidebar";
import { CommandPalette } from "@/components/layout/command-palette";
import type { SourceInfo } from "@/lib/data/source";
import { useWatchlist } from "@/components/providers/watchlist-provider";
import { formatPct, formatPrice } from "@/lib/format";
import type { PaletteToken } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";

const TITLES: Record<string, { title: string; sub: string }> = {
  "/": { title: "Market Overview", sub: "Long-tail intelligence across the Solana ecosystem" },
  "/explorer": { title: "Token Explorer", sub: "Every tracked asset, sortable and filterable" },
  "/scanner": { title: "Longtail Scanner", sub: "Find asymmetric setups before they trend" },
  "/new": { title: "New on Solana", sub: "Fresh launches and memecoins from CoinGecko and DexScreener" },
  "/research": { title: "AI Research", sub: "Structured research runs with thesis, risks and sources" },
  "/watchlist": { title: "Watchlist", sub: "Your saved tokens, alerts and notes" },
  "/settings": { title: "Settings", sub: "Data source, display and scanner preferences" },
};

/** "G X" shortcut hints from the nav config → route, keyed by the second key ("o", "e", ","…). */
const SHORTCUT_ROUTES = new Map<string, string>(
  [...NAV_PRIMARY, ...NAV_SECONDARY].map((item) => [item.shortcut.split(" ")[1].toLowerCase(), item.href]),
);

/** SOL reference price for the top bar. Null fields render as a dash. */
export interface ShellTicker {
  solPrice: number | null;
  solChange24h: number | null;
}

export function AppShell({
  children,
  tokens,
  ticker,
  source,
}: {
  children: React.ReactNode;
  tokens: PaletteToken[];
  ticker: ShellTicker;
  /** Resolved on the server: the source actually serving this request. */
  source: SourceInfo;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { items } = useWatchlist();
  // Same number as the Watchlist page's "saved" count, including tokens outside the current list.
  const count = items.length;
  const live = source.active === "coingecko";
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  // The mobile drawer is a modal dialog: focus moves in, Escape and Tab stay inside, focus returns on close.
  useEffect(() => {
    if (!mobileOpen) return;
    const drawer = drawerRef.current;
    const menuButton = menuButtonRef.current;
    drawer?.querySelector<HTMLElement>("[data-drawer-close]")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
        return;
      }
      if (event.key !== "Tab" || !drawer) return;
      const focusable = [...drawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      menuButton?.focus();
    };
  }, [mobileOpen]);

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
  const meta = TITLES[pathname] ?? {
    title: isTokenDetail ? "Token Detail" : "Longtail Scout",
    sub: isTokenDetail ? "Full profile, price chart, score breakdown and risk" : "Solana long-tail intelligence",
  };

  return (
    <div className="app-bg flex min-h-screen">
      <div className="sticky top-0 hidden h-screen lg:block">
        <Sidebar source={source} watchCount={count} />
      </div>

      {mobileOpen ? (
        <div className="fixed inset-0 z-[70] lg:hidden">
          <div className="absolute inset-0 bg-void/75 backdrop-blur-sm" onClick={() => setMobileOpen(false)} aria-hidden />
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="relative h-full w-[248px] animate-[fade-in_0.15s_ease] shadow-2xl"
          >
            <button
              type="button"
              data-drawer-close
              aria-label="Close navigation"
              onClick={() => setMobileOpen(false)}
              className="absolute right-2 top-3 z-10 grid size-8 place-items-center rounded-lg text-muted ring-1 ring-inset ring-line hover:text-ink pointer-coarse:size-9"
            >
              <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
                <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
              </svg>
            </button>
            <Sidebar mobile source={source} watchCount={count} onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 border-b border-line bg-void/80 backdrop-blur-xl">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-5 lg:px-6">
            <button
              ref={menuButtonRef}
              type="button"
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
              aria-haspopup="dialog"
              onClick={() => setMobileOpen(true)}
              className="grid size-8 place-items-center rounded-lg text-muted ring-1 ring-inset ring-line hover:text-ink lg:hidden"
            >
              <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
                <path d="M3 5.5h14M3 10h14M3 14.5h9" strokeLinecap="round" />
              </svg>
            </button>

            <div className="min-w-0">
              <h1 className="truncate text-[14px] font-semibold tracking-tight text-ink">{meta.title}</h1>
              <p className="hidden truncate text-[11px] text-dim sm:block">{meta.sub}</p>
            </div>

            <div className="ml-auto flex items-center gap-2">
              <div className="hidden items-center gap-3 rounded-lg border border-line bg-panel/70 px-2.5 py-1 md:flex">
                <span className="flex items-center gap-1.5 text-[11px]">
                  <span className="grid size-4 place-items-center rounded-full bg-[linear-gradient(145deg,#9945ff,#14f195)] text-[7px] font-bold text-black">
                    ◎
                  </span>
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
                className="flex h-8 items-center gap-2 rounded-lg border border-line bg-panel/70 px-2.5 text-[11.5px] text-dim transition-colors hover:border-line-strong hover:text-muted"
              >
                <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                  <circle cx="11" cy="11" r="7" />
                  <path d="M16.5 16.5 21 21" strokeLinecap="round" />
                </svg>
                <span className="hidden sm:inline">Search</span>
                <kbd className="hidden rounded border border-line bg-glass/[0.04] px-1 py-px font-mono text-[9px] sm:inline">⌘K</kbd>
              </button>

              <Link
                href="/watchlist"
                className="relative grid size-8 place-items-center rounded-lg border border-line bg-panel/70 text-muted transition-colors hover:text-ink"
                aria-label={`Watchlist, ${count} tokens`}
              >
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                  <path d="M12 3.6l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 17.1l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9z" strokeLinejoin="round" />
                </svg>
                {count > 0 ? (
                  <span className="num absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full btn-brand px-1 text-[8.5px] font-bold">
                    {count}
                  </span>
                ) : null}
              </Link>

              <Link
                href="/settings"
                title={
                  live
                    ? source.error
                      ? `Live data error: ${source.error}`
                      : source.stale
                        ? "Live data is delayed: the last refresh failed, showing data up to 15 minutes old"
                        : source.partial
                          ? "Live data is partial: some sources are still loading"
                          : "Live data from CoinGecko"
                    : "Simulated dataset"
                }
                className="flex items-center gap-1.5 rounded-lg border border-line bg-panel/70 px-2 py-1 pointer-coarse:min-h-9"
              >
                <span
                  className={cn(
                    "size-1.5 animate-[pulse-dot_2s_ease-in-out_infinite] rounded-full",
                    live
                      ? source.error
                        ? "bg-rose text-rose"
                        : source.stale || source.partial
                          ? "bg-amber text-amber"
                          : "bg-mint text-mint"
                      : "bg-amber text-amber",
                  )}
                />
                <span className="text-[10px] font-medium text-muted">{live ? (source.error ? "Live · error" : source.stale ? "Live · delayed" : source.partial ? "Live · partial" : "Live") : "Mock"}</span>
              </Link>
            </div>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-4 sm:px-5 sm:py-5 lg:px-6 lg:py-6">{children}</main>

        <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-[9.5px] text-dim sm:px-5 lg:px-6">
          <span className="font-mono uppercase tracking-[0.14em]">
            Longtail Scout AI · v0.1
          </span>
          <span className="font-mono uppercase tracking-[0.14em]">
            {live ? "Live data · CoinGecko · not financial advice" : "All values simulated · not financial advice"}
          </span>
        </footer>
      </div>

      {paletteOpen ? (
        <CommandPalette onClose={() => setPaletteOpen(false)} tokens={tokens} />
      ) : null}
    </div>
  );
}
