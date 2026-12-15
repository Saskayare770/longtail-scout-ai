import { base58Decode } from "@/lib/auth/crypto";
import { isCoinId } from "@/lib/data/coingecko/coins";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { formatPct } from "@/lib/format";
import { DEFAULT_PREFERENCES } from "@/lib/mock/defaults";
import { cleanPlainText } from "@/lib/alerts/text";

/**
 * Pure alert rules. Given a user's watch items, their alert preferences, the
 * latest live quotes and the saved arming state, decides which alerts fire
 * and how the state changes. No I/O, no clock: `now` is passed in.
 *
 * - price_above fires once when price ≥ alertAbove, then re-arms only after
 *   the price falls below alertAbove × 0.98 (hysteresis, so a price hovering
 *   at the line does not fire on every check).
 * - price_below mirrors it (re-arms above alertBelow × 1.02).
 * - move_24h fires when |24h change| ≥ priceMovePct (only when > 0), at most
 *   once per 12 h per token, and re-arms when |change| < 0.8 × priceMovePct.
 * - Nothing fires while alerts are disabled, and an unknown price (or 24h
 *   change, for move_24h) is never treated as 0: the rule is simply skipped.
 *   The worker deletes all saved state of an account whose alerts are off
 *   or that has nothing to check, so switching back on starts armed.
 *
 * All text is built here from numbers and a cleaned symbol; nothing from
 * upstream descriptions or links ever reaches a notification.
 */

