import { describe, expect, it } from "vitest";
import {
  bubbleLabel,
  changeFor,
  dataWindow,
  FIELD_MAX_GROW,
  fieldHeight,
  layoutBubbles,
  MIN_RADIUS_SHARE,
  moveStrength,
  packBubbles,
  pickBubbleTokens,
  relativeRadii,
  scaleRadii,
  sizeValue,
  withTopCoins,
  type BubbleOptions,
} from "@/lib/bubbles";
import { MOVER_MIN_VOLUME } from "@/lib/selectors";
import { TOKENS } from "@/lib/mock/tokens";
import type { Sector, TokenMetrics } from "@/lib/types";

type Fake = { id: string; sector: Sector; metrics: TokenMetrics };

function fake(id: string, metrics: Partial<TokenMetrics>, sector: Sector = "Meme"): Fake {
  return {
    id,
    sector,
    metrics: {
      price: 2,
      change1h: 0.5,
      change24h: 5,
      change7d: 10,
      marketCap: 10_000_000,
      fdv: null,
      volume24h: 1_000_000,
      liquidity: 500_000,
      holders: null,
      ageDays: null,
      socialVelocity: null,
      safetyFlags: 0,
      turnover: null,
      ...metrics,
    },
  };
}

const OPTIONS: BubbleOptions = { period: "24h", sizeBy: "move", count: 100, sector: "all" };

function overlaps(bubbles: Array<{ x: number; y: number; r: number }>, tolerance: number): number {
  let worst = 0;
  for (let i = 0; i < bubbles.length; i += 1) {
    for (let j = i + 1; j < bubbles.length; j += 1) {
      const a = bubbles[i];
      const b = bubbles[j];
      const overlap = a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y);
      worst = Math.max(worst, overlap);
    }
  }
  return worst - tolerance;
}

describe("pickBubbleTokens", () => {
  it("ranks by 24h volume and keeps the count", () => {
    const tokens = [fake("a", { volume24h: 2e6 }), fake("b", { volume24h: 9e6 }), fake("c", { volume24h: 5e6 })];
    expect(pickBubbleTokens(tokens, OPTIONS).tokens.map((t) => t.id)).toEqual(["b", "c", "a"]);
    expect(pickBubbleTokens(tokens, { ...OPTIONS, count: 50 }).tokens).toHaveLength(3);
    const many = Array.from({ length: 120 }, (_, i) => fake(`t${i}`, { volume24h: 1e6 + i }));
    expect(pickBubbleTokens(many, OPTIONS).tokens).toHaveLength(100);
    expect(pickBubbleTokens(many, { ...OPTIONS, count: 50 }).tokens[0].id).toBe("t119");
  });

  it("leaves out thin trading, unknown volume and stablecoins", () => {
    const tokens = [
      fake("thin", { volume24h: MOVER_MIN_VOLUME - 1 }),
      fake("unknownVolume", { volume24h: null }),
      fake("usdc", { price: 1, change24h: 0.01, change7d: 0.02 }),
      fake("real", {}),
    ];
    const pick = pickBubbleTokens(tokens, OPTIONS);
    expect(pick.tokens.map((t) => t.id)).toEqual(["real"]);
    expect(pick.pegged).toBe(1);
    expect(pick.eligible).toBe(1);
  });

  it("counts tokens whose move or size is unknown instead of drawing them as 0", () => {
    const tokens = [fake("noMove", { change24h: null }), fake("noCap", { marketCap: null }), fake("ok", {})];
    const byMove = pickBubbleTokens(tokens, OPTIONS);
    expect(byMove.tokens.map((t) => t.id)).toEqual(["noCap", "ok"]);
    expect(byMove.unknown).toBe(1);
    const byCap = pickBubbleTokens(tokens, { ...OPTIONS, sizeBy: "marketCap" });
    expect(byCap.tokens.map((t) => t.id)).toEqual(["ok"]);
    expect(byCap.unknown).toBe(2);
    expect(byCap.eligible).toBe(3);
  });

  it("follows the period and the sector", () => {
    const tokens = [fake("a", { change1h: null }), fake("b", {}, "DeFi")];
    expect(pickBubbleTokens(tokens, { ...OPTIONS, period: "1h" }).tokens.map((t) => t.id)).toEqual(["b"]);
    expect(pickBubbleTokens(tokens, { ...OPTIONS, sector: "DeFi" }).tokens.map((t) => t.id)).toEqual(["b"]);
    expect(pickBubbleTokens(tokens, { ...OPTIONS, sector: "AI" }).eligible).toBe(0);
  });

  it("works on the simulated dataset", () => {
    const pick = pickBubbleTokens(TOKENS, OPTIONS);
    expect(pick.tokens.length).toBeGreaterThan(0);
    expect(pick.tokens.every((t) => (t.metrics.volume24h ?? 0) >= MOVER_MIN_VOLUME)).toBe(true);
  });
});

