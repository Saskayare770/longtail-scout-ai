import { describe, expect, it } from "vitest";
import { chartValueRange, describeSeries, drawableLevels, hourlyAxisLabels, isoDayLabel, placeMarkers, priceAxis, type PriceLevel, type PriceMarker } from "@/components/charts/price-chart";

/** Hourly "YYYY-MM-DDTHH:MM" points from a UTC start, one per hour. */
function hourly(startIso: string, count: number): string[] {
  const start = Date.parse(`${startIso}:00Z`);
  return Array.from({ length: count }, (_, index) => new Date(start + index * 3_600_000).toISOString().slice(0, 16));
}

describe("isoDayLabel", () => {
  it("reads the day from the string, in UTC", () => {
    expect(isoDayLabel("2026-12-04")).toBe("Dec 4");
    expect(isoDayLabel("2026-01-31T23:00")).toBe("Jan 31");
    // Late-evening UTC stays on its UTC day, whatever the machine's time zone.
    expect(isoDayLabel("2026-12-04T23:59")).toBe("Dec 4");
  });
});

describe("hourlyAxisLabels", () => {
  it("returns null for daily or relative series", () => {
    expect(hourlyAxisLabels(["2026-12-01", "2026-12-02"])).toBeNull();
    expect(hourlyAxisLabels(["T-2", "T-1"])).toBeNull();
    expect(hourlyAxisLabels([])).toBeNull();
  });

  it("keeps HH:MM ticks for a single-day window and adds the day and UTC to tooltips", () => {
    const dates = hourly("2026-12-07T14:00", 25); // 24 hours
    const labels = hourlyAxisLabels(dates);
    expect(labels?.tickIndexes).toBeUndefined();
    expect(labels?.ticks[0]).toBe("14:00");
    expect(labels?.ticks[24]).toBe("14:00");
    expect(labels?.tooltips[0]).toBe("Dec 7, 14:00 UTC");
    expect(labels?.tooltips[24]).toBe("Dec 8, 14:00 UTC");
  });

  it("ticks a multi-day hourly window once per UTC day", () => {
    const dates = hourly("2026-12-01T14:00", 7 * 24 + 1); // 7D window
    const labels = hourlyAxisLabels(dates);
    expect(labels).not.toBeNull();
    const ticks = labels?.tickIndexes ?? [];
    // Each tick sits on the first point of a UTC day (00:00) and names that day.
    expect(ticks.map((index) => dates[index].slice(11, 16))).toEqual(Array(7).fill("00:00"));
    expect(ticks.map((index) => labels?.ticks[index])).toEqual(["Dec 2", "Dec 3", "Dec 4", "Dec 5", "Dec 6", "Dec 7", "Dec 8"]);
    expect(labels?.tooltips[dates.indexOf("2026-12-04T14:00")]).toBe("Dec 4, 14:00 UTC");
  });

  it("adds the first point when a short multi-day window crosses only one midnight", () => {
    const dates = hourly("2026-12-01T01:00", 28); // 27 hours, one day start
    expect(hourlyAxisLabels(dates)?.tickIndexes).toEqual([0, 23]);
  });
});

