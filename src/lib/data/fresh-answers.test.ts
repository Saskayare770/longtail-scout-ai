import { describe, expect, it, vi } from "vitest";
import { createFreshAnswers } from "./fresh-answers";

const T0 = Date.parse("2026-12-14T12:00:00Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();

function clock(start = T0) {
  let time = start;
  return { now: () => time, advance: (ms: number) => (time += ms) };
}

describe("createFreshAnswers", () => {
  it("answers from memory while the answer is younger than its lifetime, counted from when it was produced", async () => {
    const time = clock(T0 + 60_000);
    const answers = createFreshAnswers({ now: time.now });
    // Produced at T0, read at T0 + 1 min, lifetime 5 min: kept until T0 + 5 min.
    const load = vi.fn(async () => ({ data: 1, fetchedAt: at(0) }));
    await answers.get("a", 300_000, load);
    time.advance(3 * 60_000); // T0 + 4 min
    await expect(answers.get("a", 300_000, load)).resolves.toEqual({ data: 1, fetchedAt: at(0) });
    expect(load).toHaveBeenCalledTimes(1);
    time.advance(60_000); // T0 + 5 min: expired
    await answers.get("a", 300_000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not keep an answer that is already past its lifetime (an old cached copy)", async () => {
    const time = clock(T0 + 20 * 60_000);
    const answers = createFreshAnswers({ now: time.now });
    const load = vi.fn(async () => ({ data: 1, fetchedAt: at(0) }));
    await answers.get("a", 600_000, load);
    await answers.get("a", 600_000, load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(answers.size).toBe(0);
  });

  it("never keeps failures, answers without a valid time, or uncached lifetimes", async () => {
    const time = clock();
    const answers = createFreshAnswers({ now: time.now });
    const failing = vi.fn(async (): Promise<{ fetchedAt: string }> => {
      throw new Error("upstream");
    });
    await expect(answers.get("a", 300_000, failing)).rejects.toThrow("upstream");
    await expect(answers.get("a", 300_000, failing)).rejects.toThrow("upstream");
    expect(failing).toHaveBeenCalledTimes(2);

    const untimed = vi.fn(async () => ({ fetchedAt: "not a time" }));
    await answers.get("b", 300_000, untimed);
    await answers.get("b", 300_000, untimed);
    expect(untimed).toHaveBeenCalledTimes(2);

    const uncached = vi.fn(async () => ({ fetchedAt: at(0) }));
    await answers.get("c", 0, uncached);
    await answers.get("c", 0, uncached);
    expect(uncached).toHaveBeenCalledTimes(2);
    expect(answers.size).toBe(0);
  });

  it("keeps different keys apart", async () => {
    const answers = createFreshAnswers({ now: clock().now });
    await answers.get("a", 300_000, async () => ({ data: "a", fetchedAt: at(0) }));
    await answers.get("b", 300_000, async () => ({ data: "b", fetchedAt: at(0) }));
    await expect(answers.get("a", 300_000, async () => ({ data: "new", fetchedAt: at(0) }))).resolves.toMatchObject({ data: "a" });
    await expect(answers.get("b", 300_000, async () => ({ data: "new", fetchedAt: at(0) }))).resolves.toMatchObject({ data: "b" });
  });

  it("stays bounded: drops expired answers first, then the least recently used", async () => {
    const time = clock();
    const answers = createFreshAnswers({ max: 3, now: time.now });
    const answer = (data: string) => async () => ({ data, fetchedAt: at(0) });
    await answers.get("short", 1_000, answer("short"));
    await answers.get("a", 600_000, answer("a"));
    await answers.get("b", 600_000, answer("b"));
    time.advance(2_000); // "short" has expired
    await answers.get("c", 600_000, answer("c"));
    expect(answers.size).toBe(3);
    // "a" read again, so "b" is now the least recently used.
    await answers.get("a", 600_000, answer("reloaded"));
    await answers.get("d", 600_000, answer("d"));
    expect(answers.size).toBe(3);
    await expect(answers.get("a", 600_000, answer("reloaded"))).resolves.toMatchObject({ data: "a" });
    await expect(answers.get("b", 600_000, answer("reloaded"))).resolves.toMatchObject({ data: "reloaded" });
  });
});