describe("larger counts", () => {
  const tokens = [
    ...Array.from({ length: 200 }, (_, i) => fake(`big${i}`, { volume24h: 100_000 + i })),
    ...Array.from({ length: 100 }, (_, i) => fake(`mid${i}`, { volume24h: 10_000 + i })),
    ...Array.from({ length: 100 }, (_, i) => fake(`small${i}`, { volume24h: 1_500 + i })),
    fake("dust", { volume24h: 900 }),
  ];

  it("keeps the $50K minimum up to 150 bubbles", () => {
    const pick = pickBubbleTokens(tokens, { ...OPTIONS, count: 150 });
    expect(pick.minVolume).toBe(MOVER_MIN_VOLUME);
    expect(pick.tokens).toHaveLength(150);
    expect(pickBubbleTokens([fake("a", {}), fake("thin", { volume24h: 20_000 })], { ...OPTIONS, count: 150 }).tokens.map((t) => t.id)).toEqual(["a"]);
  });

  it("lowers the minimum only as far as needed to fill a larger count", () => {
    const at250 = pickBubbleTokens(tokens, { ...OPTIONS, count: 250 });
    expect(at250.minVolume).toBe(10_000);
    expect(at250.tokens).toHaveLength(250);
    expect(at250.eligible).toBe(300);
    expect(at250.tokens.at(-1)?.id).toBe("mid50");
  });

  it("stops at the lowest minimum when even that cannot fill the count", () => {
    const at1000 = pickBubbleTokens(tokens, { ...OPTIONS, count: 1000 });
    expect(at1000.minVolume).toBe(1_000);
    expect(at1000.tokens).toHaveLength(400);
    expect(at1000.tokens.some((t) => t.id === "dust")).toBe(false);
  });
});

describe("withTopCoins", () => {
  it("adds the top coins after the pick, draws listed ones as the list's token and marks the others", () => {
    const sol = fake("solana", { volume24h: 5e9 });
    const bonk = fake("bonk", {});
    const btc = fake("bitcoin", { volume24h: 2e10 });
    const solCopy = fake("solana", { volume24h: 1 });
    const noMove = fake("ethereum", { change24h: null });
    const added = withTopCoins([bonk], [sol, bonk], [btc, solCopy, noMove, fake("bonk", {})], OPTIONS);
    expect(added.tokens.map((t) => t.id)).toEqual(["bonk", "bitcoin", "solana"]);
    expect(added.tokens[2]).toBe(sol);
    expect([...added.extraIds]).toEqual(["bitcoin"]);
    expect(added.unknown).toBe(1);
  });

  it("counts a top coin whose size value is unknown instead of drawing it", () => {
    const added = withTopCoins([], [], [fake("bitcoin", { marketCap: null })], { ...OPTIONS, sizeBy: "marketCap" });
    expect(added.tokens).toEqual([]);
    expect(added.unknown).toBe(1);
  });
});

