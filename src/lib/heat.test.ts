import { describe, expect, it } from "vitest";
import { FLAT_BAND_PCT, heatBand, longtailHeat, MIN_MOVERS, type PriceChanges } from "@/lib/heat";

function tokens(up: number, down: number, change7d: (index: number) => number | null = () => null): PriceChanges[] {
  return [
    ...Array.from({ length: up }, (_, index) => ({ change24h: 3, change7d: change7d(index) })),
    ...Array.from({ length: down }, (_, index) => ({ change24h: -3, change7d: change7d(up + index) })),
  ];
}

describe("longtailHeat", () => {
  it("is the 24h breadth when too few tokens moved over 7 days", () => {
    expect(longtailHeat(tokens(30, 10))).toMatchObject({ value: 75, band: "warm", up24h: 30, movers24h: 40, movers7d: 0 });
  });

  it("blends 24h (60%) and 7d (40%) breadth", () => {
    // 24h: 30 of 40 up = 75%. 7d: first 10 up, the other 30 down = 25%. 0.6 × 75 + 0.4 × 25 = 55.
    const reading = longtailHeat(tokens(30, 10, (index) => (index < 10 ? 8 : -8)));
    expect(reading).toMatchObject({ value: 55, band: "neutral", up7d: 10, movers7d: 40 });
  });

  it("leaves flat and unknown changes out, so stablecoins cannot cool it", () => {
    const pegged = Array.from({ length: 500 }, () => ({ change24h: 0.02, change7d: -FLAT_BAND_PCT }));
    const unknown = Array.from({ length: 50 }, () => ({ change24h: null, change7d: null }));
    expect(longtailHeat([...tokens(25, 0), ...pegged, ...unknown])?.value).toBe(100);
  });

  it("gives no reading from too few movers", () => {
    expect(longtailHeat(tokens(MIN_MOVERS - 1, 0))).toBeNull();
    expect(longtailHeat([])).toBeNull();
  });

  it("names the bands", () => {
    expect([0, 24, 25, 44, 45, 55, 56, 75, 76, 100].map(heatBand)).toEqual([
      "cold",
      "cold",
      "cool",
      "cool",
      "neutral",
      "neutral",
      "warm",
      "warm",
      "hot",
      "hot",
    ]);
  });
});
