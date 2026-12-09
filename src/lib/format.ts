import { CURRENCY_SYMBOL, convertFromUsd, convertToUsd } from "@/lib/currency";
import type { Currency } from "@/lib/types";

interface MoneyOptions {
  /** Drop decimals for large headline figures. */
  compact?: boolean;
  /** Force a sign prefix (+ / −). */
  signed?: boolean;
  /** Number of decimals; otherwise inferred. */
  decimals?: number;
  /** Use the currency symbol (false for axis labels). */
  symbol?: boolean;
}

function trimZeros(value: string): string {
  return value.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
}

function compactNumber(value: number, decimals = 2): string {
  const abs = Math.abs(value);
  const units: Array<[number, string]> = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [threshold, suffix] of units) {
    if (abs >= threshold) {
      const scaled = value / threshold;
      // Keep one decimal for 100–999 so 412.8B doesn't collapse to 413B.
      const digits = Math.abs(scaled) >= 1000 ? 0 : Math.abs(scaled) >= 100 ? 1 : decimals;
      return `${trimZeros(scaled.toFixed(digits))}${suffix}`;
    }
  }
  return trimZeros(value.toFixed(abs >= 1 ? 2 : 4));
}

function inferDecimals(value: number, currency: Currency): number {
  if (currency === "SOL") {
    if (Math.abs(value) >= 1000) return 0;
    if (Math.abs(value) >= 1) return 2;
    return 4;
  }
  const abs = Math.abs(value);
  if (abs >= 1) return 2;
  if (abs >= 0.01) return 4;
  return 6;
}

