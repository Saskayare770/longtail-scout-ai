import { describe, expect, it } from "vitest";
import { computeScore, FACTOR_WEIGHTS, gradeFor, riskForScore, riskLabel } from "@/lib/score";
import type { ScoreFactorKey, TokenMetrics } from "@/lib/types";

/** A mid-range token: deep-ish pool, 5k holders, modest volume, one flag. */
const BASE: TokenMetrics = {
  price: 0.42,
  change1h: 0.4,
  change24h: 6,
  change7d: 12,
  marketCap: 20_000_000,
  volume24h: 1_600_000,
  liquidity: 900_000,
  holders: 5_000,
  ageDays: 200,
  socialVelocity: 60,
  safetyFlags: 1,
  turnover: 0.08,
};

function metrics(patch: Partial<TokenMetrics> = {}): TokenMetrics {
  return { ...BASE, ...patch };
}

function factor(breakdown: ReturnType<typeof computeScore>, key: ScoreFactorKey) {
  const found = breakdown.factors.find((item) => item.key === key);
  if (!found) throw new Error(`missing factor ${key}`);
  return found;
}

describe("computeScore · structure", () => {
  it("returns all six factors in a stable order with fixed weights", () => {
    const result = computeScore(BASE);
    expect(result.factors.map((item) => item.key)).toEqual([
      "liquidity",
      "holders",
      "momentum",
      "maturity",
      "social",
      "safety",
    ]);
    for (const item of result.factors) {
      expect(item.weight).toBe(FACTOR_WEIGHTS[item.key]);
    }
  });

  it("weights sum to 100", () => {
    const total = Object.values(FACTOR_WEIGHTS).reduce((acc, value) => acc + value, 0);
    expect(total).toBe(100);
  });

  it("keeps every factor value inside 0–100", () => {
    const extreme = metrics({
      liquidity: 1e12,
      holders: 10_000_000,
      volume24h: 1e12,
      turnover: 500,
      change24h: 4_000,
      ageDays: 100_000,
      socialVelocity: 100,
      safetyFlags: 0,
    });
    for (const item of computeScore(extreme).factors) {
      expect(item.value).toBeGreaterThanOrEqual(0);
      expect(item.value).toBeLessThanOrEqual(100);
    }
  });

  it("clamps negative and absurd inputs instead of producing NaN", () => {
    const weird = metrics({
      liquidity: -1,
      holders: 0,
      volume24h: -50,
      turnover: -2,
      ageDays: 0,
      socialVelocity: 500,
      safetyFlags: 9,
    });
    const result = computeScore(weird);
    expect(Number.isFinite(result.total)).toBe(true);
    expect(result.total).toBeGreaterThanOrEqual(0);
    expect(result.total).toBeLessThanOrEqual(100);
    for (const item of result.factors) {
      expect(Number.isNaN(item.value)).toBe(false);
      expect(item.value).toBeGreaterThanOrEqual(0);
      expect(item.value).toBeLessThanOrEqual(100);
    }
  });

  it("contribution equals value × weight / 100, rounded to one decimal", () => {
    for (const item of computeScore(BASE).factors) {
      const exact = (item.value * item.weight) / 100;
      expect(item.contribution).toBe(Math.round(exact * 10) / 10);
      // One decimal place, never float noise like 23.700000000000003.
      expect(item.contribution).toBe(Math.round(item.contribution * 10) / 10);
    }
  });

  it("total equals the rounded sum of contributions", () => {
    const result = computeScore(BASE);
    const summed = result.factors.reduce((acc, item) => acc + item.contribution, 0);
    expect(result.total).toBe(Math.round(summed));
  });
});

