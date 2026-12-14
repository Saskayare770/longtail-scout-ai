/**
 * Bubbles screen: which tokens become bubbles, how big each one is, and where
 * it sits. Pure and deterministic (no Math.random, no clock), so the same list
 * always draws the same picture, and the share image matches the screen.
 */

import { isPegged, MOVER_MIN_VOLUME } from "@/lib/selectors";
import { forEachNearbyPair } from "@/lib/spatial-grid";
import { compareNullable } from "@/lib/utils";
import type { Sector, Token } from "@/lib/types";

export type BubblePeriod = "1h" | "24h" | "7d";
/** What a bubble's area shows: the size of the price move, 24h volume or market cap. */
export type BubbleSizeBy = "move" | "volume" | "marketCap";

export const BUBBLE_COUNTS = [50, 100, 150, 250, 500, 1000] as const;
export type BubbleCount = (typeof BUBBLE_COUNTS)[number];

/** Up to this many bubbles, only tokens with at least MOVER_MIN_VOLUME of 24h trading are drawn (as before larger counts existed). */
export const FULL_FLOOR_MAX_COUNT = 150;

/**
 * Minimum 24h volume, highest first. Larger counts go down these steps only as far as needed to fill the
 * count (about 560 tokens trade $50K a day, 1,100 trade $1K); the screen says which minimum was used.
 */
export const BUBBLE_VOLUME_FLOORS = [MOVER_MIN_VOLUME, 10_000, 5_000, 2_000, 1_000] as const;

export interface BubbleOptions {
  period: BubblePeriod;
  sizeBy: BubbleSizeBy;
  count: BubbleCount;
  sector: Sector | "all";
}

export const DEFAULT_BUBBLE_OPTIONS: BubbleOptions = { period: "24h", sizeBy: "move", count: 100, sector: "all" };

/** What a pick needs: like BubbleOptions, with any count (the Overview's preview draws fewer than the screen's smallest choice). */
export type BubblePickOptions = Omit<BubbleOptions, "count"> & { count: number };

/** The Overview's preview card: the 24h moves of the most traded tokens. */
export const BUBBLE_PREVIEW_OPTIONS: BubblePickOptions = { period: "24h", sizeBy: "move", count: 30, sector: "all" };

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
  /** The minimum 24h volume (USD) a drawn token has. */
  minVolume: number;
}

/**
 * The tokens with the most 24h volume (at least MOVER_MIN_VOLUME, so a few
 * dollars of trading cannot make a giant bubble), stablecoins left out. A
 * token whose move for the period or whose size value is unknown is left out
 * and counted, so the screen can say so. Counts above FULL_FLOOR_MAX_COUNT
 * lower the minimum step by step (BUBBLE_VOLUME_FLOORS) only as far as needed
 * to fill the count; `minVolume` says which one was used.
 */
export function pickBubbleTokens<T extends BubbleSource>(tokens: readonly T[], options: BubblePickOptions): BubblePick<T> {
  const floors = options.count > FULL_FLOOR_MAX_COUNT ? BUBBLE_VOLUME_FLOORS : BUBBLE_VOLUME_FLOORS.slice(0, 1);
  const lowest = floors[floors.length - 1];
  // Every token that clears the lowest possible minimum, with whether it can be drawn.
  const candidates: Array<{ token: T; volume: number; pegged: boolean; drawable: boolean }> = [];
  for (const token of tokens) {
    if (options.sector !== "all" && token.sector !== options.sector) continue;
    const volume = token.metrics.volume24h;
    if (volume === null || volume < lowest) continue;
    const pegged = isPegged(token);
    const drawable = !pegged && changeFor(token, options.period) !== null && sizeValue(token, options) !== null;
    candidates.push({ token, volume, pegged, drawable });
  }
  const drawableAt = (floor: number) => candidates.reduce((sum, item) => sum + (item.drawable && item.volume >= floor ? 1 : 0), 0);
  const minVolume = floors.find((floor) => drawableAt(floor) >= options.count) ?? lowest;

  let pegged = 0;
  let unknown = 0;
  const known: T[] = [];
  for (const item of candidates) {
    if (item.volume < minVolume) continue;
    if (item.pegged) pegged += 1;
    else if (!item.drawable) unknown += 1;
    else known.push(item.token);
  }
  known.sort((a, b) => compareNullable(a.metrics.volume24h, b.metrics.volume24h));
  return { tokens: known.slice(0, options.count), eligible: known.length + unknown, unknown, pegged, minVolume };
}

export interface TopCoinsAdded<T> {
  /** The picked tokens followed by the top coins they did not already hold. */
  tokens: T[];
  /** Ids of the added coins that are not in the token list (all chains: no mint, no token page here). */
  extraIds: Set<string>;
  /** Top coins left out because their move or size value is unknown. */
  unknown: number;
}

/**
 * Adds the market's top coins (BTC, ETH, …) to a pick. A top coin the token list already has (SOL) is
 * drawn as that list token; the others are marked as extra. Every top coin is drawn whatever its volume,
 * unless its move or size value is unknown (then it is counted, never drawn as 0).
 */
