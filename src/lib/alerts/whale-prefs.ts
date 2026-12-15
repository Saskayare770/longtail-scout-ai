import type { WhaleAlertPreferences } from "@/lib/types";

/**
 * Whale alert preferences (Preferences.alerts.whales), validated the same way
 * in the browser (mergePreferences) and on the server (the whale alert run),
 * because another device or a hand-edited request can send anything. Pure:
 * imported by client components too.
 */

/** Trade sizes a whale alert can start at (single trades of at least this many US dollars). */
export const WHALE_ALERT_MINS = [10_000, 50_000, 100_000, 500_000] as const;
export type WhaleAlertMin = (typeof WHALE_ALERT_MINS)[number];

/** Most wallets one account can follow, and most tokens it can ask whale alerts for. */
export const MAX_FOLLOWED_WALLETS = 50;
export const MAX_WHALE_ALERT_TOKENS = 50;

export const DEFAULT_WHALE_ALERTS: WhaleAlertPreferences = {
  enabled: false,
  minUsd: 50_000,
  watchlist: true,
  accumulation: false,
  wallets: [],
  tokens: [],
};

/** Base58, 32–44 characters: the shape of a Solana address (wallet or mint). */
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isWhaleAddress(value: unknown): value is string {
  return typeof value === "string" && ADDRESS.test(value);
}

function addresses(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= max) break;
    if (isWhaleAddress(item) && !out.includes(item)) out.push(item);
  }
  return out;
}

/** Field by field: anything missing or invalid falls back to its default; lists keep their first valid, distinct addresses. */
export function whaleAlertPrefsFrom(value: unknown): WhaleAlertPreferences {
  const saved = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const d = DEFAULT_WHALE_ALERTS;
  return {
    enabled: typeof saved.enabled === "boolean" ? saved.enabled : d.enabled,
    minUsd: (WHALE_ALERT_MINS as readonly unknown[]).includes(saved.minUsd) ? (saved.minUsd as WhaleAlertMin) : d.minUsd,
    watchlist: typeof saved.watchlist === "boolean" ? saved.watchlist : d.watchlist,
    accumulation: typeof saved.accumulation === "boolean" ? saved.accumulation : d.accumulation,
    wallets: addresses(saved.wallets, MAX_FOLLOWED_WALLETS),
    tokens: addresses(saved.tokens, MAX_WHALE_ALERT_TOKENS),
  };
}

/** "$10K", "$1.5M": the short form alert settings and notifications use. */
export function usdShort(value: number): string {
  const abs = Math.abs(value);
  const [divisor, suffix] = abs >= 1e9 ? [1e9, "B"] : abs >= 1e6 ? [1e6, "M"] : abs >= 1e3 ? [1e3, "K"] : [1, ""];
  const scaled = value / divisor;
  const digits = divisor === 1 || Math.abs(scaled) >= 100 ? 0 : 1;
  return `$${scaled.toFixed(digits).replace(/\.0$/, "")}${suffix}`;
}
