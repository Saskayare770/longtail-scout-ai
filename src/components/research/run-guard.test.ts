import { describe, expect, it } from "vitest";
import {
  HISTORY_LIMIT,
  parseError,
  parseHistory,
  parseResponse,
  parseRun,
  resolveLanguage,
  retryAfterHeader,
  retryHint,
  withRun,
} from "@/components/research/run-guard";
import { makeRun } from "@/components/research/test-fixtures";

describe("parseRun", () => {
  it("accepts a well-formed run and drops unknown keys", () => {
    const run = makeRun();
    const parsed = parseRun({ ...run, injected: "<script>" });
    expect(parsed).toEqual(run);
    expect(parsed).not.toHaveProperty("injected");
  });

  it("rejects runs with a malformed part instead of repairing them", () => {
    const run = makeRun();
    const broken: unknown[] = [
      null,
      "run",
      { ...run, id: "" },
      { ...run, template: "price_target" },
      { ...run, language: "fr" },
      { ...run, summary: "   " },
      { ...run, createdAt: "yesterday" },
      { ...run, coverage: 140 },
      { ...run, coverage: Number.NaN },
      { ...run, droppedClaims: -1 },
      { ...run, droppedClaims: 1.5 },
      { ...run, cached: "no" },
      { ...run, question: 42 },
      { ...run, tokens: [] },
      { ...run, thesis: [{ text: "No citations", facts: "t1.price" }] },
      { ...run, risks: [{ text: "", facts: ["t1.price"] }] },
      { ...run, facts: [{ ...run.facts[0], unit: "eur" }] },
      { ...run, facts: [{ ...run.facts[0], value: { nested: true } }] },
      { ...run, facts: [{ ...run.facts[0], value: Number.POSITIVE_INFINITY }] },
      { ...run, facts: [{ ...run.facts[0], asOf: "soon" }] },
      { ...run, sources: [{ label: "x", asOf: 5 }] },
      { ...run, unknowns: [null] },
      { ...run, dataAsOf: "never" },
    ];
    for (const value of broken) expect(parseRun(value)).toBeNull();
  });

  it("keeps null for unknown values and times", () => {
    const parsed = parseRun(makeRun({ dataAsOf: null }));
    expect(parsed?.dataAsOf).toBeNull();
    expect(parsed?.facts.find((fact) => fact.id === "t1.holders")?.value).toBeNull();
  });
});

describe("parseHistory", () => {
  it("returns an empty list for missing, invalid or non-array storage", () => {
    expect(parseHistory(null)).toEqual([]);
    expect(parseHistory("")).toEqual([]);
    expect(parseHistory("{not json")).toEqual([]);
    expect(parseHistory(JSON.stringify({ runs: [] }))).toEqual([]);
  });

  it("drops malformed entries and duplicate ids, keeping order", () => {
    const first = makeRun({ id: "a" });
    const second = makeRun({ id: "b" });
    const raw = JSON.stringify([first, { ...second, template: "nope" }, 7, second, { ...first, summary: "older copy" }]);
    expect(parseHistory(raw).map((run) => run.id)).toEqual(["a", "b"]);
    expect(parseHistory(raw)[0].summary).toBe(first.summary);
  });

  it("keeps at most HISTORY_LIMIT runs", () => {
    const raw = JSON.stringify(Array.from({ length: HISTORY_LIMIT + 4 }, (_, index) => makeRun({ id: `r${index}` })));
    const runs = parseHistory(raw);
    expect(runs).toHaveLength(HISTORY_LIMIT);
    expect(runs[0].id).toBe("r0");
  });
});

describe("withRun", () => {
  it("puts the new run first, replaces an older copy and caps the list", () => {
    const history = Array.from({ length: HISTORY_LIMIT }, (_, index) => makeRun({ id: `r${index}` }));
    const next = withRun(history, makeRun({ id: "r3", cached: true }));
    expect(next).toHaveLength(HISTORY_LIMIT);
    expect(next[0]).toMatchObject({ id: "r3", cached: true });
    expect(next.filter((run) => run.id === "r3")).toHaveLength(1);

    const added = withRun(history, makeRun({ id: "new" }));
    expect(added[0].id).toBe("new");
    expect(added).toHaveLength(HISTORY_LIMIT);
    expect(added.some((run) => run.id === `r${HISTORY_LIMIT - 1}`)).toBe(false);
  });
});

describe("parseResponse / parseError", () => {
  it("reads a success body and tolerates a missing run counter", () => {
    const run = makeRun();
    expect(parseResponse({ run, remainingThisHour: 3 })).toEqual({ run, remainingThisHour: 3 });
    expect(parseResponse({ run })).toEqual({ run, remainingThisHour: null });
    expect(parseResponse({ run, remainingThisHour: -2 })?.remainingThisHour).toBeNull();
    expect(parseResponse({ run: { ...run, coverage: "high" }, remainingThisHour: 3 })).toBeNull();
    expect(parseResponse(null)).toBeNull();
  });

  it("reads error bodies with an optional retry time", () => {
    expect(parseError({ error: "Slow down.", kind: "rate_limited", retryAfterSeconds: 120 })).toEqual({
      error: "Slow down.",
      kind: "rate_limited",
      retryAfterSeconds: 120,
    });
    expect(parseError({ error: "Bad.", kind: "bad_request", retryAfterSeconds: 0 })).toEqual({ error: "Bad.", kind: "bad_request" });
    expect(parseError({ error: "x", kind: "teapot" })).toBeNull();
    expect(parseError({ kind: "quota" })).toBeNull();
    expect(parseError("oops")).toBeNull();
  });
});

describe("retry helpers", () => {
  it("rounds retry times up to whole minutes, at least one", () => {
    expect(retryHint(undefined)).toBeNull();
    expect(retryHint(0)).toBeNull();
    expect(retryHint(20)).toBe("try again in ~1 min");
    expect(retryHint(60)).toBe("try again in ~1 min");
    expect(retryHint(61)).toBe("try again in ~2 min");
    expect(retryHint(1800)).toBe("try again in ~30 min");
  });

  it("parses only the delta-seconds form of Retry-After", () => {
    expect(retryAfterHeader("90")).toBe(90);
    expect(retryAfterHeader(" 30 ")).toBe(30);
    expect(retryAfterHeader("0")).toBeUndefined();
    expect(retryAfterHeader("Wed, 21 Oct 2026 07:28:00 GMT")).toBeUndefined();
    expect(retryAfterHeader(null)).toBeUndefined();
  });
});

describe("resolveLanguage", () => {
  it("falls back to English for anything but en/so", () => {
    expect(resolveLanguage("so")).toBe("so");
    expect(resolveLanguage("en")).toBe("en");
    expect(resolveLanguage("fr")).toBe("en");
    expect(resolveLanguage(undefined)).toBe("en");
  });
});