describe("priceAxis", () => {
  const labels = (axis: ReturnType<typeof priceAxis>) => axis?.ticks.map(axis.format) ?? [];

  it("labels a micro price in full, with an axis wide enough that nothing is cut off", () => {
    // BONK-like 30-day range: $0.00000229 to $0.00000285 (the bug showed "30000285").
    const axis = priceAxis(0.00000229, 0.00000285, "USD");
    expect(labels(axis)).toEqual(["$0.0000022", "$0.0000024", "$0.0000026", "$0.0000028", "$0.0000030"]);
    expect(axis?.domain).toEqual([axis?.ticks[0], axis?.ticks[4]]);
    // 10 characters at ~5.8px plus Recharts' 8px inset and some air.
    expect(axis?.width).toBe(70);
  });

  it("adds decimals for a tight micro range instead of repeating labels", () => {
    // A quiet 24 hours: $0.00000190 to $0.00000198, ticked every $0.00000005.
    expect(labels(priceAxis(0.0000019, 0.00000198, "USD"))).toEqual([
      "$0.00000185",
      "$0.00000190",
      "$0.00000195",
      "$0.00000200",
    ]);
  });

  it("keeps large prices short and round", () => {
    // SOL over 30 days: $160 to $190.
    expect(labels(priceAxis(160, 190, "USD"))).toEqual(["$150", "$160", "$170", "$180", "$190", "$200"]);
    expect(priceAxis(160, 190, "USD")?.width).toBe(44);
    // Dollar-scale prices keep cents: "$1.80", not "$1.8".
    expect(labels(priceAxis(1.7, 1.95, "USD"))).toEqual(["$1.60", "$1.70", "$1.80", "$1.90", "$2.00"]);
  });

  it("gives a flat series distinct labels", () => {
    // A stablecoin at exactly $1: before, every tick read "$1.00".
    expect(labels(priceAxis(1, 1, "USD"))).toEqual(["$0.99", "$1.00", "$1.01"]);
  });

  it("rounds ticks in the display currency, not in USD", () => {
    // Fixed table: €0.921 and ◎ 1/182.4 per dollar.
    expect(labels(priceAxis(160, 190, "EUR"))).toEqual(["€140", "€150", "€160", "€170", "€180"]);
    const sol = priceAxis(0.00000229, 0.00000285, "SOL");
    expect(labels(sol)).toEqual(["◎ 0.000000012", "◎ 0.000000013", "◎ 0.000000014", "◎ 0.000000015", "◎ 0.000000016"]);
    expect(sol?.width).toBe(88);
  });

  it("always covers the series with three to seven distinct, fully visible labels", () => {
    for (const currency of ["USD", "EUR", "SOL"] as const) {
      for (let exponent = -12; exponent <= 6; exponent += 1) {
        for (const ratio of [1, 1.003, 1.04, 1.3, 2.7, 9]) {
          const min = 3.7 * 10 ** exponent;
          const max = min * ratio;
          const axis = priceAxis(min, max, currency);
          const text = labels(axis);
          const context = `${currency} ${min}–${max}`;
          expect(axis, context).not.toBeNull();
          expect(text.length, context).toBeGreaterThanOrEqual(3);
          expect(text.length, context).toBeLessThanOrEqual(7);
          expect(new Set(text).size, context).toBe(text.length);
          expect(axis!.domain[0], context).toBeLessThanOrEqual(min);
          expect(axis!.domain[1], context).toBeGreaterThanOrEqual(max);
          for (const label of text) expect(label, context).not.toMatch(/e|NaN/);
          const longest = Math.max(...text.map((label) => label.length));
          expect(axis!.width, context).toBeGreaterThanOrEqual(Math.min(120, longest * 5.8 + 8));
        }
      }
    }
  });

  it("returns null when there is no range to tick", () => {
    expect(priceAxis(0, 0, "USD")).toBeNull();
    expect(priceAxis(Number.NaN, 1, "USD")).toBeNull();
    expect(priceAxis(1, Number.POSITIVE_INFINITY, "USD")).toBeNull();
  });
});

describe("describeSeries", () => {
  const usd = (value: number) => `$${value.toFixed(2)}`;

  it("summarises first, last, low and high", () => {
    expect(describeSeries("SOL price, 30 days", [72.71, 74.03, 58.2, 60.11], usd)).toBe(
      "SOL price, 30 days: from $72.71 to $60.11, low $58.20, high $74.03",
    );
  });

  it("says when there is no data", () => {
    expect(describeSeries("SOL price, 7 days", [], usd)).toBe("SOL price, 7 days: no data available");
    expect(describeSeries("SOL price, 7 days", [Number.NaN], usd)).toBe("SOL price, 7 days: no data available");
    expect(describeSeries("SOL price, 24 hours", [72.5], usd)).toBe("SOL price, 24 hours: $72.50, a single data point");
  });
});

