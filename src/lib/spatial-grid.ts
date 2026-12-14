/**
 * Finds the pairs of points that may be close without comparing every pair:
 * points go into square cells of side `cell`, and only points in the same or
 * a neighbouring cell are compared. With `cell` at least the largest distance
 * that matters (two radii plus any gap), no close pair is missed. Deterministic:
 * pairs come in a fixed order (by the first index, then cell, then index).
 */

/** Cells per axis offset so negative coordinates (a bubble pushed past an edge) still get a key. */
const OFFSET = 1 << 15;
const SPAN = 1 << 16;

export function forEachNearbyPair(
  count: number,
  x: (index: number) => number,
  y: (index: number) => number,
  cell: number,
  visit: (i: number, j: number) => void,
): void {
  if (count < 2) return;
  const size = cell > 0 && Number.isFinite(cell) ? cell : 1;
  const cellX = new Int32Array(count);
  const cellY = new Int32Array(count);
  const buckets = new Map<number, number[]>();
  for (let index = 0; index < count; index += 1) {
    const cx = Math.floor(x(index) / size);
    const cy = Math.floor(y(index) / size);
    cellX[index] = cx;
    cellY[index] = cy;
    const key = (cx + OFFSET) * SPAN + (cy + OFFSET);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(index);
    else buckets.set(key, [index]);
  }
  for (let i = 0; i < count; i += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = buckets.get((cellX[i] + dx + OFFSET) * SPAN + (cellY[i] + dy + OFFSET));
        if (!bucket) continue;
        for (const j of bucket) if (j > i) visit(i, j);
      }
    }
  }
}
