import { describe, expect, it } from "vitest";
import { daysSince, firstPriceAt, holdersFromInfo } from "@/lib/data/facts/parse";

/** Invented fixtures only; never a real API call. */

const DAY = 86_400_000;
const JAN_2023 = Date.UTC(2023, 0, 1);

describe("firstPriceAt", () => {
  it("takes the earliest day with a positive price", () => {
    expect(firstPriceAt({ prices: [[JAN_2023 + DAY, 2], [JAN_2023, 1], [JAN_2023 + 2 * DAY, 3]] })).toBe(JAN_2023);
  });

  it("skips zero prices, junk points and impossible dates", () => {
    expect(firstPriceAt({ prices: [[0, 5], [JAN_2023, 0], [JAN_2023 + DAY, null], ["x", 1], [JAN_2023 + 2 * DAY, 4]] })).toBe(JAN_2023 + 2 * DAY);
  });

  it("is null for answers without prices", () => {
    expect(firstPriceAt({ prices: [] })).toBeNull();
    expect(firstPriceAt({})).toBeNull();
    expect(firstPriceAt(null)).toBeNull();
    expect(firstPriceAt([1, 2])).toBeNull();
  });
});

describe("holdersFromInfo", () => {
  it("reads the holder count and its update time", () => {
    const body = { data: { attributes: { holders: { count: 19901, last_updated: "2026-12-10T03:08:40Z" } } } };
    expect(holdersFromInfo(body)).toEqual({ count: 19901, updatedAt: Date.parse("2026-12-10T03:08:40Z") });
  });

  it("accepts a numeric string and a missing update time", () => {
    expect(holdersFromInfo({ data: { attributes: { holders: { count: "42" } } } })).toEqual({ count: 42, updatedAt: null });
  });

  it("is null without a real count", () => {
    for (const count of [null, -1, 1.5, "many", ""]) {
      expect(holdersFromInfo({ data: { attributes: { holders: { count } } } })).toBeNull();
    }
    expect(holdersFromInfo({ data: { attributes: {} } })).toBeNull();
    expect(holdersFromInfo(undefined)).toBeNull();
  });
});

describe("daysSince", () => {
  it("counts whole days up to the data time", () => {
    expect(daysSince(JAN_2023, JAN_2023 + 10.9 * DAY)).toBe(10);
    expect(daysSince(JAN_2023, new Date(JAN_2023 + 3 * DAY).toISOString())).toBe(3);
  });

  it("is null when unknown or in the future", () => {
    expect(daysSince(null, JAN_2023)).toBeNull();
    expect(daysSince(JAN_2023 + DAY, JAN_2023)).toBeNull();
    expect(daysSince(JAN_2023, "not a date")).toBeNull();
  });
});
