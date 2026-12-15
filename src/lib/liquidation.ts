/**
 * Estimated liquidation price of a leveraged position, for the calculator on a token page's price chart.
 *
 * Model: an isolated-margin, linear (stablecoin-margined) perpetual with one maintenance-margin rate; fees,
 * funding and exchange-specific margin tiers are left out, so a real exchange can liquidate earlier. There is no
 * market data behind it (no source gives liquidation levels): it is arithmetic on what the visitor enters, shown
 * as an estimate and never as advice.
 *
 *   long:  entry × (1 − 1/leverage + maintenance)
 *   short: entry × (1 + 1/leverage − maintenance)
 */

export type PositionSide = "long" | "short";

export const MIN_LEVERAGE = 1;
export const MAX_LEVERAGE = 125;
/** Maintenance margin as a fraction (0.005 = 0.5%). */
export const DEFAULT_MAINTENANCE = 0.005;
export const MAX_MAINTENANCE = 0.1;
export const LEVERAGE_PRESETS = [2, 5, 10, 20, 50, 100] as const;

export interface LiquidationInput {
  side: PositionSide;
  /** Entry price in USD. */
  entryUsd: number;
  leverage: number;
  /** Maintenance margin as a fraction, 0–`MAX_MAINTENANCE`. */
  maintenance?: number;
}

export interface LiquidationEstimate {
  liquidationUsd: number;
  /** Signed move from the entry to the liquidation price, in percent (negative for a long). */
  fromEntryPct: number;
}

/** Why an input gives no estimate: entry not a positive number, leverage outside 1–125, maintenance outside 0–10%,
 * or a margin that does not cover the maintenance requirement even at entry (1/leverage ≤ maintenance: liquidated
 * at once). Null when the inputs are usable. */
export type LiquidationProblem = "entry" | "leverage" | "maintenance" | "instant";

export function liquidationProblem({ entryUsd, leverage, maintenance = DEFAULT_MAINTENANCE }: LiquidationInput): LiquidationProblem | null {
  if (!Number.isFinite(entryUsd) || entryUsd <= 0) return "entry";
  if (!Number.isFinite(leverage) || leverage < MIN_LEVERAGE || leverage > MAX_LEVERAGE) return "leverage";
  if (!Number.isFinite(maintenance) || maintenance < 0 || maintenance > MAX_MAINTENANCE) return "maintenance";
  if (1 / leverage <= maintenance) return "instant";
  return null;
}

/** The estimate, or null when `liquidationProblem` finds a problem with the inputs. */
export function liquidationPrice(input: LiquidationInput): LiquidationEstimate | null {
  if (liquidationProblem(input) !== null) return null;
  const { side, entryUsd, leverage, maintenance = DEFAULT_MAINTENANCE } = input;
  const margin = 1 / leverage;
  const factor = side === "long" ? 1 - margin + maintenance : 1 + margin - maintenance;
  const liquidationUsd = entryUsd * factor;
  return { liquidationUsd, fromEntryPct: (factor - 1) * 100 };
}

/** Signed change from `from` to `to` in percent, or null when `from` is not a positive number or `to` is not finite. */
export function distancePct(from: number | null, to: number): number | null {
  if (from === null || !Number.isFinite(from) || from <= 0 || !Number.isFinite(to)) return null;
  return ((to - from) / from) * 100;
}

/**
 * A number typed by a visitor: "12.5", "0,5" (a decimal comma), "1,234.5" (thousands commas), "4.12e-7".
 * Null for anything else, including an empty box.
 */
export function parseDecimal(text: string): number | null {
  let value = text.trim().replace(/\s+/g, "");
  if (value === "") return null;
  if (/^[+-]?\d*,\d+$/.test(value)) value = value.replace(",", ".");
  else value = value.replace(/,/g, "");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A price for an input box: up to six significant digits, never in exponent form ("0.000000412", "60.1234"). */
export function plainNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  return value.toLocaleString("en-US", { maximumSignificantDigits: 6, useGrouping: false });
}