export function formatMoney(valueUsd: number, currency: Currency, options: MoneyOptions = {}): string {
  const converted = convertFromUsd(valueUsd, currency);
  const symbol = options.symbol === false ? "" : CURRENCY_SYMBOL[currency];
  const sign = options.signed && valueUsd !== 0 ? (valueUsd > 0 ? "+" : "−") : "";
  let body: string;

  if (options.compact) {
    body = compactNumber(Math.abs(converted));
  } else {
    const decimals = options.decimals ?? inferDecimals(Math.abs(converted), currency);
    body = Math.abs(converted).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  const separator = currency === "SOL" ? " " : "";
  return `${sign}${symbol}${separator}${body}`;
}

/**
 * Decimals for a price in SOL, by magnitude: token prices in SOL are about
 * 100–200× smaller than in USD, so a fixed 4 decimals showed most long-tail
 * tokens (BONK ≈ ◎ 0.0000001) as ◎ 0.0000. Tiny prices keep four
 * significant digits, up to 12 decimals.
 */
function solPriceDecimals(abs: number): number {
  if (!Number.isFinite(abs) || abs === 0 || abs >= 1000) return 2;
  if (abs >= 1) return 4;
  if (abs >= 0.01) return 6;
  if (abs >= 0.0001) return 8;
  return Math.min(12, Math.ceil(-Math.log10(abs)) + 3);
}

/** Price with automatic precision — $0.00000412 vs $182.40, ◎ 0.0000001100 vs ◎ 1.0000. */
export function formatPrice(valueUsd: number, currency: Currency): string {
  const converted = convertFromUsd(valueUsd, currency);
  if (currency === "SOL") return formatMoney(valueUsd, currency, { decimals: solPriceDecimals(Math.abs(converted)) });
  const abs = Math.abs(converted);
  let decimals: number;
  if (abs >= 1000) decimals = 2;
  else if (abs >= 1) decimals = 2;
  else if (abs >= 0.01) decimals = 4;
  else if (abs >= 0.0001) decimals = 6;
  else decimals = 8;
  return `${CURRENCY_SYMBOL[currency]}${abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatCompact(value: number, decimals = 2): string {
  return compactNumber(value, decimals);
}

export function formatPct(value: number, options: { signed?: boolean; decimals?: number } = {}): string {
  const decimals = options.decimals ?? 2;
  const sign = options.signed === false ? "" : value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(decimals)}%`;
}

export function formatInt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

/**
 * Compact count: "986", "1.3K", "2K". Counts are whole numbers, so values under
 * 1,000 round to an integer. Use `formatCompact` for ratios and other fractions.
 */
export function formatCompactInt(value: number): string {
  const rounded = Math.round(value);
  // `String(-0)` is "0", so a tiny negative never renders as "-0".
  if (Math.abs(rounded) < 1000) return String(rounded);
  // Only a ".0" directly before the unit suffix is redundant ("2.0K" → "2K").
  return compactNumber(rounded, 1).replace(/\.0(?=[KMBT]$)/, "");
}

/**
 * Compact money in the display currency, for market cap, volume, liquidity and
 * totals: "$1.2B", "€1.11B", "◎ 20.5M". Negative values keep their sign.
 */
export function formatMoneyCompact(valueUsd: number, currency: Currency): string {
  return formatMoney(valueUsd, currency, { compact: true, signed: valueUsd < 0 });
}

export function formatSol(valueUsd: number): string {
  return formatMoney(valueUsd, "SOL", { decimals: 2 });
}

const RELATIVE_UNITS: Array<[number, Intl.RelativeTimeFormatUnit]> = [
  [60, "second"],
  [60, "minute"],
  [24, "hour"],
  [7, "day"],
  [4.34524, "week"],
  [12, "month"],
  [Number.POSITIVE_INFINITY, "year"],
];

/** Minutes → "12s ago", "4m ago", "3h ago", "2d ago". */
export function formatAgo(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "just now";
  const seconds = Math.round(minutes * 60);
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  if (minutes < 60) return `${Math.round(minutes)}m ago`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)}h ago`;
  const days = hours / 24;
  if (days < 7) return `${Math.round(days)}d ago`;
  return `${Math.round(days / 7)}w ago`;
}

export function formatAge(days: number): string {
  if (days < 1) return "new";
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

export function formatRelativeTime(iso: string, now = Date.now()): string {
  const diffMs = now - new Date(iso).getTime();
  const minutes = diffMs / 60000;
  return formatAgo(minutes);
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A typed amount in the display currency back to USD, with the same rates the screen shows. */
export function formatUsdFromCurrency(amount: number, currency: Currency): number {
  return convertToUsd(amount, currency);
}

/**
 * A number as plain decimal text for an input field: up to `significant` digits
 * (1–15, default 12), never exponent notation and no thousands separators, so a
 * micro price reads "0.00000021" (not "2.1e-7") and a typed 0.09 comes back as
 * "0.09", not "0.09000000000000001". Not finite → "".
 */
export function formatPlainDecimal(value: number, significant = 12): string {
  if (!Number.isFinite(value)) return "";
  const digits = Math.min(15, Math.max(1, Math.round(significant)));
  const rounded = Number(value.toPrecision(digits));
  if (rounded === 0) return "0";
  const abs = Math.abs(rounded);
  // toFixed switches to exponent notation from 1e21; no price level gets there.
  if (abs >= 1e21) return String(rounded);
  const decimals = Math.min(100, Math.max(0, digits - 1 - Math.floor(Math.log10(abs))));
  return trimZeros(rounded.toFixed(decimals));
}

/**
 * Text typed into a decimal field → the amount, or null when it is not a plain
 * non-negative decimal ("0.0000021", ".5", "12,5" with a decimal comma). Empty,
 * signs, exponents, letters and thousands separators all give null.
 */
export function parseDecimalInput(raw: string): number | null {
  const text = raw.trim();
  const normalized = text.includes(".") ? text : text.replace(",", ".");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

const relativeFormatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
void relativeFormatter;
void RELATIVE_UNITS;

/** "2026-12-06 14:32 UTC" — timezone-independent, so SSR and client render identical text. */
export function formatScanTime(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** Formats a value, or returns "—" when it is missing. A missing value is never shown as 0. */
export function orDash<T>(value: T | null | undefined, format: (value: T) => string): string {
  return value === null || value === undefined ? "—" : format(value);
}

/** "AbCd…WxYz" for long addresses; short strings are returned unchanged. */
export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}