export const ALERT_KINDS = ["price_above", "price_below", "move_24h"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
/** Which way the price went: price_above and upward moves are "up", price_below and downward moves "down". */
export type AlertDirection = "up" | "down";

export const REARM_ABOVE_FACTOR = 0.98;
export const REARM_BELOW_FACTOR = 1.02;
export const MOVE_REARM_FACTOR = 0.8;
export const MOVE_COOLDOWN_MS = 12 * 3_600_000;
/** Same cap as the watchlist provider (WATCHLIST_MAX). */
export const MAX_WATCH_ITEMS = 300;
export const SYMBOL_MAX = 12;

export interface AlertTarget {
  tokenId: string;
  /** USD; null or ≤ 0 means "no alert". */
  alertAbove: number | null;
  alertBelow: number | null;
  symbol?: string | null;
}

export interface AlertSettings {
  enabled: boolean;
  /** Percent; 0 switches move alerts off. */
  priceMovePct: number;
}

export interface Quote {
  /** USD, or null when unknown. */
  price: number | null;
  /** Percent over 24h, or null when unknown. */
  change24h: number | null;
}

export interface AlertState {
  armed: boolean;
  lastFiredAt: number | null;
  /** The threshold this state belongs to; a different threshold starts fresh. */
  threshold: number | null;
}

export interface FiredAlert {
  tokenId: string;
  kind: AlertKind;
  title: string;
  body: string;
  /** Same-origin path, e.g. /token/bonk. */
  url: string;
  price: number;
  threshold: number;
  direction: AlertDirection;
  /** Notification tag: one visible notification per token and kind. */
  tag: string;
}

/** Most notifications one account gets from one run; more become one summary. */
export const MAX_PUSHES_PER_USER = 3;

/**
 * Notifications for one account's new alerts: each on its own up to
 * MAX_PUSHES_PER_USER, otherwise one summary ("5 price alerts") naming the
 * first three, opening the Alerts list.
 */
export function alertPayloads(
  fired: ReadonlyArray<{ title: string; body: string; url: string; tag: string }>,
  noun: string,
  summaryTag: string,
): Array<{ title: string; body: string; url: string; tag: string }> {
  if (fired.length <= MAX_PUSHES_PER_USER) return fired.map(({ title, body, url, tag }) => ({ title, body, url, tag }));
  const titles = fired.map((alert) => alert.title);
  return [
    {
      title: `${fired.length} ${noun}`,
      body: `${titles.slice(0, 3).join(" · ")}${titles.length > 3 ? ` and ${titles.length - 3} more` : ""}`,
      url: "/alerts",
      tag: summaryTag,
    },
  ];
}

export interface StateChange {
  tokenId: string;
  kind: AlertKind;
  /** The new state, or null to delete the saved row (the rule is off). */
  state: AlertState | null;
}

export interface EvaluateInput {
  items: readonly AlertTarget[];
  quotes: ReadonlyMap<string, Quote>;
  settings: AlertSettings;
  /** Saved state keyed by stateKey(tokenId, kind). */
  state: ReadonlyMap<string, AlertState>;
  now: number;
}

export interface EvaluateResult {
  fired: FiredAlert[];
  changes: StateChange[];
}

export function stateKey(tokenId: string, kind: AlertKind): string {
  return `${tokenId}|${kind}`;
}

/** A Solana mint: base58 that decodes to exactly 32 bytes (the regex alone admits other lengths). */
export function isSolanaMint(value: string): boolean {
  if (!isSolanaAddress(value)) return false;
  return base58Decode(value)?.length === 32;
}

/**
 * Token ids that may be priced: CoinGecko coin ids or Solana mints. This is
 * only the syntax check; the worker also requires the id to be one the live
 * data already tracks (knownLiveIds) before it goes upstream.
 */
export function isAlertTokenId(tokenId: string): boolean {
  return isSolanaMint(tokenId) || isCoinId(tokenId);
}

/** Direction of a fired alert (a move alert follows the sign of the 24h change). */
export function alertDirection(kind: AlertKind, change24h: number | null): AlertDirection {
  if (kind === "price_above") return "up";
  if (kind === "price_below") return "down";
  return (change24h ?? 0) < 0 ? "down" : "up";
}

// ---------------------------------------------------------------- parsing synced data

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function thresholdOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * The alert part of synced preferences, with the same defaults and bounds the
 * browser applies (mergePreferences): anything missing or invalid falls back
 * to the default, so the server never alerts differently from what Settings shows.
 */
export function alertSettingsFrom(preferences: unknown): AlertSettings {
  const defaults = DEFAULT_PREFERENCES.alerts;
  const alerts = isRecord(preferences) && isRecord(preferences.alerts) ? preferences.alerts : {};
  const pct = alerts.priceMovePct;
  return {
    enabled: typeof alerts.enabled === "boolean" ? alerts.enabled : defaults.enabled,
    priceMovePct: typeof pct === "number" && Number.isFinite(pct) && pct >= 0 && pct <= 10_000 ? pct : defaults.priceMovePct,
  };
}

/** Watch items from a synced watchlist (validated field by field; duplicates and unusable ids dropped). */
export function alertTargetsFrom(watchlist: unknown): AlertTarget[] {
  if (!Array.isArray(watchlist)) return [];
  const seen = new Set<string>();
  const out: AlertTarget[] = [];
  for (const item of watchlist.slice(0, MAX_WATCH_ITEMS)) {
    if (!isRecord(item)) continue;
    const tokenId = item.tokenId;
    if (typeof tokenId !== "string" || tokenId.length === 0 || tokenId.length > 200 || seen.has(tokenId)) continue;
    seen.add(tokenId);
    if (!isAlertTokenId(tokenId)) continue;
    out.push({
      tokenId,
      alertAbove: thresholdOrNull(item.alertAbove),
      alertBelow: thresholdOrNull(item.alertBelow),
      symbol: typeof item.symbol === "string" ? item.symbol : null,
    });
  }
  return out;
}

/** Does this item need a price at all under these settings? */
export function needsQuote(target: AlertTarget, settings: AlertSettings): boolean {
  if (!settings.enabled) return false;
  return target.alertAbove !== null || target.alertBelow !== null || settings.priceMovePct > 0;
}

// ---------------------------------------------------------------- text

/** Symbol for notification text: printable, no markup or bidi controls, ≤ 12 chars; else a short token id. */
export function alertLabel(target: Pick<AlertTarget, "tokenId" | "symbol">): string {
  const cleaned = cleanPlainText(target.symbol ?? "", SYMBOL_MAX);
  if (cleaned) return cleaned;
  const id = target.tokenId;
  if (isSolanaAddress(id)) return `${id.slice(0, 4)}…${id.slice(-4)}`;
  return id.length > 24 ? `${id.slice(0, 23)}…` : id;
}

/** "$0.000031", "$0.52", "$1,234.50" — enough precision to see the crossing, trailing zeros trimmed. */
export function formatAlertUsd(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1) {
    return `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: abs >= 1000 ? 2 : 4 })}`;
  }
  if (abs === 0) return "$0";
  const decimals = Math.min(20, Math.max(2, Math.ceil(-Math.log10(abs)) + 3));
  const [whole, fraction = ""] = abs.toFixed(decimals).replace(/0+$/, "").split(".");
  return `$${whole}.${fraction.padEnd(2, "0")}`;
}

export function tokenPath(tokenId: string): string {
  return `/token/${encodeURIComponent(tokenId)}`;
}

