import { cn } from "@/lib/utils";
import type { NavIconName } from "@/components/layout/nav-config";

const PATHS: Record<NavIconName, React.ReactNode> = {
  overview: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.6" />
      <rect x="14" y="3" width="7" height="7" rx="1.6" />
      <rect x="3" y="14" width="7" height="7" rx="1.6" />
      <rect x="14" y="14" width="7" height="7" rx="1.6" />
    </>
  ),
  explorer: (
    <>
      <path d="M4 6h16M4 12h16M4 18h10" />
      <circle cx="18" cy="18" r="3" />
    </>
  ),
  bubbles: (
    <>
      <circle cx="9" cy="10" r="5.5" />
      <circle cx="17.2" cy="7" r="3" />
      <circle cx="16.5" cy="16.8" r="3.8" />
    </>
  ),
  whales: (
    <>
      <path d="M2.8 12.3h10.6c2.6 0 4.6-1.4 5.6-3.6l.5-1.1" />
      <path d="M2.8 12.3c0 4 3.3 6.7 8.3 6.7 4.9 0 8.1-3.2 8.4-8" />
      <path d="M19.5 7.6l2.1-2.2M19.5 7.6l-.3-3" />
      <path d="M6.5 9.6V6.9M5 7.7l1.5-.8 1.5.8" />
      <circle cx="6.8" cy="14.8" r=".8" />
    </>
  ),
  scanner: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M16.5 16.5 21 21M8 11h6M11 8v6" />
    </>
  ),
  launches: (
    <>
      <path d="M12 2.8c3 2 4.6 5.2 4.6 8.9v3.6H7.4v-3.6c0-3.7 1.6-6.9 4.6-8.9z" />
      <path d="M7.4 13.2 4.8 15.6v3.1l2.6-1.3M16.6 13.2l2.6 2.4v3.1l-2.6-1.3M10 18.6c.4 1.4 1.1 2.3 2 2.6.9-.3 1.6-1.2 2-2.6" />
      <circle cx="12" cy="9.4" r="1.6" />
    </>
  ),
  research: (
    <>
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
      <circle cx="12" cy="12" r="3.4" />
    </>
  ),
  watchlist: <path d="M12 3.6l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 17.1l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9z" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.6V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.6 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  alerts: (
    <>
      <path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2H4.5z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.4" />
      <circle cx="12" cy="12" r="1.4" />
      <circle cx="18.5" cy="12" r="1.4" />
    </>
  ),
};

const FILLED: ReadonlySet<NavIconName> = new Set(["watchlist"]);

export function NavIcon({ name, className }: { name: NavIconName; className?: string }) {
  const filled = FILLED.has(name);
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn("size-[15px]", className)}
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {PATHS[name]}
    </svg>
  );
}
