import { describe, expect, it } from "vitest";
import { observedAt } from "@/lib/data/observed-at";

const NOW = Date.parse("2026-12-08T10:00:00.000Z");

describe("observedAt", () => {
  it("uses the Date header minus the CDN Age", () => {
    const headers = new Headers({ date: "Tue, 08 Dec 2026 09:58:00 GMT", age: "30" });
    expect(observedAt(headers, NOW)).toBe("2026-12-08T09:57:30.000Z");
  });

  it("falls back to now without usable headers", () => {
    expect(observedAt(new Headers(), NOW)).toBe("2026-12-08T10:00:00.000Z");
    expect(observedAt(new Headers({ date: "not a date", age: "x" }), NOW)).toBe("2026-12-08T10:00:00.000Z");
  });

  it("never returns a time in the future", () => {
    expect(observedAt(new Headers({ date: "Tue, 08 Dec 2026 10:05:00 GMT" }), NOW)).toBe("2026-12-08T10:00:00.000Z");
  });
});
