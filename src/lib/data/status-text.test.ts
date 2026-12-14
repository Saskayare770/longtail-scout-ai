import { describe, expect, it } from "vitest";
import { delayedText } from "@/lib/data/status-text";

const AT = "2026-12-14T15:44:10.000Z";

describe("delayedText", () => {
  it("says the refresh failed only when it did, with the time of the data shown", () => {
    expect(delayedText("refresh_failed", AT)).toEqual({
      title: "Live data is delayed: the last refresh failed, so the last good data is shown (from 2026-12-14 15:44 UTC)",
      detail: "Last refresh failed · showing data from 2026-12-14 15:44 UTC",
    });
    expect(delayedText("refresh_failed", null).detail).toBe("Last refresh failed · some figures may be older than usual");
  });

  it("calls old data old, without claiming a failure", () => {
    for (const reason of ["old_data", "old_sol_price"] as const) {
      const text = delayedText(reason, AT);
      expect(text.title).not.toMatch(/fail/i);
      expect(text.detail).not.toMatch(/fail/i);
      expect(text.title).toContain("2026-12-14 15:44 UTC");
    }
    expect(delayedText("old_data", AT).detail).toBe("Market data from 2026-12-14 15:44 UTC · not refreshed yet");
    expect(delayedText("old_sol_price", AT).detail).toBe("SOL price from 2026-12-14 15:44 UTC · not refreshed yet");
    expect(delayedText("old_data", null).title).toBe("Live data is delayed: the market data shown is older than usual (not refreshed yet)");
  });

  it("never promises a 15-minute bound the data may not meet", () => {
    for (const reason of ["refresh_failed", "old_data", "old_sol_price", null] as const) {
      expect(delayedText(reason, AT).title).not.toContain("15 min");
    }
  });

  it("falls back to a plain statement when the reason is unknown", () => {
    expect(delayedText(undefined, undefined)).toEqual({
      title: "Live data is delayed: some figures are older than usual",
      detail: "Some figures are older than usual",
    });
  });
});
