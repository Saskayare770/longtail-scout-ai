import { describe, expect, it } from "vitest";
import {
  averageScore,
  computeScore,
  DEFAULT_WEIGHTS,
  FACTOR_ORDER,
  gradeFor,
  isDefaultWeights,
  MIN_COVERAGE,
  rescoreToken,
  resolveWeights,
  riskFor,
  riskLabel,
  scoreSortValue,
  validateWeights,
  type ScoreInput,
} from "@/lib/score";
import { TOKENS } from "@/lib/mock/tokens";
import type { ScoreBreakdown, ScoreFactorKey, ScoreWeights } from "@/lib/types";

const NOW = "2026-12-06T14:32:00.000Z";

/** A healthy mid-cap long-tail token with every input present and fresh data. */
const BASE: Required<ScoreInput> = {
  price: 0.42,
  change1h: 0.4,
  change24h: 6,
  change7d: 12,
  marketCap: 20_000_000,
  volume24h: 1_600_000,
  liquidity: 900_000,
};

function score(patch: Partial<ScoreInput> = {}, options: Partial<Parameters<typeof computeScore>[1]> = {}) {
  return computeScore({ ...BASE, ...patch }, { now: NOW, asOf: NOW, ...options });
}

function factor(breakdown: ScoreBreakdown, key: ScoreFactorKey) {
  const found = breakdown.factors.find((item) => item.key === key);
  if (!found) throw new Error(`missing factor ${key}`);
  return found;
}

function minutesBefore(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) - minutes * 60_000).toISOString();
}

describe("weights", () => {
  it("defaults to volume 30, momentum 20, liquidity 20, data quality 15, market cap 15", () => {
    expect(DEFAULT_WEIGHTS).toEqual({ volume: 30, momentum: 20, liquidity: 20, dataQuality: 15, marketCap: 15 });
    expect(validateWeights(DEFAULT_WEIGHTS)).toEqual({ valid: true, total: 100, errors: [] });
  });

  it("rejects a set that does not add up to 100", () => {
    const result = validateWeights({ ...DEFAULT_WEIGHTS, volume: 35 });
    expect(result.valid).toBe(false);
    expect(result.total).toBe(105);
    expect(result.errors.join(" ")).toMatch(/add up to 100%.*105%/);
  });

  it("rejects negative, out-of-range and non-numeric weights", () => {
    expect(validateWeights({ ...DEFAULT_WEIGHTS, volume: -10, momentum: 60 }).valid).toBe(false);
    expect(validateWeights({ ...DEFAULT_WEIGHTS, volume: 130 }).valid).toBe(false);
    expect(validateWeights({ ...DEFAULT_WEIGHTS, volume: Number.NaN }).valid).toBe(false);
    expect(validateWeights({ ...DEFAULT_WEIGHTS, volume: "30" }).valid).toBe(false);
  });

  it("rejects missing and unknown factors", () => {
    const { marketCap: _omit, ...missing } = DEFAULT_WEIGHTS;
    void _omit;
    expect(validateWeights(missing).valid).toBe(false);
    expect(validateWeights({ ...DEFAULT_WEIGHTS, social: 0 }).errors.join(" ")).toMatch(/Unknown factor/);
    expect(validateWeights(null).valid).toBe(false);
  });

  it("accepts a custom set that adds up to 100, including zero weights", () => {
    expect(validateWeights({ volume: 50, momentum: 0, liquidity: 25, dataQuality: 25, marketCap: 0 }).valid).toBe(true);
  });

  it("resolveWeights falls back to the defaults for anything invalid", () => {
    expect(resolveWeights(undefined)).toEqual(DEFAULT_WEIGHTS);
    expect(resolveWeights({ ...DEFAULT_WEIGHTS, volume: 99 })).toEqual(DEFAULT_WEIGHTS);
    const custom = { volume: 40, momentum: 20, liquidity: 20, dataQuality: 10, marketCap: 10 };
    expect(resolveWeights({ ...custom })).toEqual(custom);
  });

  it("computeScore refuses invalid weights instead of silently renormalising", () => {
    expect(() => score({}, { weights: { ...DEFAULT_WEIGHTS, volume: 10 } })).toThrow(RangeError);
  });

  it("isDefaultWeights recognises the default set only", () => {
    expect(isDefaultWeights({ ...DEFAULT_WEIGHTS })).toBe(true);
    expect(isDefaultWeights({ ...DEFAULT_WEIGHTS, volume: 25, marketCap: 20 })).toBe(false);
  });
});

