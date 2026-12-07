import { describe, expect, it } from "vitest";
import { describeSeries, hourlyAxisLabels, isoDayLabel } from "@/components/charts/price-chart";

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
