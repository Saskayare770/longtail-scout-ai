"use client";

import type { SourceInfo } from "@/lib/data/source";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_GROUPS, NAV_SECONDARY } from "@/components/layout/nav-config";
import { NavIcon } from "@/components/layout/nav-icon";
import { cn } from "@/lib/utils";

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className="group flex items-center gap-2.5" aria-label="Longtail Scout AI home">
      <span className="relative grid size-7 place-items-center rounded-[7px] bg-[linear-gradient(145deg,#d4ff7a,#8fe03a_45%,#34d399)] shadow-[0_0_18px_-4px_rgba(182,242,74,0.65)]">
        <svg viewBox="0 0 16 16" className="size-3.5 text-[#08120a]" aria-hidden>
          <path
            d="M2.5 11.5 L6 7.2 L8.6 9.4 L13.5 3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="13.5" cy="3.5" r="1.4" fill="currentColor" />
        </svg>
      </span>
      {!compact ? (
        <span className="flex flex-col leading-none">
          <span className="text-[12.5px] font-semibold tracking-[0.02em] text-ink">
            LONGTAIL <span className="text-lime">SCOUT</span>
          </span>
          <span className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.28em] text-dim">AI terminal</span>
        </span>
      ) : null}
    </Link>
  );
}

function NavLink({
  href,
  label,
  icon,
  active,
  badge,
  shortcut,
}: {
  href: string;
  label: string;
  icon: Parameters<typeof NavIcon>[0]["name"];
  active: boolean;
  badge?: number;
  shortcut?: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex h-8 items-center gap-2.5 rounded-[7px] px-2.5 text-[12px] transition-colors",
        active
          ? "bg-[linear-gradient(90deg,rgba(182,242,74,0.13),rgba(182,242,74,0.02))] font-medium text-ink ring-1 ring-inset ring-lime/20"
          : "text-muted hover:bg-white/[0.04] hover:text-ink",
      )}
    >
      {active ? (
        <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-lime" />
      ) : null}
      <NavIcon name={icon} className={active ? "text-lime" : "text-dim group-hover:text-muted"} />
      <span className="truncate">{label}</span>
      <span className="ml-auto flex items-center gap-1.5">
        {typeof badge === "number" && badge > 0 ? (
          <span className="num rounded bg-white/[0.07] px-1 py-px text-[9.5px] text-muted">{badge}</span>
        ) : null}
        {shortcut ? (
          <kbd className="hidden font-mono text-[8.5px] tracking-wider text-dim/70 group-hover:text-dim lg:block">
            {shortcut}
          </kbd>
        ) : null}
      </span>
    </Link>
  );
}

export function Sidebar({
  mobile,
  onNavigate,
  source,
  watchCount,
}: {
  mobile?: boolean;
  onNavigate?: () => void;
  source: SourceInfo;
  /** Saved tokens the active source knows about. */
  watchCount: number;
}) {
  const live = source.active === "coingecko";
  const pathname = usePathname();

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside
      className={cn(
        "flex h-full w-[218px] shrink-0 flex-col border-r border-line bg-surface/80 backdrop-blur-xl",
        mobile && "w-full border-r-0",
      )}
    >
      <div className="flex h-14 items-center px-3.5">
        <Logo />
      </div>

      <nav className="flex-1 overflow-y-auto px-2 pb-2 scroll-thin" onClick={onNavigate}>
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mb-1">
            <div className="px-2.5 pb-1 pt-3 text-[9px] font-semibold uppercase tracking-[0.18em] text-dim/80">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink
                  key={item.href}
                  href={item.href}
                  label={item.label}
                  icon={item.icon}
                  active={isActive(item.href)}
                  shortcut={item.shortcut}
                  badge={item.href === "/watchlist" ? watchCount : undefined}
                />
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-line px-2 py-2">
        {NAV_SECONDARY.map((item) => (
          <NavLink
            key={item.href}
            href={item.href}
            label={item.label}
            icon={item.icon}
            active={isActive(item.href)}
            shortcut={item.shortcut}
          />
        ))}
        <div className="mt-2 rounded-lg border border-line bg-panel/60 px-2.5 py-2">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "size-1.5 animate-[pulse-dot_2s_ease-in-out_infinite] rounded-full",
                live ? (source.error ? "bg-rose" : "bg-lime") : "bg-amber",
              )}
            />
            <span className="text-[10px] font-medium text-ink">
              {live ? (source.error ? "Live data unavailable" : "Live data") : "Simulation mode"}
            </span>
          </div>
          <p className="mt-0.5 text-[9.5px] leading-relaxed text-dim">
            {live
              ? source.error
                ? "CoinGecko could not be reached · retrying on next load"
                : "CoinGecko Pro API · Solana on-chain"
              : source.liveAvailable
                ? "Mock dataset · switch to live in Settings"
                : "Mock dataset · no API key configured"}
          </p>
        </div>
      </div>
    </aside>
  );
}
