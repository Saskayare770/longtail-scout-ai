"use client";

import type { SourceInfo } from "@/lib/data/source";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_GROUPS, NAV_SECONDARY } from "@/components/layout/nav-config";
import { NavIcon } from "@/components/layout/nav-icon";
import { usePreferences } from "@/components/providers/preferences-provider";
import { cn } from "@/lib/utils";

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className="group flex items-center gap-2.5" aria-label="Longtail Scout AI home">
      <span className="relative grid size-7 place-items-center rounded-[8px] bg-[linear-gradient(145deg,#a78bfa,#7c3aed_50%,#4c1d95)] shadow-[0_0_20px_-4px_rgba(124,58,237,0.75)] transition-transform group-hover:scale-105">
        <svg viewBox="0 0 16 16" className="size-3.5 text-white" aria-hidden>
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
            LONGTAIL <span className="text-accent">SCOUT</span>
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
        "group relative flex h-8 items-center gap-2.5 rounded-[9px] px-2.5 text-[12px] transition-all duration-200 focus-visible:z-10",
        active
          ? "btn-brand font-medium focus-visible:outline-white focus-visible:outline-offset-[-3px]"
          : "text-muted hover:translate-x-0.5 hover:bg-glass/[0.05] hover:text-ink",
      )}
    >
      <NavIcon name={icon} className={active ? "text-white" : "text-dim group-hover:text-accent"} />
      <span className="truncate">{label}</span>
      <span className="ml-auto flex items-center gap-1.5">
        {typeof badge === "number" && badge > 0 ? (
          <span
            className={cn(
              "num rounded px-1 py-px text-[9.5px]",
              active ? "bg-white/20 text-white" : "bg-glass/[0.07] text-muted",
            )}
          >
            {badge}
          </span>
        ) : null}
        {shortcut ? (
          <kbd
            className={cn(
              "hidden font-mono text-[8.5px] tracking-wider lg:block",
              active ? "text-white/70" : "text-dim/70 group-hover:text-dim",
            )}
          >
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
            <div className="px-2.5 pb-1 pt-3 text-[9px] font-semibold uppercase tracking-[0.18em] text-dim">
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
                live
                  ? source.error
                    ? "bg-rose text-rose"
                    : source.stale || source.partial
                      ? "bg-amber text-amber"
                      : "bg-mint text-mint"
                  : "bg-amber text-amber",
              )}
            />
            <span className="text-[10px] font-medium text-ink">
              {live
                ? source.error
                  ? "Live data unavailable"
                  : source.stale
                    ? "Live data delayed"
                    : source.partial
                      ? "Live data partial"
                      : "Live data"
                : "Simulation mode"}
            </span>
          </div>
          <p className="mt-0.5 text-[9.5px] leading-relaxed text-dim">
            {live
              ? source.error
                ? "CoinGecko could not be reached · retrying on next load"
                : source.stale
                  ? "Last refresh failed · showing data up to 15 min old"
                  : source.partial
                    ? "Some sources still loading · sectors or liquidity may be incomplete"
                    : "CoinGecko Pro API · Solana on-chain"
              : source.liveAvailable
                ? "Mock dataset · switch to live in Settings"
                : "Mock dataset · no API key configured"}
          </p>
        </div>
        <ThemeToggle />
      </div>
    </aside>
  );
}

/** Moon · switch · sun, as in the reference design. Saved with the other preferences. */
export function ThemeToggle() {
  const { preferences, update } = usePreferences();
  const light = preferences.theme === "light";
  return (
    <div className="mt-2 flex items-center justify-between px-1.5">
      <span className="text-[9.5px] font-medium uppercase tracking-[0.16em] text-dim">Theme</span>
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
              light ? "translate-x-[16px] bg-[linear-gradient(135deg,#ffb545,#ff8a3d)]" : "translate-x-[2px] btn-brand",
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
