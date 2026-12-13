/**
 * CoinGecko and DexScreener image hosts. Logos from anywhere else are dropped.
 * Also the CSP img-src list in src/proxy.ts.
 */
export const IMAGE_HOSTS: ReadonlySet<string> = new Set([
  "coin-images.coingecko.com",
  "assets.coingecko.com",
  "assets.geckoterminal.com",
  "cdn.dexscreener.com",
  "dd.dexscreener.com",
]);

// Every list build checks the same ~3,000 logo URLs again: repeats are answered from memory.
const CHECKED_IMAGES_MAX = 20_000;
const checkedImages = new Map<string, string | null>();

/** Logo URL only from the allow-listed image hosts over https; "large" variants are swapped for "small". */
export function safeImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const known = checkedImages.get(value);
  if (known !== undefined) return known;
  const result = checkImageUrl(value.trim());
  if (checkedImages.size >= CHECKED_IMAGES_MAX) checkedImages.clear();
  checkedImages.set(value, result);
  return result;
}

function checkImageUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !IMAGE_HOSTS.has(url.hostname)) return null;
    if (url.hostname === "coin-images.coingecko.com") url.pathname = url.pathname.replace("/large/", "/small/");
    return url.toString();
  } catch {
    return null;
  }
}

