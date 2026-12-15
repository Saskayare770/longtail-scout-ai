"use client";

import type { SourceInfo, SourceStatus } from "@/lib/data/source";
import { delayedText } from "@/lib/data/status-text";
import { WithSourceStatus } from "@/components/layout/source-status";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";
import { AccountEntry } from "@/components/account/account-entry";
import { MORE_ROUTES, NAV_GROUPS, NAV_MORE, NAV_SECONDARY, isNavActive, type NavItem } from "@/components/layout/nav-config";
import { NavIcon } from "@/components/layout/nav-icon";
import { usePreferences } from "@/components/providers/preferences-provider";
import { cn } from "@/lib/utils";

/** The logo and name, linking home. `lazy` (the footer) loads the picture when it scrolls near instead of first. */
export function Logo({ compact, lazy }: { compact?: boolean; lazy?: boolean }) {
  return (
    <Link href="/" className="group flex items-center gap-2.5" aria-label="Longtail Scout AI home">
      {/* The owner's logo on a transparent background (public/brand/logo-wide.png, 234×168): no tile behind it. */}
      <Image
        src="/brand/logo-wide.png"
        alt=""
        width={39}
        height={28}
        priority={!lazy}
        className="h-7 w-auto transition-transform group-hover:scale-105"
      />
      {!compact ? (
        <span className="flex flex-col leading-none">
          <span className="text-[12.5px] font-semibold tracking-[0.02em] text-ink">
            LONGTAIL <span className="text-accent">SCOUT</span>
          </span>
          <span className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.28em] text-dim">AI terminal</span>
        </span>
      ) : null}
    </Link>
  );
}

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex h-8 items-center gap-2.5 rounded-[9px] px-2.5 text-[12px] transition-all duration-200 focus-visible:z-10",
        active
          ? "btn-brand font-medium focus-visible:outline-on-brand focus-visible:outline-offset-[-3px]"
          : "text-muted hover:translate-x-0.5 hover:bg-glass/[0.05] hover:text-ink",
      )}
    >
      <NavIcon name={item.icon} className={active ? "text-on-brand" : "text-dim group-hover:text-accent"} />
      <span className="truncate">{item.label}</span>
      <kbd
        className={cn(
          "ml-auto font-mono text-[8.5px] tracking-wider",
          active ? "text-on-brand/70" : "text-dim/70 group-hover:text-dim",
        )}
      >
        {item.shortcut}
      </kbd>
    </Link>
  );
}

/** Desktop sidebar (lg and up). Phones and tablets use the bottom bar in app-shell.tsx instead. */
/** The data status at the foot of the sidebar; `source` is null while the live data is still being checked. */
function SourceStatusBox({ live, source, liveAvailable }: { live: boolean; source: SourceInfo | null; liveAvailable: boolean }) {
  const view = !live
    ? { dot: "bg-amber text-amber", label: "Simulation mode", detail: liveAvailable ? "Demo dataset · switch to live from the banner" : "Demo dataset · live data not configured" }
    : !source
      ? { dot: "bg-dim text-dim", label: "Checking live data", detail: "Solana market and on-chain data" }
      : source.error
        ? { dot: "bg-rose text-rose", label: "Live data unavailable", detail: "Data source unreachable · retrying on next load" }
        : source.stale
          ? { dot: "bg-amber text-amber", label: "Live data delayed", detail: delayedText(source.staleReason, source.staleAsOf).detail }
          : source.partial
            ? { dot: "bg-amber text-amber", label: "Live data partial", detail: "Some sources still loading · sectors or liquidity may be incomplete" }
            : { dot: "bg-mint text-mint", label: "Live data", detail: "Solana market and on-chain data" };
  return (
    <div className="mt-2 rounded-lg border border-line bg-panel/60 px-2.5 py-2">
      <div className="flex items-center gap-1.5">
        <span className={cn("size-1.5 animate-[pulse-dot_2s_ease-in-out_infinite] rounded-full", view.dot)} />
        <span className="text-[10px] font-medium text-ink">{view.label}</span>
      </div>
      <p className="mt-0.5 text-[10px] leading-relaxed text-dim">{view.detail}</p>
    </div>
  );
}