function buildAlert(target: AlertTarget, kind: AlertKind, price: number, threshold: number, change24h: number | null): FiredAlert {
  const label = alertLabel(target);
  let title: string;
  let body: string;
  if (kind === "price_above") {
    title = `${label} is above ${formatAlertUsd(threshold)}`;
    body = `Price ${formatAlertUsd(price)} reached your alert at ${formatAlertUsd(threshold)}.`;
  } else if (kind === "price_below") {
    title = `${label} is below ${formatAlertUsd(threshold)}`;
    body = `Price ${formatAlertUsd(price)} reached your alert at ${formatAlertUsd(threshold)}.`;
  } else {
    title = `${label} moved ${formatPct(change24h ?? 0, { decimals: 1 })} in 24h`;
    body = `Price now ${formatAlertUsd(price)}. Your move alert is set at ${formatPct(threshold, { signed: false, decimals: 1 })}.`;
  }
  return {
    tokenId: target.tokenId,
    kind,
    title,
    body,
    url: tokenPath(target.tokenId),
    price,
    threshold,
    direction: alertDirection(kind, change24h),
    tag: `${kind}:${target.tokenId}`,
  };
}

// ---------------------------------------------------------------- evaluation

function sameState(a: AlertState | undefined, b: AlertState): boolean {
  return !!a && a.armed === b.armed && a.lastFiredAt === b.lastFiredAt && a.threshold === b.threshold;
}

/**
 * One rule for one token. `crossed` = the alert condition holds now;
 * `recovered` = far enough back to re-arm; `cooledDown` = allowed to fire again.
 */
function step(
  saved: AlertState | undefined,
  threshold: number,
  crossed: boolean,
  recovered: boolean,
  cooledDown: (state: AlertState) => boolean,
  now: number,
): { next: AlertState; fire: boolean } {
  // No saved row, or a row for another threshold: start armed (the cooldown clock is kept).
  const current: AlertState =
    saved && saved.threshold === threshold ? saved : { armed: true, lastFiredAt: saved?.lastFiredAt ?? null, threshold };
  if (current.armed && crossed && cooledDown(current)) return { next: { armed: false, lastFiredAt: now, threshold }, fire: true };
  if (!current.armed && recovered) return { next: { ...current, armed: true }, fire: false };
  return { next: current, fire: false };
}

export function evaluateAlerts(input: EvaluateInput): EvaluateResult {
  const { items, quotes, settings, state, now } = input;
  const fired: FiredAlert[] = [];
  const changes: StateChange[] = [];
  if (!settings.enabled) return { fired, changes };
  const movePct = Number.isFinite(settings.priceMovePct) && settings.priceMovePct > 0 ? settings.priceMovePct : null;

  for (const target of items) {
    const quote = quotes.get(target.tokenId);
    const price = quote && typeof quote.price === "number" && Number.isFinite(quote.price) && quote.price > 0 ? quote.price : null;
    const change = quote && typeof quote.change24h === "number" && Number.isFinite(quote.change24h) ? quote.change24h : null;

    const rules: Array<{ kind: AlertKind; threshold: number | null }> = [
      { kind: "price_above", threshold: target.alertAbove },
      { kind: "price_below", threshold: target.alertBelow },
      { kind: "move_24h", threshold: movePct },
    ];
    for (const { kind, threshold } of rules) {
      const saved = state.get(stateKey(target.tokenId, kind));
      if (threshold === null || !(threshold > 0)) {
        // Rule switched off: forget its state, so turning it back on starts armed.
        if (saved) changes.push({ tokenId: target.tokenId, kind, state: null });
        continue;
      }
      // Unknown price (or unknown change for move alerts): never guess, leave the state as it is.
      if (price === null) continue;
      let outcome: { next: AlertState; fire: boolean };
      if (kind === "price_above") {
        outcome = step(saved, threshold, price >= threshold, price < threshold * REARM_ABOVE_FACTOR, () => true, now);
      } else if (kind === "price_below") {
        outcome = step(saved, threshold, price <= threshold, price > threshold * REARM_BELOW_FACTOR, () => true, now);
      } else {
        if (change === null) continue;
        const magnitude = Math.abs(change);
        outcome = step(
          saved,
          threshold,
          magnitude >= threshold,
          magnitude < threshold * MOVE_REARM_FACTOR,
          (current) => current.lastFiredAt === null || now - current.lastFiredAt >= MOVE_COOLDOWN_MS,
          now,
        );
      }
      if (outcome.fire) fired.push(buildAlert(target, kind, price, threshold, change));
      // Only write what changed; a fresh armed state that did not fire needs no row.
      const isDefault = !saved && outcome.next.armed && outcome.next.lastFiredAt === null;
      if (!isDefault && !sameState(saved, outcome.next)) changes.push({ tokenId: target.tokenId, kind, state: outcome.next });
    }
  }
  return { fired, changes };
}
