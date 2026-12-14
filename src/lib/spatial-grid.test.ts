import { describe, expect, it } from "vitest";
import { forEachNearbyPair } from "@/lib/spatial-grid";

/** Points spread over a box (fixed, no randomness), some past its edges. */
const points = Array.from({ length: 400 }, (_, i) => ({ x: ((i * 7919) % 1000) - 40, y: ((i * 104729) % 700) - 25 }));

function pairs(cell: number): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  forEachNearbyPair(points.length, (i) => points[i].x, (i) => points[i].y, cell, (i, j) => found.push([i, j]));
  return found;
}

describe("forEachNearbyPair", () => {
  it("visits every pair closer than the cell size, each once", () => {
    const cell = 60;
    const found = pairs(cell);
    const keys = new Set(found.map(([i, j]) => `${i}:${j}`));
    expect(keys.size).toBe(found.length);
    for (const [i, j] of found) expect(i).toBeLessThan(j);
    for (let i = 0; i < points.length; i += 1) {
      for (let j = i + 1; j < points.length; j += 1) {
        if (Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) < cell) expect(keys.has(`${i}:${j}`)).toBe(true);
      }
    }
  });

  it("compares far fewer pairs than all of them", () => {
    expect(pairs(60).length).toBeLessThan((points.length * (points.length - 1)) / 2 / 10);
  });

  it("gives the same pairs in the same order every time", () => {
    expect(pairs(45)).toEqual(pairs(45));
  });

  it("does nothing for fewer than two points and survives a bad cell size", () => {
    const visit = () => {
      throw new Error("no pairs expected");
    };
    forEachNearbyPair(1, () => 0, () => 0, 10, visit);
    const found: number[][] = [];
    forEachNearbyPair(2, () => 0, () => 0, Number.NaN, (i, j) => found.push([i, j]));
    expect(found).toEqual([[0, 1]]);
  });
});
