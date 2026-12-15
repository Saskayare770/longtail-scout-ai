export type NavIconName =
  | "overview"
  | "explorer"
  | "bubbles"
  | "whales"
  | "scanner"
  | "launches"
  | "research"
  | "watchlist"
  | "settings"
  | "alerts"
  | "more";

export interface NavItem {
  href: string;
  /** Full name: sidebar label, command palette entry and accessible name. */
  label: string;
  /** Visible label under the icon in the mobile bottom bar, when shorter than `label`. */
  shortLabel?: string;
  icon: NavIconName;
  /** "G X" keyboard shortcut hint. */
  shortcut: string;
}

/** Every screen with a "G" shortcut. Placement (sidebar, More, top bar, bottom bar) is decided below. */
export const NAV_ROUTES = {
  overview: { href: "/", label: "Overview", icon: "overview", shortcut: "G O" },
  explorer: { href: "/explorer", label: "Token Explorer", shortLabel: "Explorer", icon: "explorer", shortcut: "G E" },
  bubbles: { href: "/bubbles", label: "Bubbles", icon: "bubbles", shortcut: "G B" },
  whales: { href: "/whales", label: "Whales", icon: "whales", shortcut: "G H" },
  research: { href: "/research", label: "AI Research", icon: "research", shortcut: "G R" },
  new: { href: "/new", label: "New", icon: "launches", shortcut: "G N" },
  scanner: { href: "/scanner", label: "Scanner", icon: "scanner", shortcut: "G S" },
  watchlist: { href: "/watchlist", label: "Watchlist", icon: "watchlist", shortcut: "G W" },
  alerts: { href: "/alerts", label: "Alerts", icon: "alerts", shortcut: "G A" },
  settings: { href: "/settings", label: "Settings", icon: "settings", shortcut: "G ," },
} as const satisfies Record<string, NavItem>;

/** Desktop sidebar: main items, under their group headings. */
export const NAV_GROUPS: ReadonlyArray<{ label: string; items: readonly NavItem[] }> = [
  { label: "Market", items: [NAV_ROUTES.overview, NAV_ROUTES.explorer, NAV_ROUTES.bubbles, NAV_ROUTES.whales] },
  { label: "Discovery", items: [NAV_ROUTES.research, NAV_ROUTES.new] },
];

/** Desktop sidebar: main items, in order (Overview, Token Explorer, Bubbles, Whales, AI Research, New). */
export const NAV_PRIMARY: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

/** Desktop sidebar: links revealed by "More" (the account entry and theme switch sit there too). */
export const NAV_MORE: readonly NavItem[] = [NAV_ROUTES.scanner, NAV_ROUTES.alerts];

/** Routes whose page lives under "More", so it opens itself when one of them is active. */
export const MORE_ROUTES: readonly string[] = [...NAV_MORE.map((item) => item.href), "/login", "/profile"];

/** Desktop sidebar: pinned to the bottom. */
export const NAV_SECONDARY: readonly NavItem[] = [NAV_ROUTES.settings];

/**
 * Mobile bottom bar, in order. Bubbles, Scanner, Alerts, profile and theme live in Settings on mobile; Whales is reached from the
 * Overview (its card and the hero link); Watchlist is in the top bar.
 */
export const NAV_MOBILE: readonly NavItem[] = [
  NAV_ROUTES.overview,
  NAV_ROUTES.explorer,
  NAV_ROUTES.research,
  NAV_ROUTES.new,
  NAV_ROUTES.settings,
];

/** Every route reachable by "G" shortcut and the command palette, including ones that are not sidebar items. */
export const NAV_ALL: readonly NavItem[] = Object.values(NAV_ROUTES);

/** True when `href` is the current page or a parent of it ("/" only matches itself). */
export function isNavActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Where the top bar's back arrow goes when there is no earlier page of this site to return to (the page was
 * opened from a link, a bookmark or the installed app): one level up — a token page to the Explorer,
 * anything else to the Overview. Null on the Overview, which has no back arrow.
 */
export function backFallback(pathname: string): string | null {
  if (pathname === "/") return null;
  if (pathname.startsWith("/token/")) return "/explorer";
  if (pathname.startsWith("/whales/wallet/")) return "/whales";
  return "/";
}