describe("price levels", () => {
  const level = (valueUsd: number, tone: PriceLevel["tone"] = "danger"): PriceLevel => ({
    valueUsd,
    tone,
    label: `Liq. ${valueUsd}`,
    description: `estimated liquidation price ${valueUsd}`,
  });

  it("widens the value range to a level outside the price history", () => {
    expect(chartValueRange([58, 60, 62], [level(31), level(60, "muted")])).toEqual([31, 62]);
    expect(chartValueRange([58, 60, 62], [level(120)])).toEqual([58, 120]);
    // The axis then ticks round numbers across the whole range, so the line is on the chart.
    const [low, high] = chartValueRange([58, 60, 62], [level(31)])!;
    const axis = priceAxis(low, high, "USD")!;
    expect(axis.domain[0]).toBeLessThanOrEqual(31);
    expect(axis.domain[1]).toBeGreaterThanOrEqual(62);
  });

  it("keeps the series range without levels", () => {
    expect(chartValueRange([58, Number.NaN, 62])).toEqual([58, 62]);
    expect(chartValueRange([], [])).toBeNull();
  });

  it("draws only positive, finite levels", () => {
    expect(drawableLevels([level(0), level(-1), level(Number.NaN), level(5)]).map((item) => item.valueUsd)).toEqual([5]);
    expect(chartValueRange([58, 62], [level(Number.NaN), level(0)])).toEqual([58, 62]);
  });
});

describe("placeMarkers", () => {
  const points = hourly("2026-12-15T00:00", 24).map((date, index) => ({ date, marketCap: 1 + index / 100, volume: null }));
  const at = (iso: string) => Date.parse(`${iso}Z`);
  const marker = (iso: string, side: PriceMarker["side"], volumeUsd: number): PriceMarker => ({ at: at(iso), side, volumeUsd });

  it("puts each trade on the line at its nearest hour, grouped by hour and side, larger first", () => {
    const placed = placeMarkers(points, [
      marker("2026-12-15T03:20", "buy", 10_000),
      marker("2026-12-15T02:50", "buy", 30_000),
      marker("2026-12-15T03:05", "sell", 50_000),
      marker("2026-12-15T10:40", "buy", 20_000),
    ]);
    expect(placed).toEqual([
      { index: 3, value: 1.03, side: "sell", volumeUsd: 50_000, count: 1 },
      { index: 3, value: 1.03, side: "buy", volumeUsd: 40_000, count: 2 },
      { index: 11, value: 1.11, side: "buy", volumeUsd: 20_000, count: 1 },
    ]);
  });

  it("leaves out trades outside the window and anything on a daily series", () => {
    expect(placeMarkers(points, [marker("2026-12-14T22:00", "buy", 10_000), marker("2026-12-16T01:00", "sell", 10_000)])).toEqual([]);
    const daily = ["2026-12-13", "2026-12-14", "2026-12-15"].map((date) => ({ date, marketCap: 1, volume: null }));
    expect(placeMarkers(daily, [marker("2026-12-15T00:00", "buy", 10_000)])).toEqual([]);
  });

  it("keeps the 60 largest groups", () => {
    const week = hourly("2026-12-13T00:00", 72).map((date) => ({ date, marketCap: 1, volume: null }));
    const many = week.flatMap((point, index) =>
      (["buy", "sell"] as const).map((side, offset) => marker(point.date, side, 10_000 + index * 2 + offset)),
    );
    const placed = placeMarkers(week, many);
    expect(placed).toHaveLength(60);
    // The smallest groups are the ones left out.
    expect(Math.min(...placed.map((item) => item.volumeUsd))).toBe(10_000 + 84);
  });

});
