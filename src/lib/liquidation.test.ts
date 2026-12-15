import { describe, expect, it } from "vitest";
import { distancePct, liquidationPrice, liquidationProblem, parseDecimal, plainNumber } from "@/lib/liquidation";

describe("liquidationPrice", () => {
  it("puts a 10× long 9.5% below entry with the default 0.5% maintenance margin", () => {
    const estimate = liquidationPrice({ side: "long", entryUsd: 100, leverage: 10 });
    expect(estimate?.liquidationUsd).toBeCloseTo(90.5, 10);
    expect(estimate?.fromEntryPct).toBeCloseTo(-9.5, 10);
  });

  it("puts a 10× short 9.5% above entry", () => {
    const estimate = liquidationPrice({ side: "short", entryUsd: 100, leverage: 10 });
    expect(estimate?.liquidationUsd).toBeCloseTo(109.5, 10);
    expect(estimate?.fromEntryPct).toBeCloseTo(9.5, 10);
  });

  it("leaves a 100× position half a percent of room", () => {
    expect(liquidationPrice({ side: "long", entryUsd: 60, leverage: 100 })?.liquidationUsd).toBeCloseTo(59.7, 10);
    expect(liquidationPrice({ side: "short", entryUsd: 60, leverage: 100 })?.liquidationUsd).toBeCloseTo(60.3, 10);
  });

  it("uses the maintenance margin given", () => {
    expect(liquidationPrice({ side: "long", entryUsd: 100, leverage: 5, maintenance: 0.01 })?.liquidationUsd).toBeCloseTo(81, 10);
    expect(liquidationPrice({ side: "long", entryUsd: 100, leverage: 5, maintenance: 0 })?.liquidationUsd).toBeCloseTo(80, 10);
  });

  it("works for micro prices", () => {
    expect(liquidationPrice({ side: "long", entryUsd: 0.00000412, leverage: 20 })?.liquidationUsd).toBeCloseTo(0.00000412 * 0.955, 18);
  });

  it("puts an unleveraged long near zero and a 1× short at about double", () => {
    expect(liquidationPrice({ side: "long", entryUsd: 100, leverage: 1 })?.liquidationUsd).toBeCloseTo(0.5, 10);
    expect(liquidationPrice({ side: "short", entryUsd: 100, leverage: 1 })?.liquidationUsd).toBeCloseTo(199.5, 10);
  });

  it("gives nothing when the margin cannot cover the maintenance requirement", () => {
    expect(liquidationPrice({ side: "long", entryUsd: 100, leverage: 100, maintenance: 0.01 })).toBeNull();
    expect(liquidationPrice({ side: "short", entryUsd: 100, leverage: 50, maintenance: 0.05 })).toBeNull();
  });

  it("gives nothing for inputs it cannot use", () => {
    for (const entryUsd of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(liquidationPrice({ side: "long", entryUsd, leverage: 10 })).toBeNull();
    }
    for (const leverage of [0, 0.5, 126, Number.NaN]) {
      expect(liquidationPrice({ side: "long", entryUsd: 100, leverage })).toBeNull();
    }
    for (const maintenance of [-0.01, 0.11, Number.NaN]) {
      expect(liquidationPrice({ side: "long", entryUsd: 100, leverage: 2, maintenance })).toBeNull();
    }
  });
});

describe("distancePct", () => {
  it("gives the signed change in percent", () => {
    expect(distancePct(100, 90.5)).toBeCloseTo(-9.5, 10);
    expect(distancePct(50, 60)).toBeCloseTo(20, 10);
  });

  it("gives nothing without a usable starting price", () => {
    expect(distancePct(null, 10)).toBeNull();
    expect(distancePct(0, 10)).toBeNull();
    expect(distancePct(10, Number.NaN)).toBeNull();
  });
});

describe("liquidationProblem", () => {
  it("names what is wrong", () => {
    expect(liquidationProblem({ side: "long", entryUsd: 0, leverage: 10 })).toBe("entry");
    expect(liquidationProblem({ side: "long", entryUsd: 10, leverage: 200 })).toBe("leverage");
    expect(liquidationProblem({ side: "long", entryUsd: 10, leverage: 10, maintenance: 0.2 })).toBe("maintenance");
    expect(liquidationProblem({ side: "short", entryUsd: 10, leverage: 125, maintenance: 0.01 })).toBe("instant");
    expect(liquidationProblem({ side: "short", entryUsd: 10, leverage: 125 })).toBeNull();
  });
});

describe("parseDecimal", () => {
  it("reads what visitors type", () => {
    expect(parseDecimal("12.5")).toBe(12.5);
    expect(parseDecimal(" 0,5 ")).toBe(0.5);
    expect(parseDecimal("1,234.5")).toBe(1234.5);
    expect(parseDecimal(".25")).toBe(0.25);
    expect(parseDecimal("4.12e-7")).toBe(4.12e-7);
    expect(parseDecimal("10")).toBe(10);
  });

  it("gives nothing for text that is not a number", () => {
    for (const text of ["", "  ", "abc", "1.2.3", "10x", "$5", "Infinity", "NaN"]) expect(parseDecimal(text)).toBeNull();
  });
});

describe("plainNumber", () => {
  it("keeps six significant digits without exponents", () => {
    expect(plainNumber(60.123456)).toBe("60.1235");
    expect(plainNumber(4.12e-7)).toBe("0.000000412");
    expect(plainNumber(123456.789)).toBe("123457");
    expect(plainNumber(Number.NaN)).toBe("");
  });
});
