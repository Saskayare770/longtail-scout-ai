/**
 * Phones have no wallet extensions, so a phone browser usually has no Solana
 * wallet at all. Each wallet app can open a page in its own in-app browser,
 * where the wallet is injected and the normal sign-in works. These are the
 * apps' documented "browse" universal links (checked 2026-12-08 against each
 * wallet's deeplink docs and the /ul/* paths in its apple-app-site-association):
 *
 * - Phantom  https://phantom.com/ul/browse/<url>?ref=<ref>   (docs.phantom.com/phantom-deeplinks/other-methods/browse)
 * - Solflare https://solflare.com/ul/v1/browse/<url>?ref=<ref> (docs.solflare.com/solflare/technical/deeplinks/other-methods/browse)
 * - Backpack https://backpack.app/ul/v1/browse/<url>?ref=<ref> (docs.backpack.app/deeplinks/other-methods/browse)
 *
 * `url` and `ref` are both required and URL-encoded. Only the current page's
 * own address is ever passed — never user input.
 */

export interface WalletApp {
  id: "phantom" | "solflare" | "backpack";
  name: string;
  /** Fixed prefix; the encoded page URL is appended. */
  browse: string;
}

export const WALLET_APPS: readonly WalletApp[] = [
  { id: "phantom", name: "Phantom", browse: "https://phantom.com/ul/browse/" },
  { id: "solflare", name: "Solflare", browse: "https://solflare.com/ul/v1/browse/" },
  { id: "backpack", name: "Backpack", browse: "https://backpack.app/ul/v1/browse/" },
];

/** This machine, for local development only. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The page address a wallet app may open: any https page, or http on this
 * machine (local development). Credentials and the #fragment are dropped;
 * anything else (javascript:, data:, plain http on a network address, junk)
 * is refused.
 */
export function openablePageUrl(pageUrl: string): URL | null {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return null;
  }
  const allowed = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  if (!allowed || url.username || url.password) return null;
  url.hash = "";
  return url;
}

/** Universal link that opens `pageUrl` inside the wallet app's browser, or null when the page cannot be opened there. */
export function walletBrowseLink(app: WalletApp, pageUrl: string): string | null {
  const url = openablePageUrl(pageUrl);
  if (!url) return null;
  return `${app.browse}${encodeURIComponent(url.href)}?ref=${encodeURIComponent(url.origin)}`;
}

export interface DeviceHints {
  userAgent: string;
  /** `navigator.userAgentData` (Chromium only). */
  userAgentData?: { mobile?: unknown } | null;
  maxTouchPoints?: number;
  /** `matchMedia("(pointer: coarse)").matches` */
  coarsePointer: boolean;
}

/**
 * True on phones and tablets (where wallet extensions do not exist). Chromium
 * says so directly via `userAgentData.mobile`; elsewhere the user agent must
 * name a mobile OS (iPadOS in desktop mode reports a Mac with touch points)
 * AND the main pointer must be coarse, so touch laptops stay on the desktop
 * path.
 */
export function isMobileDevice(hints: DeviceHints): boolean {
  if (hints.userAgentData?.mobile === true) return true;
  const ua = hints.userAgent;
  const mobileOs = /\b(?:iPhone|iPad|iPod|Android)\b/.test(ua) || (/\bMacintosh\b/.test(ua) && (hints.maxTouchPoints ?? 0) > 1);
  return mobileOs && hints.coarsePointer;
}

/** Hints for this browser, or null on the server. */
export function currentDeviceHints(): DeviceHints | null {
  if (typeof window === "undefined" || typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { userAgentData?: { mobile?: unknown } };
  let coarsePointer = false;
  try {
    coarsePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  } catch {
    coarsePointer = false;
  }
  return {
    userAgent: nav.userAgent ?? "",
    userAgentData: nav.userAgentData ?? null,
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    coarsePointer,
  };
}

export function isMobileBrowser(): boolean {
  const hints = currentDeviceHints();
  return hints ? isMobileDevice(hints) : false;
}
