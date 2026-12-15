import { alertTargetsFrom, type AlertDirection } from "@/lib/alerts/rules";
import { cleanPlainText } from "@/lib/alerts/text";
import { usdShort, whaleAlertPrefsFrom } from "@/lib/alerts/whale-prefs";
import { shortAddress } from "@/lib/format";
import { DEFAULT_PREFERENCES } from "@/lib/mock/defaults";

/**
 * Whale alert rules (pure). Each run looks only at the whale trades saved
 * since the last run (the whale refresh's new rows), so a trade alerts at
 * most once; trades older than WHALE_ALERT_MAX_AGE_MS when they are found
 * (a newly followed token's first read reaches back 24 hours) never alert.
 *
 * - whale_wallet: any whale trade ($10K+) by a wallet the account follows.
 * - whale_token: a trade of at least the account's minimum in a token it
 *   asked for (token page) or, with `watchlist` on, a token on its watchlist.
 * - whale_accumulation (`accumulation` on, any followed token): at least
 *   ACCUMULATION_MIN_WALLETS different wallets each bought the minimum or
 *   more within ACCUMULATION_WINDOW_MS, and whale buys were at least
 *   ACCUMULATION_BUY_RATIO times whale sells in that hour; once per token
 *   per ACCUMULATION_EVERY_MS for each account.
 *
 * A trade that matches both a followed wallet and a token alerts once (as
 * the wallet). The wording never calls a trade a signal.
 */

export const WHALE_ALERT_KINDS = ["whale_token", "whale_wallet", "whale_accumulation"] as const;
export type WhaleAlertKind = (typeof WHALE_ALERT_KINDS)[number];

export const WHALE_ALERT_MAX_AGE_MS = 90 * 60_000;
export const ACCUMULATION_WINDOW_MS = 60 * 60_000;
export const ACCUMULATION_MIN_WALLETS = 3;
export const ACCUMULATION_BUY_RATIO = 2;
export const ACCUMULATION_EVERY_MS = 6 * 3_600_000;
/** Most whale alert events one account gets from one run (the rest are dropped, the largest kept). */
export const MAX_WHALE_EVENTS_PER_RUN = 20;
/** Trade times this far ahead of the server's clock still count (clock skew). */
const FUTURE_SLACK_MS = 5 * 60_000;

export interface WhaleAlertSettings {
  minUsd: number;
  watchlist: boolean;
  accumulation: boolean;
  wallets: ReadonlySet<string>;
  tokens: ReadonlySet<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * An account's whale alert settings from its synced preferences, validated
 * like the browser does; null when it gets none (alerts or whale alerts off,
 * or nothing chosen to alert on).
 */
export function whaleAlertSettingsFrom(preferences: unknown): WhaleAlertSettings | null {
  const alerts = isRecord(preferences) && isRecord(preferences.alerts) ? preferences.alerts : {};
  const enabled = typeof alerts.enabled === "boolean" ? alerts.enabled : DEFAULT_PREFERENCES.alerts.enabled;
  const whales = whaleAlertPrefsFrom(alerts.whales);
  if (!enabled || !whales.enabled) return null;
  if (!whales.watchlist && !whales.accumulation && whales.wallets.length === 0 && whales.tokens.length === 0) return null;
  return {
    minUsd: whales.minUsd,
    watchlist: whales.watchlist,
    accumulation: whales.accumulation,
    wallets: new Set(whales.wallets),
    tokens: new Set(whales.tokens),
  };
}

/** The token ids on a synced watchlist (validated as for price alerts). */
export function watchIdsFrom(watchlist: unknown): Set<string> {
  return new Set(alertTargetsFrom(watchlist).map((target) => target.tokenId));
}

/** One stored whale trade, as the alert run reads it. */
export interface AlertTrade {
  id: string;
  mint: string;
  wallet: string | null;
  side: "buy" | "sell";
  volumeUsd: number;
  priceUsd: number | null;
  /** Trade time, epoch ms. */
  at: number;
}

/** The followed token a trade belongs to: page slug and symbol. */
export interface AlertTokenInfo {
  slug: string;
  symbol: string;
}

export type WhaleMatch =
  | { kind: "whale_wallet" | "whale_token"; mint: string; trade: AlertTrade; minUsd: number }
  | { kind: "whale_accumulation"; mint: string; at: number; buyers: number; boughtUsd: number; soldUsd: number; minUsd: number };

export interface MatchInput {
  /** Trades saved since the last run. */
  fresh: readonly AlertTrade[];
  /** Every stored trade of the accumulation window for the tokens with a fresh buy (fresh ones included). */
  recent: readonly AlertTrade[];
  settings: WhaleAlertSettings;
  watchIds: ReadonlySet<string>;
  tokens: ReadonlyMap<string, AlertTokenInfo>;
  /** When an accumulation alert last fired for this account, by mint. */
  lastAccumulation: ReadonlyMap<string, number>;
  now: number;
}

const KIND_ORDER: Record<WhaleAlertKind, number> = { whale_accumulation: 0, whale_wallet: 1, whale_token: 2 };

function sizeOf(match: WhaleMatch): number {
  return match.kind === "whale_accumulation" ? match.boughtUsd : match.trade.volumeUsd;
}

/** One account's whale alerts from a run's trades, most important first, at most MAX_WHALE_EVENTS_PER_RUN. */
export function matchWhaleAlerts({ fresh, recent, settings, watchIds, tokens, lastAccumulation, now }: MatchInput): WhaleMatch[] {
  const inTime = (trade: AlertTrade) => now - trade.at <= WHALE_ALERT_MAX_AGE_MS && trade.at <= now + FUTURE_SLACK_MS;
  const watched = (mint: string) => {
    if (settings.tokens.has(mint)) return true;
    if (!settings.watchlist) return false;
    const slug = tokens.get(mint)?.slug;
    return watchIds.has(mint) || (slug !== undefined && watchIds.has(slug));
  };

  const out: WhaleMatch[] = [];
  const seen = new Set<string>();
  for (const trade of fresh) {
    if (seen.has(trade.id) || !inTime(trade)) continue;
    seen.add(trade.id);
    if (trade.wallet !== null && settings.wallets.has(trade.wallet)) out.push({ kind: "whale_wallet", mint: trade.mint, trade, minUsd: settings.minUsd });
    else if (trade.volumeUsd >= settings.minUsd && watched(trade.mint)) out.push({ kind: "whale_token", mint: trade.mint, trade, minUsd: settings.minUsd });
  }

  if (settings.accumulation) {
    // The newest fresh qualifying buy per token: the hour that ends with it is checked.
    const newestBuy = new Map<string, number>();
    for (const trade of fresh) {
      if (trade.side !== "buy" || trade.volumeUsd < settings.minUsd || !inTime(trade)) continue;
      newestBuy.set(trade.mint, Math.max(newestBuy.get(trade.mint) ?? -Infinity, trade.at));
    }
    for (const [mint, at] of newestBuy) {
      const last = lastAccumulation.get(mint);
      if (last !== undefined && now - last < ACCUMULATION_EVERY_MS) continue;
      const buyers = new Set<string>();
      let boughtUsd = 0;
      let soldUsd = 0;
      const counted = new Set<string>();
      for (const trade of recent) {
        if (trade.mint !== mint || trade.at > at || trade.at <= at - ACCUMULATION_WINDOW_MS || counted.has(trade.id)) continue;
        counted.add(trade.id);
        if (trade.side === "buy") {
          boughtUsd += trade.volumeUsd;
          if (trade.wallet !== null && trade.volumeUsd >= settings.minUsd) buyers.add(trade.wallet);
        } else {
          soldUsd += trade.volumeUsd;
        }
      }
      if (buyers.size >= ACCUMULATION_MIN_WALLETS && boughtUsd >= ACCUMULATION_BUY_RATIO * soldUsd) {
        out.push({ kind: "whale_accumulation", mint, at, buyers: buyers.size, boughtUsd, soldUsd, minUsd: settings.minUsd });
      }
    }
  }

  return out
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || sizeOf(b) - sizeOf(a) || a.mint.localeCompare(b.mint))
    .slice(0, MAX_WHALE_EVENTS_PER_RUN);
}

