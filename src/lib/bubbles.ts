/**
 * Bubbles screen: which tokens become bubbles, how big each one is, and where
 * it sits. Pure and deterministic (no Math.random, no clock), so the same list
 * always draws the same picture, and the share image matches the screen.
 */

import { isPegged, MOVER_MIN_VOLUME } from "@/lib/selectors";
import { compareNullable } from "@/lib/utils";
import type { Sector, Token } from "@/lib/types";

export type BubblePeriod = "1h" | "24h" | "7d";
/** What a bubble's area shows: the size of the price move, 24h volume or market cap. */
export type BubbleSizeBy = "move" | "volume" | "marketCap";

export const BUBBLE_COUNTS = [50, 100, 150] as const;
export type BubbleCount = (typeof BUBBLE_COUNTS)[number];

export interface BubbleOptions {
  period: BubblePeriod;
  sizeBy: BubbleSizeBy;
  count: BubbleCount;
  sector: Sector | "all";
}

export const DEFAULT_BUBBLE_OPTIONS: BubbleOptions = { period: "24h", sizeBy: "move", count: 100, sector: "all" };

/** The smallest bubble's radius as a share of the largest, so every bubble stays big enough to tap and label. */
export const MIN_RADIUS_SHARE = 0.28;

/**
 * Values above this percentile of the drawn ones all get the largest size, so
 * one +4,000% outlier cannot shrink every other bubble to a dot (its number
 * still shows inside it).
 */
export const FULL_SIZE_PERCENTILE = 0.9;

type BubbleSource = Pick<Token, "metrics" | "sector">;

export function changeFor(token: Pick<Token, "metrics">, period: BubblePeriod): number | null {
  const { change1h, change24h, change7d } = token.metrics;
  return period === "1h" ? change1h : period === "24h" ? change24h : change7d;
}

/** The value a bubble's area follows, or null when it is unknown (the token is then left out, never drawn as 0). */
export function sizeValue(token: Pick<Token, "metrics">, options: Pick<BubbleOptions, "period" | "sizeBy">): number | null {
  if (options.sizeBy === "volume") return token.metrics.volume24h;
  if (options.sizeBy === "marketCap") return token.metrics.marketCap;
  const change = changeFor(token, options.period);
  return change === null ? null : Math.abs(change);
}

export interface BubblePick<T> {
  /** The tokens to draw, by 24h volume, largest first. */
  tokens: T[];
  /** Tokens with real trading in the chosen sector, before the count limit. */
  eligible: number;
  /** Eligible tokens left out because the move or the size value is unknown. */
  unknown: number;
  /** Stablecoins and other pegged tokens left out (their bubbles would say nothing). */
  pegged: number;
}

/**
 * The tokens with the most 24h volume (at least MOVER_MIN_VOLUME, so a few
 * dollars of trading cannot make a giant bubble), stablecoins left out. A
 * token whose move for the period or whose size value is unknown is left out
 * and counted, so the screen can say so.
 */
export function pickBubbleTokens<T extends BubbleSource>(tokens: readonly T[], options: BubbleOptions): BubblePick<T> {
  let pegged = 0;
  let unknown = 0;
  const known: T[] = [];
  for (const token of tokens) {
    if (options.sector !== "all" && token.sector !== options.sector) continue;
    const volume = token.metrics.volume24h;
    if (volume === null || volume < MOVER_MIN_VOLUME) continue;
    if (isPegged(token)) {
      pegged += 1;
      continue;
    }
    if (changeFor(token, options.period) === null || sizeValue(token, options) === null) {
      unknown += 1;
      continue;
    }
    known.push(token);
  }
  known.sort((a, b) => compareNullable(a.metrics.volume24h, b.metrics.volume24h));
  return { tokens: known.slice(0, options.count), eligible: known.length + unknown, unknown, pegged };
}

/**
 * Relative radii (0–1, the largest is 1): area follows the value between two
 * limits. Values from the FULL_SIZE_PERCENTILE up share the largest size, and
 * nothing drops below MIN_RADIUS_SHARE; a value of 0 (no move at all) gets the
 * minimum.
 */
export function relativeRadii(values: readonly number[]): number[] {
  const positive = values.filter((value) => value > 0).sort((a, b) => a - b);
  if (positive.length === 0) return values.map(() => MIN_RADIUS_SHARE);
  const full = positive[Math.floor((positive.length - 1) * FULL_SIZE_PERCENTILE)];
  return values.map((value) => Math.max(MIN_RADIUS_SHARE, Math.sqrt(Math.min(1, Math.max(0, value) / full))));
}

/**
 * Pixel radii for a box: the bubbles together cover about `fill` of it, and no
 * bubble is wider than `maxShare` of the box's shorter side.
 */
export function scaleRadii(relative: readonly number[], width: number, height: number, fill = 0.52, maxShare = 0.2): number[] {
  if (relative.length === 0 || width <= 0 || height <= 0) return relative.map(() => 0);
  const sumSquares = relative.reduce((sum, r) => sum + r * r, 0);
  const fromArea = Math.sqrt((fill * width * height) / (Math.PI * sumSquares));
  const largest = Math.min(fromArea, Math.min(width, height) * maxShare);
  return relative.map((r) => r * largest);
}

