import { afterEach, describe, expect, it } from "vitest";
import { convertFromUsd, convertToUsd, currentFx, FX_RATES, fxRate, setFxRates, type FxTable } from "@/lib/currency";
import { formatMoney } from "@/lib/format";

// Invented numbers, not real market rates.
const LIVE: FxTable = {
  rates: { USD: 1, EUR: 0.8, GBP: 0.7, SOL: 1 / 250 },
  asOf: "2026-12-08T10:00:00.000Z",
  live: true,
};

afterEach(() => setFxRates(null));

describe("currency conversion", () => {
  it("uses the fixed table until live rates are set", () => {
    expect(currentFx()).toEqual({ asOf: null, live: false });
    expect(convertFromUsd(100, "EUR")).toBeCloseTo(100 * FX_RATES.EUR, 10);
    expect(convertFromUsd(182.4, "SOL")).toBeCloseTo(1, 10);
  });

  it("converts with live rates once set, in both directions", () => {
    setFxRates(LIVE);
    expect(currentFx()).toEqual({ asOf: LIVE.asOf, live: true });
    expect(convertFromUsd(100, "EUR")).toBeCloseTo(80, 10);
    expect(convertFromUsd(100, "GBP")).toBeCloseTo(70, 10);
    expect(convertFromUsd(250, "SOL")).toBeCloseTo(1, 10);
    expect(convertToUsd(80, "EUR")).toBeCloseTo(100, 10);
    expect(fxRate("USD")).toBe(1);
    expect(formatMoney(250, "SOL")).toBe("◎ 1.00");
  });

  it("keeps the exported fixed table unchanged", () => {
    setFxRates(LIVE);
    expect(FX_RATES.EUR).toBe(0.921);
    expect(FX_RATES.SOL).toBeCloseTo(1 / 182.4, 12);
  });

  it("is idempotent and copies the table", () => {
    const table: FxTable = { ...LIVE, rates: { ...LIVE.rates } };
    setFxRates(table);
    setFxRates(table);
    (table.rates as Record<string, number>).EUR = 5;
    expect(convertFromUsd(1, "EUR")).toBeCloseTo(0.8, 10);
  });

  it("restores the fixed table for null or an invalid table", () => {
    setFxRates(LIVE);
    setFxRates(null);
    expect(currentFx().live).toBe(false);
    for (const bad of [
      { ...LIVE.rates, EUR: Number.NaN },
      { ...LIVE.rates, GBP: 0 },
      { ...LIVE.rates, SOL: -1 },
      { ...LIVE.rates, USD: 2 },
    ]) {
      setFxRates(LIVE);
      setFxRates({ ...LIVE, rates: bad });
      expect(currentFx()).toEqual({ asOf: null, live: false });
      expect(convertFromUsd(100, "EUR")).toBeCloseTo(100 * FX_RATES.EUR, 10);
    }
  });

  it("never shows a time for a non-live table", () => {
    setFxRates({ rates: FX_RATES, asOf: "2026-12-08T10:00:00.000Z", live: false });
    expect(currentFx()).toEqual({ asOf: null, live: false });
  });
});