export function withTopCoins<T extends BubbleSource & { id: string }>(
  picked: readonly T[],
  list: readonly T[],
  topCoins: readonly T[],
  options: Pick<BubbleOptions, "period" | "sizeBy">,
): TopCoinsAdded<T> {
  const shown = new Set(picked.map((token) => token.id));
  const listed = new Map(list.map((token) => [token.id, token]));
  const tokens = [...picked];
  const extraIds = new Set<string>();
  let unknown = 0;
  for (const coin of topCoins) {
    const token = listed.get(coin.id) ?? coin;
    if (shown.has(token.id)) continue;
    if (changeFor(token, options.period) === null || sizeValue(token, options) === null) {
      unknown += 1;
      continue;
    }
    shown.add(token.id);
    tokens.push(token);
    if (!listed.has(coin.id)) extraIds.add(coin.id);
  }
  return { tokens, extraIds, unknown };
}

/**
 * How much taller the box may get for many bubbles: a little, so all of them stay in view at once and a
 * phone can still scroll past the field (bubbles shrink instead).
 */
export const FIELD_MAX_GROW = { phone: 1.25, wide: 1.5 } as const;

/**
 * Box height for a width and the number of bubbles: wide on desktop, taller than wide on phones so bubbles
 * stay big enough to tap, and taller again for more than FULL_FLOOR_MAX_COUNT bubbles (by the square root of
 * the count, at most FIELD_MAX_GROW).
 */
export function fieldHeight(width: number, count = 100): number {
  const phone = width < 640;
  const base = phone ? Math.min(660, Math.max(440, width * 1.45)) : Math.min(680, Math.max(420, width * 0.58));
  const grow = count > FULL_FLOOR_MAX_COUNT ? Math.min(phone ? FIELD_MAX_GROW.phone : FIELD_MAX_GROW.wide, Math.sqrt(count / FULL_FLOOR_MAX_COUNT)) : 1;
  return Math.round(base * grow);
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
 * bubble is wider than `maxShare` of the box's shorter side. With a `gap`
 * (the packing's space between neighbours) each bubble counts with half the gap
 * around it: a thousand small bubbles would otherwise overfill the box and
 * overlap.
 */
export function scaleRadii(relative: readonly number[], width: number, height: number, fill = 0.52, maxShare = 0.2, gap = 0): number[] {
  if (relative.length === 0 || width <= 0 || height <= 0) return relative.map(() => 0);
  const sumSquares = relative.reduce((sum, r) => sum + r * r, 0);
  const area = (fill * width * height) / Math.PI;
  let fromArea: number;
  if (gap > 0) {
    // Σ (s·r + gap/2)² = area, solved for the scale s.
    const sum = relative.reduce((total, r) => total + r, 0);
    const half = gap / 2;
    const b = 2 * half * sum;
    const c = relative.length * half * half - area;
    fromArea = Math.max(0, (-b + Math.sqrt(Math.max(0, b * b - 4 * sumSquares * c))) / (2 * sumSquares));
  } else {
    fromArea = Math.sqrt(area / sumSquares);
  }
  const largest = Math.min(fromArea, Math.min(width, height) * maxShare);
  return relative.map((r) => r * largest);
}

/** Space (px) the packing keeps between neighbouring bubbles. */
export const BUBBLE_GAP = 2;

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
export function packBubbles(radii: readonly number[], width: number, height: number, gap = BUBBLE_GAP, rounds = 260): BubblePosition[] {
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

  // Only neighbours can overlap: a grid with cells as wide as the largest pair distance finds them without
  // comparing every pair (1,000 bubbles would otherwise take seconds).
  const cell = 2 * Math.max(...radii) + gap;
  const readX = (index: number) => x[index];
  const readY = (index: number) => y[index];
  // After the pull, rounds that only push apart: at least SETTLE, and more (up to MAX_SETTLE) while any pair
  // still overlaps. A crowd of a thousand needs more of them to spread than a hundred.
  const SETTLE = 60;
  const MAX_SETTLE = 400;
  for (let round = 0; round < rounds + MAX_SETTLE; round += 1) {
    let worst = 0;
    if (round < rounds) {
      // A big crowd squeezed by the full pull takes hundreds of rounds to spread again: weaker for more than 150.
      const pull = 0.04 * Math.min(1, 150 / n) * (1 - round / rounds);
      for (let i = 0; i < n; i += 1) {
        x[i] += (cx - x[i]) * pull * gravityX;
        y[i] += (cy - y[i]) * pull * gravityY;
      }
    }
    forEachNearbyPair(n, readX, readY, cell, (i, j) => {
      let dx = x[j] - x[i];
      let dy = y[j] - y[i];
      const need = radii[i] + radii[j] + gap;
      if (Math.abs(dx) >= need || Math.abs(dy) >= need) return;
      let distance = Math.hypot(dx, dy);
      if (distance >= need) return;
      if (distance < 1e-6) {
        // Same spot: part them along a direction fixed by their indices.
        const angle = (i * 7 + j * 13) * GOLDEN_ANGLE;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
        distance = 1;
      }
      const overlap = need - distance;
      worst = Math.max(worst, overlap - gap);
      const ai = radii[i] * radii[i];
      const aj = radii[j] * radii[j];
      const total = ai + aj || 1;
      const ux = dx / distance;
      const uy = dy / distance;
      x[i] -= ux * overlap * (aj / total);
      y[i] -= uy * overlap * (aj / total);
      x[j] += ux * overlap * (ai / total);
      y[j] += uy * overlap * (ai / total);
    });
    for (let i = 0; i < n; i += 1) clamp(i);
    if (round >= rounds + SETTLE - 1 && worst <= 0.05) break;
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
  const radii = scaleRadii(relativeRadii(values), width, height, undefined, undefined, BUBBLE_GAP);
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