/** A whale alert ready to store and send. */
export interface WhaleEvent {
  kind: WhaleAlertKind;
  mint: string;
  /** The token page slug (stored as the event's token id). */
  tokenId: string;
  title: string;
  body: string;
  /** Same-origin path. */
  url: string;
  price: number | null;
  threshold: number | null;
  direction: AlertDirection;
  /** Notification tag: a newer alert for the same token (or wallet) replaces the older one. */
  tag: string;
}

/** "14:05 UTC". */
function clock(at: number): string {
  return `${new Date(at).toISOString().slice(11, 16)} UTC`;
}

/** Notification text for a match. `label` is the wallet's most telling label ("Smart money"), if any. */
export function whaleAlertEvent(match: WhaleMatch, token: AlertTokenInfo | undefined, label: string | null): WhaleEvent {
  const slug = token?.slug && token.slug.length <= 200 ? token.slug : match.mint;
  const symbol = cleanPlainText(token?.symbol ?? "", 12) || shortAddress(match.mint);
  const tokenUrl = `/token/${encodeURIComponent(slug)}`;
  if (match.kind === "whale_accumulation") {
    return {
      kind: match.kind,
      mint: match.mint,
      tokenId: slug,
      title: `${symbol}: ${match.buyers} wallets bought ${usdShort(match.minUsd)}+ within an hour`,
      body: `${match.buyers} different wallets each bought ${usdShort(match.minUsd)} or more of ${symbol} in the hour to ${clock(match.at)} (${usdShort(match.boughtUsd)} bought, ${usdShort(match.soldUsd)} sold in whale trades). Not a signal.`,
      url: tokenUrl,
      price: null,
      threshold: match.minUsd,
      direction: "up",
      tag: `whale-acc:${match.mint}`,
    };
  }
  const { trade } = match;
  const wallet = trade.wallet === null ? "A wallet" : `Wallet ${shortAddress(trade.wallet)}`;
  const named = label ? ` (${cleanPlainText(label, 24)})` : "";
  const verb = trade.side === "buy" ? "bought" : "sold";
  const size = usdShort(trade.volumeUsd);
  const body = `${wallet}${named} ${verb} ${size} of ${symbol} at ${clock(trade.at)}. A large trade is not a signal.`;
  const shared = { mint: match.mint, tokenId: slug, body, price: trade.priceUsd, direction: (trade.side === "buy" ? "up" : "down") as AlertDirection };
  if (match.kind === "whale_wallet" && trade.wallet !== null) {
    return {
      ...shared,
      kind: "whale_wallet",
      title: `Followed wallet ${verb} ${symbol} · ${size}`,
      url: `/whales/wallet/${trade.wallet}`,
      threshold: null,
      tag: `whale-wallet:${trade.wallet}`,
    };
  }
  return {
    ...shared,
    kind: "whale_token",
    title: `Whale ${trade.side} · ${size} of ${symbol}`,
    url: tokenUrl,
    threshold: match.minUsd,
    tag: `whale:${match.mint}`,
  };
}
