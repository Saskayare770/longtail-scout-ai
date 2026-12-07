/** CoinGecko and DexScreener image hosts. Logos from anywhere else are dropped. */
const IMAGE_HOSTS = new Set([
  "coin-images.coingecko.com",
  "assets.coingecko.com",
  "assets.geckoterminal.com",
  "cdn.dexscreener.com",
  "dd.dexscreener.com",
]);

/** Logo URL only from the allow-listed image hosts over https; "large" variants are swapped for "small". */
export function safeImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !IMAGE_HOSTS.has(url.hostname)) return null;
    if (url.hostname === "coin-images.coingecko.com") url.pathname = url.pathname.replace("/large/", "/small/");
    return url.toString();
  } catch {
    return null;
  }
}

