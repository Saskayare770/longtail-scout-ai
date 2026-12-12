/**
 * Longtail heat on live data: how broad the moves are across the tracked
 * tokens, from prices alone (no social data).
 *
 * - A token is a mover in a window when its price changed by more than
 *   FLAT_BAND_PCT either way; smaller moves (stablecoins, pegged tokens,
 *   quiet coins) count as flat and are left out, so they cannot cool the
 *   reading.
 * - Breadth = movers that went up ÷ all movers, in percent.
 * - Heat = 60% of the 24h breadth + 40% of the 7d breadth, rounded. With
 *   too few 7d movers it is the 24h breadth alone; with too few 24h movers
 *   there is no reading (null), never a guess.
 *
 * Pure: the same input always gives the same reading.
 */

export const FLAT_BAND_PCT = 0.5;
export const MIN_MOVERS = 20;
const WEIGHT_24H = 0.6;

export type HeatBand = "cold" | "cool" | "neutral" | "warm" | "hot";

export interface HeatReading {
  /** 0–100. */
  value: number;
  band: HeatBand;
  up24h: number;
  movers24h: number;
  up7d: number;
  movers7d: number;
}

export interface PriceChanges {
  change24h: number | null;
  change7d: number | null;
}

function breadth(changes: ReadonlyArray<number | null>): { up: number; movers: number } {
  let up = 0;
  let movers = 0;
  for (const change of changes) {
    if (change === null || !Number.isFinite(change) || Math.abs(change) <= FLAT_BAND_PCT) continue;
    movers += 1;
    if (change > 0) up += 1;
  }
  return { up, movers };
}

export function heatBand(value: number): HeatBand {
  if (value < 25) return "cold";
  if (value < 45) return "cool";
  if (value <= 55) return "neutral";
  if (value <= 75) return "warm";
  return "hot";
}

export function longtailHeat(tokens: readonly PriceChanges[]): HeatReading | null {
  const day = breadth(tokens.map((token) => token.change24h));
  if (day.movers < MIN_MOVERS) return null;
  const week = breadth(tokens.map((token) => token.change7d));
  const dayShare = (day.up / day.movers) * 100;
  const value = Math.round(
    week.movers >= MIN_MOVERS ? WEIGHT_24H * dayShare + (1 - WEIGHT_24H) * ((week.up / week.movers) * 100) : dayShare,
  );
  return { value, band: heatBand(value), up24h: day.up, movers24h: day.movers, up7d: week.up, movers7d: week.movers };
}