describe("fieldHeight", () => {
  it("is taller than wide on phones and wider than tall on desktop", () => {
    expect(fieldHeight(375)).toBeGreaterThan(375);
    expect(fieldHeight(1200)).toBeLessThan(1200);
  });

  it("grows with more than 150 bubbles, up to a limit that keeps them all in view", () => {
    expect(fieldHeight(1000, 100)).toBe(fieldHeight(1000, 150));
    expect(fieldHeight(1000, 250)).toBeGreaterThan(fieldHeight(1000, 150));
    expect(Math.abs(fieldHeight(1000, 1000) - fieldHeight(1000, 150) * FIELD_MAX_GROW.wide)).toBeLessThanOrEqual(1);
    expect(Math.abs(fieldHeight(375, 1000) - fieldHeight(375, 150) * FIELD_MAX_GROW.phone)).toBeLessThanOrEqual(1);
  });
});

describe("sizes", () => {
  it("reads the move for the period and the size value", () => {
    const token = fake("a", { change1h: -2, change24h: -6, change7d: 12 });
    expect(changeFor(token, "1h")).toBe(-2);
    expect(changeFor(token, "7d")).toBe(12);
    expect(sizeValue(token, { period: "24h", sizeBy: "move" })).toBe(6);
    expect(sizeValue(token, { period: "24h", sizeBy: "volume" })).toBe(1_000_000);
    expect(sizeValue(token, { period: "24h", sizeBy: "marketCap" })).toBe(10_000_000);
  });

  it("makes area follow the value, with a floor for small values", () => {
    const radii = relativeRadii([100, 25, 0, 1]);
    // Two values above zero: the 90th percentile is the smaller one, so both are full size.
    expect(radii).toEqual([1, 1, MIN_RADIUS_SHARE, MIN_RADIUS_SHARE]);
    const spread = relativeRadii(Array.from({ length: 11 }, (_, i) => i * 10));
    expect(spread[10]).toBe(1);
    expect(spread[9]).toBe(1);
    expect(spread[4]).toBeCloseTo(Math.sqrt(40 / 90));
    expect(spread[0]).toBe(MIN_RADIUS_SHARE);
    expect(relativeRadii([0, 0])).toEqual([MIN_RADIUS_SHARE, MIN_RADIUS_SHARE]);
  });

  it("keeps one huge outlier from shrinking every other bubble", () => {
    const values = [4866, ...Array.from({ length: 99 }, (_, i) => 1 + (i % 20))];
    const radii = relativeRadii(values);
    expect(radii[0]).toBe(1);
    const median = [...radii].sort((a, b) => a - b)[50];
    expect(median).toBeGreaterThan(0.5);
  });

  it("scales radii to cover part of the box and caps the largest", () => {
    const radii = scaleRadii(relativeRadii(Array.from({ length: 100 }, (_, i) => i + 1)), 1000, 600);
    const covered = radii.reduce((sum, r) => sum + Math.PI * r * r, 0) / (1000 * 600);
    expect(covered).toBeGreaterThan(0.4);
    expect(covered).toBeLessThan(0.6);
    const single = scaleRadii([1], 1000, 600);
    expect(single[0]).toBe(120);
    expect(scaleRadii([1], 0, 600)).toEqual([0]);
  });

  it("tints by the size of the move, capped at 1", () => {
    expect(moveStrength(0, "24h")).toBe(0);
    expect(moveStrength(-7.5, "24h")).toBeCloseTo(0.5);
    expect(moveStrength(80, "7d")).toBe(1);
  });

  it("shortens long symbols", () => {
    expect(bubbleLabel("BONK")).toBe("BONK");
    expect(bubbleLabel("$WIF")).toBe("WIF");
    expect(bubbleLabel("TRUMPWIFHAT")).toBe("TRUMPW…");
  });
});

