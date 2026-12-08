import { describe, expect, it } from "vitest";
import { SlidingWindow } from "@/lib/auth/limits";

const HOUR = 3_600_000;

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe("SlidingWindow", () => {
  it("allows `limit` hits per window and reports when to retry", () => {
    const time = clock();
    const limits = new SlidingWindow(time.now);
    for (let i = 0; i < 3; i += 1) expect(limits.hit("k", 3, HOUR).ok).toBe(true);
    const refused = limits.hit("k", 3, HOUR);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.retryAfterSeconds).toBe(3_600);
    time.advance(HOUR + 1);
    expect(limits.hit("k", 3, HOUR).ok).toBe(true);
  });

  it("peek records nothing; record counts without checking; refund takes one back", () => {
    const limits = new SlidingWindow(clock().now);
    expect(limits.peek("k", 1, HOUR).ok).toBe(true);
    expect(limits.peek("k", 1, HOUR).ok).toBe(true);
    limits.record("k", HOUR);
    expect(limits.peek("k", 1, HOUR).ok).toBe(false);
    limits.refund("k");
    expect(limits.peek("k", 1, HOUR).ok).toBe(true);
  });

  it("hitAll is all-or-nothing and names the key that refused", () => {
    const limits = new SlidingWindow(clock().now);
    limits.record("global", HOUR);
    const refused = limits.hitAll([
      ["visitor", 5, HOUR],
      ["global", 1, HOUR],
    ]);
    expect(refused).toMatchObject({ ok: false, key: "global" });
    // The visitor key was not charged for the refused request.
    for (let i = 0; i < 5; i += 1) expect(limits.hit("visitor", 5, HOUR).ok).toBe(true);
  });

  it("keeps separate windows on separate keys (hourly and daily caps)", () => {
    const time = clock();
    const limits = new SlidingWindow(time.now);
    for (let i = 0; i < 2; i += 1) {
      expect(limits.hitAll([["h", 2, HOUR], ["d", 3, 24 * HOUR]]).ok).toBe(true);
    }
    expect(limits.hitAll([["h", 2, HOUR], ["d", 3, 24 * HOUR]]).ok).toBe(false);
    time.advance(HOUR + 1);
    expect(limits.hitAll([["h", 2, HOUR], ["d", 3, 24 * HOUR]]).ok).toBe(true);
    time.advance(HOUR + 1);
    expect(limits.hitAll([["h", 2, HOUR], ["d", 3, 24 * HOUR]])).toMatchObject({ ok: false, key: "d" });
  });

  it("never wipes live limits on overflow: sweeps expired keys, then evicts the least recently used", () => {
    const time = clock();
    const limits = new SlidingWindow(time.now, 100);
    // A per-email cap that is already exhausted, and a busy global cap.
    for (let i = 0; i < 5; i += 1) limits.hit("email-start:to:victim@example.com", 5, HOUR);
    limits.hit("global", 1_000, HOUR);
    // Old keys that have expired.
    for (let i = 0; i < 50; i += 1) limits.hit(`old:${i}`, 10, 60_000);
    time.advance(120_000);
    // A flood of new one-off keys, while the global key keeps being used.
    for (let i = 0; i < 300; i += 1) {
      limits.hit(`flood:${i}`, 10, HOUR);
      if (i % 20 === 0) limits.hit("global", 1_000, HOUR);
      if (i % 20 === 0) limits.peek("email-start:to:victim@example.com", 5, HOUR);
    }
    expect(limits.size).toBeLessThanOrEqual(100);
    // The global key was used recently, so it survived with its exact count (1 + 15 hits).
    expect(limits.peek("global", 16, HOUR).ok).toBe(false);
    expect(limits.peek("global", 17, HOUR).ok).toBe(true);
    // The exhausted per-email cap was checked recently, so it is still exhausted.
    expect(limits.peek("email-start:to:victim@example.com", 5, HOUR).ok).toBe(false);
    // Nothing was cleared wholesale: the newest flood keys are still counted.
    expect(limits.peek("flood:299", 1, HOUR).ok).toBe(false);
  });

  it("an exhausted key that someone keeps retrying stays exhausted through a flood", () => {
    const limits = new SlidingWindow(clock().now, 50);
    for (let i = 0; i < 5; i += 1) limits.hit("victim", 5, HOUR);
    for (let i = 0; i < 500; i += 1) {
      limits.hit(`flood:${i}`, 10, HOUR);
      // Each refused try marks the key as recently used.
      if (i % 10 === 0) expect(limits.hit("victim", 5, HOUR).ok).toBe(false);
    }
    expect(limits.size).toBeLessThanOrEqual(50);
  });

  it("evicts least-recently-used keys first when every key is still live", () => {
    const limits = new SlidingWindow(clock().now, 10);
    for (let i = 0; i < 10; i += 1) limits.hit(`k${i}`, 1, HOUR);
    limits.peek("k0", 1, HOUR); // k0 is now the most recently used
    limits.hit("k10", 1, HOUR); // overflow: evicts down to 9 keys, oldest first
    expect(limits.peek("k0", 1, HOUR).ok).toBe(false);
    expect(limits.peek("k10", 1, HOUR).ok).toBe(false);
    expect(limits.peek("k1", 1, HOUR).ok).toBe(true);
  });
});