export function Sidebar({ source, status }: { source: SourceInfo; status: Promise<SourceStatus> }) {
  const live = source.active === "coingecko";
  const pathname = usePathname();
  const isActive = (href: string) => isNavActive(pathname, href);

  // "More" keeps its open/closed state while navigating (the shell stays mounted), and opens by
  // itself when the current page is one of its items, so the active entry is never hidden.
  const moreActive = MORE_ROUTES.some(isActive);
  const [moreOpen, setMoreOpen] = useState(moreActive);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (moreActive && !moreOpen) setMoreOpen(true);
  }
  const moreId = useId();

  return (
    <aside className="flex h-full w-[218px] shrink-0 flex-col border-r border-line bg-surface/80 backdrop-blur-xl">
      <div className="flex h-14 items-center px-3.5">
        <Logo />
      </div>

      <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-2 scroll-thin">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mb-1">
            <div className="px-2.5 pb-1 pt-3 text-[9px] font-semibold uppercase tracking-[0.18em] text-dim">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink key={item.href} item={item} active={isActive(item.href)} />
              ))}
            </div>
          </div>
        ))}

        <div className="mt-2 border-t border-line/70 pt-2">
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls={moreId}
            onClick={() => setMoreOpen((open) => !open)}
            className={cn(
              "group flex h-8 w-full items-center gap-2.5 rounded-[9px] px-2.5 text-left text-[12px] transition-colors hover:bg-glass/[0.05] hover:text-ink",
              moreActive && !moreOpen ? "text-ink" : "text-muted",
            )}
          >
            <NavIcon name="more" className="text-dim group-hover:text-accent" />
            <span>More</span>
            {moreActive && !moreOpen ? (
              <>
                <span className="size-1.5 rounded-full bg-accent" aria-hidden />
                <span className="sr-only">, includes the current page</span>
              </>
            ) : null}
            <svg
              viewBox="0 0 12 12"
              className={cn("ml-auto size-3 text-dim transition-transform duration-200", moreOpen && "rotate-180")}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden
            >
              <path d="M3 4.5 6 7.5l3-3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>

          <div id={moreId} hidden={!moreOpen} className="ml-3 mt-0.5 space-y-0.5 border-l border-line pl-1.5">
            {NAV_MORE.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item.href)} />
            ))}
            <AccountEntry variant="row" />
            <ThemeToggle className="min-h-8 px-2.5" />
          </div>
        </div>
      </nav>

      <div className="border-t border-line px-2 py-2">
        {NAV_SECONDARY.map((item) => (
          <NavLink key={item.href} item={item} active={isActive(item.href)} />
        ))}
        <WithSourceStatus source={source} status={status}>
          {(resolved) => <SourceStatusBox live={live} source={resolved} liveAvailable={source.liveAvailable} />}
        </WithSourceStatus>
      </div>
    </aside>
  );
}

/**
 * Light/dark switch (moon · switch · sun), saved with the other preferences.
 * Used in the sidebar's More menu (desktop) and in Settings › Account & app (mobile).
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { preferences, update } = usePreferences();
  const light = preferences.theme === "light";
  return (
    <div className={cn("flex items-center justify-between gap-2.5", className)}>
      <span className="flex items-center gap-2.5 text-[12px] text-muted">
        <svg viewBox="0 0 24 24" className="size-[15px] text-dim" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" />
        </svg>
        Theme
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={light}
        aria-label="Light theme"
        title={light ? "Light theme is on" : "Light theme is off"}
        onClick={() => update({ theme: light ? "dark" : "light" })}
        className="group flex items-center gap-1.5 rounded-full px-1 py-0.5 pointer-coarse:min-h-9"
      >
        <svg viewBox="0 0 16 16" className={cn("size-3.5 transition-colors", light ? "text-dim" : "text-accent")} aria-hidden>
          <path d="M13.2 10.1A5.6 5.6 0 0 1 5.9 2.8a5.6 5.6 0 1 0 7.3 7.3Z" fill="currentColor" />
        </svg>
        <span className="relative inline-flex h-[18px] w-[32px] items-center rounded-full bg-glass/[0.12] ring-1 ring-inset ring-line-strong transition-colors group-hover:ring-accent/40">
          <span
            className={cn(
              "absolute size-[13px] rounded-full shadow transition-transform duration-300",
              light ? "translate-x-[16px] bg-[linear-gradient(135deg,var(--color-amber),var(--color-orange))]" : "translate-x-[2px] btn-brand",
            )}
          />
        </span>
        <svg viewBox="0 0 16 16" className={cn("size-3.5 transition-colors", light ? "text-orange" : "text-dim")} aria-hidden>
          <circle cx="8" cy="8" r="3" fill="currentColor" />
          <path
            d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M3.2 12.8l1.1-1.1M11.7 4.3l1.1-1.1"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