describe("packBubbles", () => {
  const sizes = Array.from({ length: 150 }, (_, i) => ((i * 37) % 100) + 1);

  for (const [width, height] of [
    [1100, 620],
    [360, 460],
  ] as const) {
    it(`keeps ${sizes.length} bubbles apart and inside a ${width}×${height} box`, () => {
      const radii = scaleRadii(relativeRadii(sizes), width, height);
      const positions = packBubbles(radii, width, height);
      const bubbles = positions.map((p, i) => ({ ...p, r: radii[i] }));
      expect(overlaps(bubbles, 0.5)).toBeLessThanOrEqual(0);
      for (const b of bubbles) {
        expect(b.x - b.r).toBeGreaterThanOrEqual(0);
        expect(b.y - b.r).toBeGreaterThanOrEqual(0);
        expect(b.x + b.r).toBeLessThanOrEqual(width);
        expect(b.y + b.r).toBeLessThanOrEqual(height);
      }
    });
  }

  it("keeps 1,000 bubbles apart and inside the box", () => {
    const values = Array.from({ length: 1000 }, (_, i) => ((i * 37) % 100) + 1);
    const width = 1100;
    const height = fieldHeight(width, values.length);
    const radii = scaleRadii(relativeRadii(values), width, height);
    const bubbles = packBubbles(radii, width, height).map((p, i) => ({ ...p, r: radii[i] }));
    expect(overlaps(bubbles, 0.5)).toBeLessThanOrEqual(0);
    for (const b of bubbles) {
      expect(b.x - b.r).toBeGreaterThanOrEqual(-0.01);
      expect(b.y - b.r).toBeGreaterThanOrEqual(-0.01);
      expect(b.x + b.r).toBeLessThanOrEqual(width + 0.01);
      expect(b.y + b.r).toBeLessThanOrEqual(height + 0.01);
    }
  });

  it("gives the same positions for the same input", () => {
    const radii = scaleRadii(relativeRadii(sizes), 900, 500);
    expect(packBubbles(radii, 900, 500)).toEqual(packBubbles(radii, 900, 500));
  });

  it("handles empty input, one bubble and identical sizes", () => {
    expect(packBubbles([], 100, 100)).toEqual([]);
    const [only] = packBubbles([20], 200, 100);
    expect(only.x).toBeCloseTo(100);
    expect(only.y).toBeCloseTo(50);
    const same = packBubbles([10, 10, 10, 10], 200, 200);
    const bubbles = same.map((p) => ({ ...p, r: 10 }));
    expect(overlaps(bubbles, 0.5)).toBeLessThanOrEqual(0);
  });
});

describe("dataWindow", () => {
  it("returns the oldest and newest observation, skipping unreadable times", () => {
    expect(dataWindow([])).toBeNull();
    expect(
      dataWindow([
        { dataAsOf: "2026-12-14T13:35:00.000Z" },
        { dataAsOf: "not a time" },
        { dataAsOf: "2026-12-13T22:36:00.000Z" },
        { dataAsOf: "2026-12-14T09:00:00.000Z" },
      ]),
    ).toEqual({ oldest: "2026-12-13T22:36:00.000Z", newest: "2026-12-14T13:35:00.000Z" });
  });
});

describe("layoutBubbles", () => {
  it("lays out picked tokens with their move and value", () => {
    const others = Array.from({ length: 10 }, (_, i) => fake(`m${i}`, { change24h: 4 + i }));
    const tokens = [fake("big", { change24h: -20 }), fake("small", { change24h: 2 }), ...others];
    const bubbles = layoutBubbles(tokens, { period: "24h", sizeBy: "move" }, 600, 400);
    expect(bubbles.map((b) => b.token.id).slice(0, 2)).toEqual(["big", "small"]);
    expect(bubbles[0].change).toBe(-20);
    expect(bubbles[0].value).toBe(20);
    expect(bubbles[0].r).toBeGreaterThan(bubbles[1].r);
  });
});
