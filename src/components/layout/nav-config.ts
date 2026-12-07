export const NAV_PRIMARY = [
  { href: "/", label: "Overview", icon: "overview", shortcut: "G O" },
  { href: "/explorer", label: "Token Explorer", icon: "explorer", shortcut: "G E" },
  { href: "/scanner", label: "Longtail Scanner", icon: "scanner", shortcut: "G S" },
  { href: "/new", label: "New on Solana", icon: "launches", shortcut: "G N" },
  { href: "/research", label: "AI Research", icon: "research", shortcut: "G R" },
  { href: "/watchlist", label: "Watchlist", icon: "watchlist", shortcut: "G W" },
] as const;

export const NAV_SECONDARY = [{ href: "/settings", label: "Settings", icon: "settings", shortcut: "G ," }] as const;

export const NAV_GROUPS = [
  { label: "Market", items: NAV_PRIMARY.slice(0, 2) },
  { label: "Discovery", items: NAV_PRIMARY.slice(2, 5) },
  { label: "Account", items: NAV_PRIMARY.slice(5) },
] as const;

export type NavIconName =
  | "overview"
  | "explorer"
  | "scanner"
  | "launches"
  | "research"
  | "watchlist"
  | "settings";
