/**
 * User-agent reduction. Pure. The full user agent is never stored: only a
 * browser family and mobile/desktop, which cannot single anyone out.
 */

export type BrowserFamily = "Chrome" | "Safari" | "Firefox" | "Edge" | "Other";
export type DeviceClass = "mobile" | "desktop";

const BOT_PATTERN = /bot|crawl|spider|slurp|headless|lighthouse/i;

export function isBotAgent(userAgent: unknown): boolean {
  return typeof userAgent === "string" && BOT_PATTERN.test(userAgent);
}

export function browserFamily(userAgent: unknown): BrowserFamily {
  if (typeof userAgent !== "string" || userAgent.length === 0) return "Other";
  const ua = userAgent.slice(0, 512);
  if (/\bEdg(?:e|A|iOS)?\//.test(ua)) return "Edge";
  // Chromium-based browsers that name themselves are not counted as Chrome.
  if (/\bOPR\/|\bOpera\b|SamsungBrowser\/|YaBrowser\/|UCBrowser\//.test(ua)) return "Other";
  if (/\bFirefox\/|\bFxiOS\//.test(ua)) return "Firefox";
  if (/\bChrome\/|\bCriOS\/|\bChromium\//.test(ua)) return "Chrome";
  if (/\bSafari\//.test(ua)) return "Safari";
  return "Other";
}

export function deviceClass(userAgent: unknown): DeviceClass {
  return typeof userAgent === "string" && /Mobi|Android|iPhone|iPad|iPod/i.test(userAgent.slice(0, 512)) ? "mobile" : "desktop";
}

/** "Chrome · mobile". */
export function agentLabel(userAgent: unknown): string {
  return `${browserFamily(userAgent)} · ${deviceClass(userAgent)}`;
}

/** First value of a header that Node may give as a string or a list. */
export function headerValue(value: string | string[] | undefined | null): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}
