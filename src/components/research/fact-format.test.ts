import { describe, expect, it } from "vitest";
import { factChipText, formatAsOf, formatFactValue } from "@/components/research/fact-format";

describe("formatFactValue", () => {
  it("shows unknown for null values, never 0", () => {
    expect(formatFactValue({ id: "t1.holders", value: null, unit: "count" })).toBe("unknown");
    expect(formatFactValue({ id: "t1.price", value: null, unit: "usd" })).toBe("unknown");
  });

  it("formats prices with full precision and totals compactly, always in USD", () => {
    expect(formatFactValue({ id: "t1.price", value: 0.0000234, unit: "usd" })).toBe("$0.00002340");
    expect(formatFactValue({ id: "t1.price", value: 182.4, unit: "usd" })).toBe("$182.40");
    expect(formatFactValue({ id: "t1.marketCap", value: 1_250_000, unit: "usd" })).toBe("$1.25M");
    expect(formatFactValue({ id: "t1.liquidity", value: 412_800_000_000, unit: "usd" })).toBe("$412.8B");
  });

  it("signs changes but not shares", () => {
    expect(formatFactValue({ id: "t1.change24h", value: 12.34, unit: "pct" })).toBe("+12.34%");
    expect(formatFactValue({ id: "t1.change7d", value: -3.2, unit: "pct" })).toBe("−3.20%");
    expect(formatFactValue({ id: "t1.scoreCoverage", value: 85, unit: "pct" })).toBe("85%");
    expect(formatFactValue({ id: "t1.turnover", value: 41.5, unit: "pct" })).toBe("41.50%");
  });

  it("formats counts, days, scores and text", () => {
    expect(formatFactValue({ id: "t1.holders", value: 12_345, unit: "count" })).toBe("12.3K");
    expect(formatFactValue({ id: "t1.safetyFlags", value: 0, unit: "count" })).toBe("0");
    expect(formatFactValue({ id: "t1.poolAgeDays", value: 12, unit: "days" })).toBe("12d");
    expect(formatFactValue({ id: "t1.score", value: 67, unit: "score" })).toBe("67/100");
    expect(formatFactValue({ id: "t1.risk", value: "medium", unit: "text" })).toBe("medium");
  });

  it("builds chip text as label = value", () => {
    expect(factChipText({ id: "t1.holders", label: "ZETA holders", value: null, unit: "count" })).toBe("ZETA holders = unknown");
    expect(factChipText({ id: "t1.change24h", label: "ZETA 24h change", value: 5, unit: "pct" })).toBe("ZETA 24h change = +5.00%");
  });

  it("formats observation times in UTC, or a dash when unknown", () => {
    expect(formatAsOf("2026-12-08T10:00:00.000Z")).toBe("2026-12-08 10:00 UTC");
    expect(formatAsOf(null)).toBe("—");
  });
});
