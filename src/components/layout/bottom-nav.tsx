"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MORE_ROUTES, NAV_MOBILE, NAV_ROUTES, isNavActive } from "@/components/layout/nav-config";
import { NavIcon } from "@/components/layout/nav-icon";
import { cn } from "@/lib/utils";

/**
 * Fixed bottom navigation below the `lg` breakpoint. It sits above the
 * device's home indicator (safe-area inset); the shell pads the page by
 * BOTTOM_NAV_SPACE so nothing is hidden behind it.
 *
 * Scanner, Alerts, Profile and Login have no tab of their own on phones: they
 * are reached from Settings, so the Settings tab stays highlighted on them
 * (marked `aria-current="true"`, "current section", rather than "page").
 */
export function BottomNav() {
  const pathname = usePathname();
  const inSettingsSection = MORE_ROUTES.some((href) => isNavActive(pathname, href));
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
    >
      <ul className="mx-auto grid h-14 max-w-xl grid-cols-5 gap-1 px-1.5 py-1">
        {NAV_MOBILE.map((item) => {
          const onPage = isNavActive(pathname, item.href);
          const parentOfPage = !onPage && item.href === NAV_ROUTES.settings.href && inSettingsSection;
          const active = onPage || parentOfPage;
          const visible = item.shortLabel ?? item.label;
          return (
            <li key={item.href} className="min-w-0">
              <Link
                href={item.href}
                aria-current={onPage ? "page" : parentOfPage ? "true" : undefined}
                // The full name contains the visible label ("Token Explorer" / "Explorer"), so voice control still matches it.
                aria-label={visible === item.label ? undefined : item.label}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-0.5 rounded-[10px] px-0.5 transition-colors",
                  active
                    ? "btn-brand focus-visible:outline-on-brand focus-visible:outline-offset-[-3px]"
                    : "text-muted hover:bg-glass/[0.05] hover:text-ink",
                )}
              >
                <NavIcon name={item.icon} className={cn("size-[17px]", active ? "text-on-brand" : "text-dim")} />
                <span className={cn("max-w-full truncate text-[10px] leading-tight", active && "font-semibold")}>{visible}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Bottom padding that keeps page content and the footer clear of the bottom bar (none from `lg`). */
export const BOTTOM_NAV_SPACE = "pb-[calc(3.5rem_+_env(safe-area-inset-bottom))] lg:pb-0";