describe("computeScore · factor behaviour", () => {
  it("rewards deeper liquidity", () => {
    const thin = factor(computeScore(metrics({ liquidity: 120_000 })), "liquidity").value;
    const deep = factor(computeScore(metrics({ liquidity: 9_000_000 })), "liquidity").value;
    expect(deep).toBeGreaterThan(thin);
  });

  it("rewards more holders", () => {
    const few = factor(computeScore(metrics({ holders: 400 })), "holders").value;
    const many = factor(computeScore(metrics({ holders: 40_000 })), "holders").value;
    expect(many).toBeGreaterThan(few);
  });

  it("rewards longer survival", () => {
    const young = factor(computeScore(metrics({ ageDays: 5 })), "maturity").value;
    const old = factor(computeScore(metrics({ ageDays: 500 })), "maturity").value;
    expect(old).toBeGreaterThan(young);
  });

  it("penalises every open safety flag", () => {
    const clean = factor(computeScore(metrics({ safetyFlags: 0 })), "safety").value;
    const one = factor(computeScore(metrics({ safetyFlags: 1 })), "safety").value;
    const three = factor(computeScore(metrics({ safetyFlags: 3 })), "safety").value;
    expect(clean).toBeGreaterThan(one);
    expect(one).toBeGreaterThan(three);
    expect(three).toBeGreaterThanOrEqual(0);
  });

  it("passes social velocity through untouched", () => {
    expect(factor(computeScore(metrics({ socialVelocity: 73 })), "social").value).toBe(73);
  });

  it("scores upward momentum above a comparable sell-off", () => {
    const up = factor(computeScore(metrics({ change24h: 30, turnover: 0.4 })), "momentum").value;
    const down = factor(computeScore(metrics({ change24h: -30, turnover: 0.4 })), "momentum").value;
    expect(up).toBeGreaterThan(down);
  });

  it("produces a materially lower total for a weak long-tail token", () => {
    const weak = computeScore(
      metrics({
        liquidity: 90_000,
        holders: 300,
        turnover: 0.9,
        change24h: -25,
        ageDays: 4,
        socialVelocity: 12,
        safetyFlags: 3,
      }),
    );
    const strong = computeScore(
      metrics({
        liquidity: 12_000_000,
        holders: 60_000,
        turnover: 0.3,
        change24h: 18,
        ageDays: 900,
        socialVelocity: 85,
        safetyFlags: 0,
      }),
    );
    expect(strong.total).toBeGreaterThan(weak.total);
    expect(strong.total - weak.total).toBeGreaterThan(30);
  });
});

describe("computeScore · determinism", () => {
  it("is pure — same input, same output", () => {
    expect(computeScore(BASE)).toEqual(computeScore(BASE));
  });

  it("does not mutate the input metrics", () => {
    const input = metrics();
    const snapshot = { ...input };
    computeScore(input);
    expect(input).toEqual(snapshot);
  });
});

describe("gradeFor", () => {
  it.each([
    [100, "A"],
    [80, "A"],
    [79, "B"],
    [65, "B"],
    [64, "C"],
    [45, "C"],
    [44, "D"],
    [0, "D"],
  ] as const)("maps %i to grade %s", (score, grade) => {
    expect(gradeFor(score)).toBe(grade);
  });

  it("agrees with the grade on a computed breakdown", () => {
    const result = computeScore(BASE);
    expect(result.grade).toBe(gradeFor(result.total));
  });
});

describe("riskForScore", () => {
  it("flags three or more safety issues as high risk", () => {
    expect(riskForScore(95, 3)).toBe("high");
  });

  it("flags a score below 40 as high risk regardless of flags", () => {
    expect(riskForScore(39, 0)).toBe("high");
  });

  it("treats a single flag or a middling score as medium risk", () => {
    expect(riskForScore(90, 1)).toBe("medium");
    expect(riskForScore(59, 0)).toBe("medium");
  });

  it("only clears a token with no flags and a score of 60+", () => {
    expect(riskForScore(60, 0)).toBe("low");
    expect(riskForScore(88, 0)).toBe("low");
  });

  it("labels every level", () => {
    expect(riskLabel("low")).toBe("Low risk");
    expect(riskLabel("medium")).toBe("Medium risk");
    expect(riskLabel("high")).toBe("High risk");
  });
});

describe("headline", () => {
  it("blames contract warnings when two or more are open", () => {
    expect(computeScore(metrics({ safetyFlags: 2 })).headline).toMatch(/contract warnings/i);
  });

  it("praises broad strength for a high score", () => {
    const headline = computeScore(
      metrics({
        liquidity: 20_000_000,
        holders: 80_000,
        turnover: 0.25,
        change24h: 20,
        ageDays: 1_000,
        socialVelocity: 90,
        safetyFlags: 0,
      }),
    ).headline;
    expect(headline).toMatch(/broad strength/i);
  });

  it("always returns a non-empty sentence", () => {
    expect(computeScore(BASE).headline.length).toBeGreaterThan(10);
  });
});
