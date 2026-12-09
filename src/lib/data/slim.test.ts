import { describe, expect, it } from "vitest";
import { forList, forOverview } from "@/lib/data/slim";
import { TOKENS } from "@/lib/mock/tokens";
import { DEFAULT_WEIGHTS, rescoreToken, scoreListToken } from "@/lib/score";
import type { ScoreWeights, Token } from "@/lib/types";

const CUSTOM: ScoreWeights = { volume: 10, momentum: 40, liquidity: 10, dataQuality: 20, marketCap: 20 };

/** A token with page-only detail, as a token page has it. */
const detailed: Token = {
  ...TOKENS[0],
  chart: { "7D": [{ date: "2026-12-01", marketCap: 1, volume: null }] },
};

describe("forList", () => {
  it("sends no score and no page-only detail", () => {
    const [slim] = forList([detailed]);
    expect(slim).not.toHaveProperty("score");
    expect(slim).not.toHaveProperty("chart");
    expect(slim).not.toHaveProperty("profile");
    expect(slim.scoredAt).toBe(detailed.score.scoredAt);
  });

  it("rebuilds exactly the server's score, with default and custom weights", () => {
    forList(TOKENS).forEach((slim, index) => {
      expect(scoreListToken(slim, DEFAULT_WEIGHTS).score).toEqual(TOKENS[index].score);
      expect(scoreListToken(slim, CUSTOM).score).toEqual(rescoreToken(TOKENS[index], CUSTOM).score);
    });
  });

  it("moves scoredAt into the score", () => {
    const [scored] = forList(TOKENS).map((slim) => scoreListToken(slim, DEFAULT_WEIGHTS));
    expect(scored).not.toHaveProperty("scoredAt");
    expect(scored.score.scoredAt).toBe(TOKENS[0].score.scoredAt);
  });
});

describe("forOverview", () => {
  it("sends only the summary fields the Overview shows", () => {
    const [slim] = forOverview([detailed]);
    expect(Object.keys(slim).sort()).toEqual(
      ["accent", "dataAsOf", "id", "image", "metrics", "name", "risk", "scoredAt", "sector", "slug", "source", "sparkline", "symbol", "verified"].sort(),
    );
  });

  it("rebuilds the same score as a full token", () => {
    forOverview(TOKENS).forEach((slim, index) => {
      expect(scoreListToken(slim, DEFAULT_WEIGHTS).score).toEqual(TOKENS[index].score);
      expect(scoreListToken(slim, CUSTOM).score).toEqual(rescoreToken(TOKENS[index], CUSTOM).score);
    });
  });

  it("is much smaller than the full list shape", () => {
    const overview = JSON.stringify(forOverview(TOKENS)).length;
    const list = JSON.stringify(forList(TOKENS)).length;
    const full = JSON.stringify(TOKENS).length;
    expect(overview).toBeLessThan(list);
    expect(overview).toBeLessThan(full * 0.6);
  });
});