export interface BubblePosition {
  x: number;
  y: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Places circles in a width × height box without overlaps: the largest start
 * near the middle on a golden-angle spiral stretched to the box's shape, then
 * a fixed number of relaxation rounds push overlapping circles apart (the
 * smaller one moves more), pull everything gently towards the middle and keep
 * it inside the box. No randomness: equal inputs give equal positions.
 * Returns positions in the input order.
 */
export function packBubbles(radii: readonly number[], width: number, height: number, gap = 2, rounds = 260): BubblePosition[] {
  const n = radii.length;
  if (n === 0) return [];
  const cx = width / 2;
  const cy = height / 2;
  const aspect = width / height;
  const order = radii.map((_, index) => index).sort((a, b) => radii[b] - radii[a] || a - b);
  const meanRadius = radii.reduce((sum, r) => sum + r, 0) / n;
  const spacing = meanRadius * 1.9;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  order.forEach((index, rank) => {
    const distance = spacing * Math.sqrt(rank);
    const angle = rank * GOLDEN_ANGLE;
    x[index] = cx + distance * Math.cos(angle) * Math.sqrt(aspect);
    y[index] = cy + distance * Math.sin(angle) / Math.sqrt(aspect);
  });

  // A linear pull settles into an ellipse whose axes differ by the square root of the pull ratio, so the pull
  // differs by the square of the box's aspect to give the cluster the box's own shape.
  const gravityX = Math.min(1, 1 / (aspect * aspect));
  const gravityY = Math.min(1, aspect * aspect);
  const clamp = (index: number) => {
    const r = radii[index];
    x[index] = Math.min(width - r - 1, Math.max(r + 1, x[index]));
    y[index] = Math.min(height - r - 1, Math.max(r + 1, y[index]));
  };

  const settle = 60;
  for (let round = 0; round < rounds + settle; round += 1) {
    if (round < rounds) {
      const pull = 0.04 * (1 - round / rounds);
      for (let i = 0; i < n; i += 1) {
        x[i] += (cx - x[i]) * pull * gravityX;
        y[i] += (cy - y[i]) * pull * gravityY;
      }
    }
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let dx = x[j] - x[i];
        let dy = y[j] - y[i];
        const need = radii[i] + radii[j] + gap;
        if (Math.abs(dx) >= need || Math.abs(dy) >= need) continue;
        let distance = Math.hypot(dx, dy);
        if (distance >= need) continue;
        if (distance < 1e-6) {
          // Same spot: part them along a direction fixed by their indices.
          const angle = (i * 7 + j * 13) * GOLDEN_ANGLE;
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          distance = 1;
        }
        const overlap = need - distance;
        const ai = radii[i] * radii[i];
        const aj = radii[j] * radii[j];
        const total = ai + aj || 1;
        const ux = dx / distance;
        const uy = dy / distance;
        x[i] -= ux * overlap * (aj / total);
        y[i] -= uy * overlap * (aj / total);
        x[j] += ux * overlap * (ai / total);
        y[j] += uy * overlap * (ai / total);
      }
    }
    for (let i = 0; i < n; i += 1) clamp(i);
  }
  return radii.map((_, index) => ({ x: x[index], y: y[index] }));
}

export interface Bubble<T> {
  token: T;
  /** Price move for the period, in percent. */
  change: number;
  /** The value the area follows. */
  value: number;
  x: number;
  y: number;
  r: number;
}

/** Picked tokens → laid-out bubbles for a box of this size. */
export function layoutBubbles<T extends Pick<Token, "metrics">>(
  tokens: readonly T[],
  options: Pick<BubbleOptions, "period" | "sizeBy">,
  width: number,
  height: number,
): Array<Bubble<T>> {
  const values = tokens.map((token) => sizeValue(token, options) ?? 0);
  const radii = scaleRadii(relativeRadii(values), width, height);
  const positions = packBubbles(radii, width, height);
  return tokens.map((token, index) => ({
    token,
    change: changeFor(token, options.period) ?? 0,
    value: values[index],
    x: positions[index].x,
    y: positions[index].y,
    r: radii[index],
  }));
}

/** How strongly a bubble is tinted: 0 (flat) to 1 (a move of `full` percent or more). */
export function moveStrength(change: number, period: BubblePeriod): number {
  const full = period === "1h" ? 4 : period === "24h" ? 15 : 40;
  return Math.min(1, Math.abs(change) / full);
}

/**
 * When the drawn data was observed: the oldest and newest `dataAsOf`. Both are
 * shown when they differ, so a picture mixing fresh pair data with older
 * market pages never claims the newest time for all of it.
 */
export function dataWindow(tokens: ReadonlyArray<Pick<Token, "dataAsOf">>): { oldest: string; newest: string } | null {
  let oldest: string | null = null;
  let newest: string | null = null;
  let oldestMs = Infinity;
  let newestMs = -Infinity;
  for (const token of tokens) {
    const ms = Date.parse(token.dataAsOf);
    if (!Number.isFinite(ms)) continue;
    if (ms < oldestMs) {
      oldestMs = ms;
      oldest = token.dataAsOf;
    }
    if (ms > newestMs) {
      newestMs = ms;
      newest = token.dataAsOf;
    }
  }
  return oldest && newest ? { oldest, newest } : null;
}

/** Symbol shortened to fit inside a bubble ("TRUMPWIFHAT" → "TRUMPW…"). */
export function bubbleLabel(symbol: string, max = 7): string {
  const clean = symbol.trim().replace(/^\$/, "");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