describe("computeScore · structure", () => {
  it("returns the five factors in a stable order with their weights", () => {
    const result = score();
    expect(result.factors.map((item) => item.key)).toEqual([...FACTOR_ORDER]);
    expect(result.factors.map((item) => item.weight)).toEqual([30, 20, 20, 15, 15]);
  });

  it("keeps every factor value inside 0–100", () => {
    const extremes: Partial<ScoreInput>[] = [
      { volume24h: 0, liquidity: 0, change24h: -99, change7d: -99, change1h: -50 },
      { volume24h: 9e12, liquidity: 9e12, marketCap: 9e13, change24h: 5_000, change7d: 9_000, change1h: 900 },
      { marketCap: 1 },
    ];
    for (const patch of extremes) {
      for (const item of score(patch).factors) {
        expect(item.value).not.toBeNull();
        expect(item.value as number).toBeGreaterThanOrEqual(0);
        expect(item.value as number).toBeLessThanOrEqual(100);
      }
    }
  });

  it("contributions add up to the total", () => {
    const result = score();
    const sum = result.factors.reduce((acc, item) => acc + item.contribution, 0);
    expect(result.total).toBe(Math.round(sum));
  });

  it("explains every factor with the inputs it used", () => {
    const result = score();
    expect(factor(result, "volume").reason).toMatch(/\$1\.6M traded in 24h · 8\.0% of market cap/);
    expect(factor(result, "momentum").reason).toMatch(/\+0\.4% 1h · \+6\.0% 24h · \+12\.0% 7d/);
    expect(factor(result, "liquidity").reason).toMatch(/\$900K pool depth · 4\.5% of market cap/);
    expect(factor(result, "dataQuality").reason).toMatch(/7 of 7 core inputs present/);
    expect(factor(result, "marketCap").reason).toMatch(/inside the \$5M–\$150M long-tail band/);
    expect(result.headline.length).toBeGreaterThan(10);
  });

  it("records the scan time and the data time", () => {
    const result = score({}, { asOf: minutesBefore(NOW, 3) });
    expect(result.scoredAt).toBe(NOW);
    expect(result.dataAsOf).toBe(minutesBefore(NOW, 3));
  });

  it("needs a valid scan time", () => {
    expect(() => computeScore(BASE, { now: "not a date" })).toThrow(RangeError);
  });

  it("is pure — same input, same output, input untouched", () => {
    const input = { ...BASE };
    expect(computeScore(input, { now: NOW, asOf: NOW })).toEqual(computeScore(input, { now: NOW, asOf: NOW }));
    expect(input).toEqual(BASE);
  });
});

describe("computeScore · factor behaviour", () => {
  it("rewards more volume and higher turnover", () => {
    expect(factor(score({ volume24h: 8_000_000 }), "volume").value).toBeGreaterThan(
      factor(score({ volume24h: 200_000 }), "volume").value as number,
    );
  });

  it("scores gains above 50, losses below, flat at 50", () => {
    expect(factor(score({ change1h: 2, change24h: 20, change7d: 40 }), "momentum").value).toBeGreaterThan(50);
    expect(factor(score({ change1h: -2, change24h: -20, change7d: -40 }), "momentum").value).toBeLessThan(50);
    expect(factor(score({ change1h: 0, change24h: 0, change7d: 0 }), "momentum").value).toBe(50);
  });

  it("rewards deeper pools and a healthier liquidity-to-cap ratio", () => {
    expect(factor(score({ liquidity: 1_800_000 }), "liquidity").value).toBeGreaterThan(
      factor(score({ liquidity: 60_000 }), "liquidity").value as number,
    );
  });

  it("gives full market-cap marks inside the band and tapers outside it", () => {
    expect(factor(score({ marketCap: 40_000_000 }), "marketCap").value).toBe(100);
    expect(factor(score({ marketCap: 600_000 }), "marketCap").value).toBeLessThan(100);
    expect(factor(score({ marketCap: 3_000_000_000 }), "marketCap").value).toBeLessThan(100);
    expect(factor(score({ marketCap: 3_000_000_000 }), "marketCap").reason).toMatch(/above/);
    expect(factor(score({ marketCap: 600_000 }), "marketCap").reason).toMatch(/below/);
  });

  it("lowers data quality as the data ages and flags stale data", () => {
    const fresh = score({}, { asOf: minutesBefore(NOW, 2) });
    const old = score({}, { asOf: minutesBefore(NOW, 45) });
    const stale = score({}, { asOf: minutesBefore(NOW, 180) });
    expect(factor(fresh, "dataQuality").value).toBe(100);
    expect(factor(old, "dataQuality").value).toBeLessThan(100);
    expect(factor(stale, "dataQuality").value).toBeLessThan(factor(old, "dataQuality").value as number);
    expect(fresh.stale).toBe(false);
    expect(stale.stale).toBe(true);
    expect(stale.headline).toMatch(/stale/);
  });

  it("treats an unknown update time as uncertain, not fresh", () => {
    const unknown = score({}, { asOf: null });
    expect(factor(unknown, "dataQuality").value).toBe(50);
    expect(factor(unknown, "dataQuality").reason).toMatch(/update time unknown/);
    expect(unknown.dataAsOf).toBeNull();
  });

  it("produces a lower total for a thin, falling micro cap than for a healthy mid cap", () => {
    const weak = score({
      marketCap: 400_000,
      volume24h: 15_000,
      liquidity: 12_000,
      change1h: -3,
      change24h: -18,
      change7d: -35,
    });
    expect(weak.total as number).toBeLessThan(score().total as number);
    expect(weak.grade).toBe("D");
  });
});

