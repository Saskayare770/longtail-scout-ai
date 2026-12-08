import type { AiFact } from "@/lib/ai/types";
import { formatAge, formatCompactInt, formatMoneyCompact, formatPct, formatPrice, formatScanTime } from "@/lib/format";

/**
 * Display text for one fact sent to the AI. A null value is "unknown", never 0.
 *
 * Money stays in USD on purpose: the model was given USD figures and its
 * statements quote them, so converting the chips to another display currency
 * would make them disagree with the text they support.
 */
export function formatFactValue(fact: Pick<AiFact, "id" | "value" | "unit">): string {
  const { value, unit } = fact;
  if (value === null) return "unknown";
  if (typeof value === "string") return value;
  if (!Number.isFinite(value)) return "unknown";
  switch (unit) {
    case "usd":
      // Prices of long-tail tokens need full precision; totals read better compact.
      // Below formatPrice's 8 decimals a known price would read "$0.00000000", so show significant digits.
      if (fact.id.endsWith(".price") && value > 0 && value < 1e-8) return `$${value.toPrecision(3)}`;
      return fact.id.endsWith(".price") && value >= 0 ? formatPrice(value, "USD") : formatMoneyCompact(value, "USD");
    case "pct":
      // Changes carry a sign; shares (coverage, turnover) do not.
      return /change/i.test(fact.id)
        ? formatPct(value)
        : formatPct(value, { signed: false, decimals: Number.isInteger(value) ? 0 : 2 });
    case "count":
      return formatCompactInt(value);
    case "days":
      return formatAge(value);
    case "score":
      return `${value}/100`;
    case "text":
      return String(value);
  }
}

/** "BONK price = $0.0000234" */
export function factChipText(fact: Pick<AiFact, "id" | "label" | "value" | "unit">): string {
  return `${fact.label} = ${formatFactValue(fact)}`;
}

/**
 * Provider names in source labels → neutral wording, so the UI never names a
 * data provider (the footer carries the required attribution). Longer phrases
 * first, so "CoinGecko market and on-chain data" does not become "Market data
 * market and on-chain data".
 */
const NEUTRAL_SOURCES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bCoinGecko market and on-chain data\b/gi, "market and on-chain data"],
  [/\bDexScreener pair data\b/gi, "DEX pair data"],
  [/\bGeckoTerminal\b/gi, "On-chain data"],
  [/\bCoinGecko\b/gi, "Market data"],
  [/\bDexScreener\b/gi, "DEX pair data"],
];

/** Display text for a fact's source or a run's source line, without provider names. */
export function sourceLabel(text: string): string {
  return NEUTRAL_SOURCES.reduce((label, [pattern, replacement]) => label.replace(pattern, replacement), text);
}

/** UTC observation time, or "—" when the source did not say. */
export function formatAsOf(asOf: string | null): string {
  return asOf === null ? "—" : formatScanTime(asOf);
}
