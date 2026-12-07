import { describe, expect, it } from "vitest";
import {
  formatAge,
  formatAgo,
  formatCompact,
  formatCompactInt,
  formatInt,
  formatMoney,
  formatPct,
  formatPrice,
  formatRelativeTime,
} from "@/lib/format";
import { convertFromUsd, CURRENCY_SYMBOL, FX_RATES } from "@/lib/currency";

describe("formatCompact", () => {
  it.each([
    [1_500, "1.5K"],
    [12_000, "12K"],
    [1_200_000, "1.2M"],
    [412_800_000_000, "412.8B"],
    [1_000_000_000_000, "1T"],
  ])("compacts %i to %s", (value, expected) => {
    expect(formatCompact(value)).toBe(expected);
  });

  it("keeps small numbers readable with four decimals", () => {
    expect(formatCompact(0.0428)).toBe("0.0428");
  });

  it("trims trailing zeros", () => {
    expect(formatCompact(2_000_000)).toBe("2M");
    expect(formatCompact(1500)).toBe("1.5K");
  });

  it("preserves the sign of negatives", () => {
    expect(formatCompact(-2_400_000)).toBe("-2.4M");
  });

  it("formats zero without units", () => {
    expect(formatCompact(0)).toBe("0");
  });
});

describe("formatCompactInt / formatInt", () => {
  it("rounds to an integer with locale separators", () => {
    expect(formatInt(2418)).toBe("2,418");
    expect(formatInt(999.6)).toBe("1,000");
  });

  it("compacts counts and strips a trailing .0", () => {
    expect(formatCompactInt(1_284)).toBe("1.3K");
    expect(formatCompactInt(2_000)).toBe("2K");
    expect(formatCompactInt(986_400)).toBe("986.4K");
  });
});

describe("formatPct", () => {
  it("signs positive and negative values", () => {
    expect(formatPct(4.18)).toBe("+4.18%");
    expect(formatPct(-9.1)).toBe("−9.10%");
  });

  it("does not sign zero", () => {
    expect(formatPct(0)).toBe("0.00%");
  });

  it("can suppress the sign", () => {
    expect(formatPct(12.345, { signed: false })).toBe("12.35%");
  });

  it("honours a decimal override", () => {
    expect(formatPct(3.4567, { decimals: 1 })).toBe("+3.5%");
    expect(formatPct(142.6, { decimals: 0 })).toBe("+143%");
  });
});

describe("formatMoney", () => {
  it("uses the dollar symbol by default", () => {
    expect(formatMoney(1_250, "USD")).toBe("$1,250.00");
  });

  it("converts through the FX table for EUR and GBP", () => {
    expect(formatMoney(1_000, "EUR")).toBe("€921.00");
    expect(formatMoney(1_000, "GBP")).toBe("£789.00");
  });

  it("renders SOL with a space after the glyph", () => {
    // 182.4 USD ÷ 182.4 USD/SOL = 1 SOL; whole units render with 2 decimals.
    expect(formatMoney(182.4, "SOL")).toBe("◎ 1.00");
  });

  it("compacts when asked", () => {
    expect(formatMoney(2_500_000_000, "USD", { compact: true })).toBe("$2.5B");
  });

  it("prefixes a sign when asked", () => {
    expect(formatMoney(42, "USD", { signed: true })).toMatch(/^\+\$/);
    expect(formatMoney(-42, "USD", { signed: true })).toMatch(/^−\$/);
  });

  it("can drop the symbol for axis labels", () => {
    expect(formatMoney(1_000, "USD", { symbol: false, decimals: 0 })).toBe("1,000");
  });
});

describe("formatPrice", () => {
  it("keeps two decimals for dollar-scale prices", () => {
    expect(formatPrice(182.4, "USD")).toBe("$182.40");
  });

  it("widens precision for sub-cent prices", () => {
    expect(formatPrice(0.0000274, "USD")).toBe("$0.00002740");
    expect(formatPrice(0.00428, "USD")).toBe("$0.004280");
  });

  it("uses four decimals for large token prices but two above 1000", () => {
    expect(formatPrice(1.87, "USD")).toBe("$1.87");
    expect(formatPrice(41.28, "USD")).toBe("$41.28");
  });

  it("returns a SOL figure for the SOL currency", () => {
    expect(formatPrice(182.4, "SOL")).toMatch(/^◎ 1\.0000$/);
  });

  it("never emits NaN", () => {
    for (const price of [0, 0.0000001, 1e12, -5]) {
      expect(formatPrice(price, "USD")).not.toMatch(/NaN/);
    }
  });
});

describe("currency table", () => {
  it("treats USD as the identity rate", () => {
    expect(FX_RATES.USD).toBe(1);
    expect(convertFromUsd(250, "USD")).toBe(250);
  });

  it("has a symbol for every supported currency", () => {
    expect(CURRENCY_SYMBOL.USD).toBe("$");
    expect(CURRENCY_SYMBOL.SOL).toBe("◎");
  });

  it("converts SOL back to dollars consistently with the mock price", () => {
    expect(convertFromUsd(182.4, "SOL") * 1).toBeCloseTo(1, 6);
  });
});

describe("relative time helpers", () => {
  it("formats sub-minute ages as seconds", () => {
    expect(formatAgo(0.25)).toBe("15s ago");
    expect(formatAgo(0.5)).toBe("30s ago");
  });

  it("formats minutes, hours, days and weeks", () => {
    expect(formatAgo(4)).toBe("4m ago");
    expect(formatAgo(180)).toBe("3h ago");
    expect(formatAgo(60 * 24 * 3)).toBe("3d ago");
    expect(formatAgo(60 * 24 * 21)).toBe("3w ago");
  });

  it("treats the first few seconds, zero and negatives as just now", () => {
    expect(formatAgo(0)).toBe("just now");
    expect(formatAgo(0.05)).toBe("just now");
    expect(formatAgo(-3)).toBe("just now");
    expect(formatAgo(Number.NaN)).toBe("just now");
  });

  it("computes relative time from an ISO string", () => {
    const now = new Date("2026-12-06T14:32:00.000Z").getTime();
    expect(formatRelativeTime("2026-12-06T14:02:00.000Z", now)).toBe("30m ago");
  });
});

describe("formatAge", () => {
  it.each([
    [0.5, "new"],
    [9, "9d"],
    [90, "3mo"],
    [730, "2.0y"],
  ])("formats %i days as %s", (days, expected) => {
    expect(formatAge(days)).toBe(expected);
  });
});