describe("computeScore · missing data", () => {
  it("never treats missing data as a verified zero", () => {
    const missingVolume = score({ volume24h: null });
    const zeroVolume = score({ volume24h: 0 });
    expect(factor(missingVolume, "volume").value).toBeNull();
    expect(factor(zeroVolume, "volume").value).toBe(0);
    // Leaving the factor out must not drag the total down the way a real zero does.
    expect(missingVolume.total as number).toBeGreaterThan(zeroVolume.total as number);
  });

  it("rescales over available factors and reports coverage", () => {
    const result = score({ volume24h: undefined });
    expect(result.status).toBe("partial");
    expect(result.coverage).toBe(70);
    expect(factor(result, "volume").contribution).toBe(0);
    const sum = result.factors.reduce((acc, item) => acc + item.contribution, 0);
    expect(result.total).toBe(Math.round(sum));
    expect(result.headline).toMatch(/70% of the model.*volume activity unavailable/);
  });

  it("counts NaN, Infinity and impossible values as missing", () => {
    expect(factor(score({ volume24h: Number.NaN }), "volume").value).toBeNull();
    expect(factor(score({ liquidity: Number.POSITIVE_INFINITY }), "liquidity").value).toBeNull();
    expect(factor(score({ liquidity: -5 }), "liquidity").value).toBeNull();
    expect(factor(score({ marketCap: 0 }), "marketCap").value).toBeNull();
  });

  it("scores momentum from the windows that exist", () => {
    const result = score({ change1h: null, change7d: null });
    expect(factor(result, "momentum").value).not.toBeNull();
    expect(factor(result, "momentum").reason).toMatch(/1h n\/a.*7d n\/a/);
    expect(factor(score({ change1h: null, change24h: null, change7d: null }), "momentum").value).toBeNull();
  });

  it("still scores volume and liquidity depth when market cap is missing", () => {
    const result = score({ marketCap: null });
    expect(factor(result, "volume").value).not.toBeNull();
    expect(factor(result, "volume").reason).toMatch(/turnover is not scored/);
    expect(factor(result, "liquidity").reason).toMatch(/depth ratio is not scored/);
    expect(factor(result, "marketCap").value).toBeNull();
  });

  it("refuses to score when less than the minimum coverage has data", () => {
    const result = score({ volume24h: null, liquidity: null });
    expect(result.coverage).toBeLessThan(MIN_COVERAGE);
    expect(result.status).toBe("insufficient");
    expect(result.total).toBeNull();
    expect(result.grade).toBeNull();
    expect(result.factors.every((item) => item.contribution === 0)).toBe(true);
    expect(result.headline).toMatch(/Not enough data to score/);
  });

  it("lowers data quality when inputs are missing", () => {
    expect(factor(score({ change1h: null }), "dataQuality").value).toBeLessThan(
      factor(score(), "dataQuality").value as number,
    );
  });
});

describe("custom weights", () => {
  const volumeHeavy: ScoreWeights = { volume: 60, momentum: 10, liquidity: 10, dataQuality: 10, marketCap: 10 };

  it("changes the total and reports the weights used", () => {
    const busy = { volume24h: 9_000_000 };
    const defaults = score(busy);
    const custom = score(busy, { weights: volumeHeavy });
    expect(custom.weights).toEqual(volumeHeavy);
    expect(custom.total).not.toBe(defaults.total);
  });

  it("leaves a zero-weight factor out of coverage", () => {
    const weights: ScoreWeights = { volume: 40, momentum: 20, liquidity: 25, dataQuality: 15, marketCap: 0 };
    const result = score({ marketCap: null }, { weights });
    expect(result.coverage).toBe(100);
    expect(result.status).toBe("complete");
  });

  it("rescoreToken keeps the scan and data times", () => {
    const token = TOKENS[0];
    const rescored = rescoreToken(token, volumeHeavy);
    expect(rescored.score.weights).toEqual(volumeHeavy);
    expect(rescored.score.scoredAt).toBe(token.score.scoredAt);
    expect(rescored.score.dataAsOf).toBe(token.score.dataAsOf);
    expect(rescored.metrics).toBe(token.metrics);
  });
});

describe("helpers", () => {
  it("gradeFor maps the thresholds", () => {
    expect(gradeFor(80)).toBe("A");
    expect(gradeFor(79)).toBe("B");
    expect(gradeFor(65)).toBe("B");
    expect(gradeFor(64)).toBe("C");
    expect(gradeFor(45)).toBe("C");
    expect(gradeFor(44)).toBe("D");
  });

  it("scoreSortValue puts unscored tokens last", () => {
    const unscored = score({ volume24h: null, liquidity: null });
    expect(scoreSortValue(unscored)).toBeLessThan(scoreSortValue(score({ volume24h: 0, liquidity: 0 })));
  });

  it("averageScore ignores unscored tokens", () => {
    const a = { score: score() };
    const b = { score: score({ volume24h: null, liquidity: null }) };
    expect(averageScore([a, b])).toBe(a.score.total);
    expect(averageScore([b])).toBeNull();
    expect(averageScore([])).toBeNull();
  });
});

describe("riskFor · separate from the score", () => {
  it("comes only from open flags", () => {
    expect(riskFor(0)).toBe("low");
    expect(riskFor(1)).toBe("medium");
    expect(riskFor(2)).toBe("medium");
    expect(riskFor(3)).toBe("high");
  });

  it("never reports low risk while checks are unconfirmed", () => {
    expect(riskFor(0, 1)).toBe("medium");
    expect(riskFor(0, 4)).toBe("medium");
    expect(riskFor(3, 2)).toBe("high");
  });

  it("labels every level", () => {
    expect(riskLabel("low")).toBe("Low risk");
    expect(riskLabel("medium")).toBe("Medium risk");
    expect(riskLabel("high")).toBe("High risk");
  });

  it("mock tokens carry flag-based risk regardless of their score", () => {
    for (const token of TOKENS) expect(token.risk).toBe(riskFor(token.metrics.safetyFlags));
  });
});

describe("mock dataset", () => {
  it("scores every token completely with default weights at MOCK_NOW", () => {
    for (const token of TOKENS) {
      expect(token.score.status).toBe("complete");
      expect(token.score.coverage).toBe(100);
      expect(token.score.total).not.toBeNull();
      expect(token.score.stale).toBe(false);
      expect(isDefaultWeights(token.score.weights)).toBe(true);
    }
  });

  it("spreads tokens across more than one grade", () => {
    expect(new Set(TOKENS.map((token) => token.score.grade)).size).toBeGreaterThan(1);
  });
});

describe("computeScore · without explanations (server list builds)", () => {
  const cases: Array<Partial<ScoreInput>> = [
    {},
    { volume24h: null },
    { change1h: null, change24h: null },
    { change7d: -40, change24h: -12 },
    { marketCap: 900_000_000, liquidity: 20_000 },
    { marketCap: null, liquidity: null, volume24h: null },
  ];

  it("gives the same numbers, grade and status, with the written reasons left empty", () => {
    for (const patch of cases) {
      for (const asOf of [NOW, minutesBefore(NOW, 90)]) {
        const full = score(patch, { asOf });
        const bare = score(patch, { asOf, explain: false });
        expect(bare.headline).toBe("");
        expect(bare.factors.every((item) => item.reason === "")).toBe(true);
        expect({
          ...bare,
          headline: full.headline,
          factors: bare.factors.map((item, index) => ({ ...item, reason: full.factors[index].reason })),
        }).toEqual(full);
      }
    }
  });

  it("explains by default", () => {
    const full = score();
    expect(full.headline).not.toBe("");
    expect(full.factors.every((item) => item.reason !== "")).toBe(true);
  });
});
