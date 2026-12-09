import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { GEMINI_MODEL } from "@/lib/ai/gemini";
import { GROQ_MODEL } from "@/lib/ai/groq";
import type { AiResearchRequest } from "@/lib/ai/types";
import { TOKENS } from "@/lib/mock/tokens";

/**
 * runResearch with both AI clients and the data source mocked: no network.
 * Each test loads a fresh service module (limiter, provider pauses and cache
 * start empty) and takes the error classes from that same fresh module graph.
 */

type Generate = (options: unknown) => Promise<string>;
type IdCheck = "known" | "unknown" | "unverified";

const state = vi.hoisted(() => ({
  geminiKey: true,
  groqKey: true,
  live: true,
  gemini: undefined as unknown as Mock<Generate>,
  groq: undefined as unknown as Mock<Generate>,
  getToken: undefined as unknown as Mock<(id: string) => Promise<unknown>>,
  check: undefined as unknown as Mock<(id: string) => IdCheck>,
  /** What the shared (database) limits answer; null = unavailable, the in-memory limits apply. */
  shared: null as null | { ok: true; remaining: number } | { kind: "rate_limited" | "quota" | "busy"; retryAfterSeconds: number; message: string },
}));

vi.mock("@/lib/ai/shared-limits", () => ({ reserveSharedResearchRun: async () => state.shared }));

vi.mock("@/lib/ai/gemini", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/gemini")>();
  return { ...actual, geminiConfigured: () => state.geminiKey, generateJson: (options: unknown) => state.gemini(options) };
});

vi.mock("@/lib/ai/groq", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/groq")>();
  return { ...actual, groqConfigured: () => state.groqKey, generateGroqJson: (options: unknown) => state.groq(options) };
});

vi.mock("@/lib/data/resolve", () => ({
  getDataSource: async () => ({
    provider: {
      live: state.live,
      getToken: (id: string) => state.getToken(id),
      checkTokenIds: async (ids: readonly string[]) => ids.map((id) => state.check(id)),
    },
    info: { active: "coingecko", liveAvailable: true, error: null },
  }),
}));

const VALID = JSON.stringify({
  summary: "Price and volume are known.",
  thesis: [{ text: "The price is reported.", facts: ["t1.price"] }],
  risks: [{ text: "Holder data may be missing.", facts: ["t1.holders"] }],
});

const request = (tokenId: string): AiResearchRequest => ({ template: "risk_review", tokenIds: [tokenId], language: "en" });

async function load() {
  vi.resetModules();
  const service = await import("@/lib/ai/service");
  const { GeminiError } = await import("@/lib/ai/gemini");
  const { GroqError } = await import("@/lib/ai/groq");
  return { ...service, GeminiError, GroqError };
}

beforeEach(() => {
  state.geminiKey = true;
  state.groqKey = true;
  state.live = true;
  state.gemini = vi.fn<Generate>(async () => VALID);
  state.groq = vi.fn<Generate>(async () => VALID);
  state.getToken = vi.fn(async (id: string) => ({ ...TOKENS[0], id }));
  state.check = vi.fn((): IdCheck => "known");
  state.shared = null;
});

describe("shared research limits", () => {
  it("refuses a run the shared counts refuse, before any model call, and gives the local slot back", async () => {
    const { runResearch, ResearchFailure } = await load();
    state.shared = { kind: "rate_limited", retryAfterSeconds: 1_200, message: "You can run 5 AI research runs an hour." };
    const refused = await runResearch(request("bonk"), "v1", null).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ResearchFailure);
    expect(refused).toMatchObject({ kind: "rate_limited", retryAfterSeconds: 1_200 });
    expect(state.gemini).not.toHaveBeenCalled();
    // The local allowance was not spent by the refused run.
    state.shared = null;
    expect((await runResearch(request("bonk"), "v1", null)).remainingThisHour).toBe(4);
  });

  it("reports the smaller of the shared and local remaining runs", async () => {
    const { runResearch } = await load();
    state.shared = { ok: true, remaining: 1 };
    expect((await runResearch(request("bonk"), "v1", null)).remainingThisHour).toBe(1);
  });
});

describe("research provider fallback", () => {
  it("answers with Gemini first when it works, and records its model", async () => {
    const { runResearch } = await load();
    const { run } = await runResearch(request("bonk"), "v1", null);
    expect(run.model).toBe(GEMINI_MODEL);
    expect(state.gemini).toHaveBeenCalledTimes(1);
    expect(state.groq).not.toHaveBeenCalled();
  });

  it("falls back to Groq on a Gemini 429, then skips the paused Gemini on the next run", async () => {
    const { runResearch, GeminiError } = await load();
    state.gemini.mockRejectedValue(new GeminiError("rate_limited", "Gemini quota or rate limit reached", 120));

    const first = await runResearch(request("bonk"), "v1", "US");
    expect(first.run.model).toBe(GROQ_MODEL);
    expect(state.gemini).toHaveBeenCalledTimes(1);
    expect(state.groq).toHaveBeenCalledTimes(1);

    const second = await runResearch(request("wif"), "v2", "US");
    expect(second.run.model).toBe(GROQ_MODEL);
    expect(state.gemini).toHaveBeenCalledTimes(1); // paused: not called again
    expect(state.groq).toHaveBeenCalledTimes(2);
  });

  it("falls back to Groq for each failure another provider could fix", async () => {
    const kinds = ["not_configured", "upstream", "timeout", "network", "blocked", "invalid_response"] as const;
    for (const [index, kind] of kinds.entries()) {
      const { runResearch, GeminiError } = await load();
      state.gemini = vi.fn<Generate>(async () => {
        throw new GeminiError(kind, `Gemini failed (${kind})`);
      });
      state.groq = vi.fn<Generate>(async () => VALID);
      const { run } = await runResearch(request(`token-${index}`), `v${index}`, null);
      expect(run.model, kind).toBe(GROQ_MODEL);
      expect(state.groq, kind).toHaveBeenCalledTimes(1);
    }
  });

  it("does not try Groq when Gemini rejected the request or its answer failed validation", async () => {
    let service = await load();
    state.gemini.mockRejectedValue(new service.GeminiError("bad_request", "Gemini rejected the request"));
    await expect(service.runResearch(request("bonk"), "v1", null)).rejects.toMatchObject({ kind: "upstream" });
    expect(state.groq).not.toHaveBeenCalled();

    service = await load();
    state.gemini = vi.fn<Generate>(async () => JSON.stringify({ summary: "No citations.", thesis: [{ text: "x", facts: ["t9.magic"] }], risks: [] }));
    await expect(service.runResearch(request("bonk"), "v1", null)).rejects.toMatchObject({ kind: "invalid_output" });
    expect(state.gemini).toHaveBeenCalledTimes(1);
    expect(state.groq).not.toHaveBeenCalled();
  });

  it("sends EEA, UK and Swiss visitors to Groq without calling Gemini", async () => {
    const { runResearch } = await load();
    for (const [index, country] of ["DE", "GB", "CH"].entries()) {
      const { run } = await runResearch(request(`eu-${index}`), `eu${index}`, country);
      expect(run.model).toBe(GROQ_MODEL);
    }
    expect(state.gemini).not.toHaveBeenCalled();
    expect(state.groq).toHaveBeenCalledTimes(3);
  });

  it("keeps cached answers apart for visitors with different provider lists", async () => {
    const { runResearch } = await load();
    const us = await runResearch(request("bonk"), "v1", "US");
    expect(us.run.model).toBe(GEMINI_MODEL);
    const de = await runResearch(request("bonk"), "v2", "DE");
    expect(de.run.cached).toBe(false);
    expect(de.run.model).toBe(GROQ_MODEL);
    const fr = await runResearch(request("bonk"), "v3", "FR");
    expect(fr.run.cached).toBe(true);
    expect(fr.run.model).toBe(GROQ_MODEL);
    expect(state.gemini).toHaveBeenCalledTimes(1);
    expect(state.groq).toHaveBeenCalledTimes(1);
  });

  it("uses Groq alone when only GROQ_API_KEY is configured", async () => {
    state.geminiKey = false;
    const { researchAvailability, runResearch } = await load();
    expect(await researchAvailability()).toEqual({ available: true, model: GROQ_MODEL, reason: null });
    const { run } = await runResearch(request("bonk"), "v1", null);
    expect(run.model).toBe(GROQ_MODEL);
    expect(state.gemini).not.toHaveBeenCalled();
  });

  it("keeps the honest errors when no provider can answer", async () => {
    state.geminiKey = false;
    state.groqKey = false;
    let service = await load();
    expect((await service.researchAvailability()).available).toBe(false);
    await expect(service.runResearch(request("bonk"), "v1", null)).rejects.toMatchObject({ kind: "not_configured" });

    // A Gemini-only server cannot serve a visitor in the EEA, the UK or Switzerland.
    state.geminiKey = true;
    service = await load();
    expect(await service.researchAvailability("DE")).toMatchObject({ available: false });
    await expect(service.runResearch(request("bonk"), "v1", "DE")).rejects.toMatchObject({ kind: "unavailable" });
    expect(state.gemini).not.toHaveBeenCalled();

    // Live data is still required.
    state.live = false;
    state.groqKey = true;
    service = await load();
    await expect(service.runResearch(request("bonk"), "v1", null)).rejects.toMatchObject({ kind: "unavailable" });

    // Both providers fail: nothing simulated is returned.
    state.live = true;
    service = await load();
    state.gemini.mockRejectedValue(new service.GeminiError("upstream", "Gemini server error 503"));
    state.groq.mockRejectedValue(new service.GroqError("timeout", "Groq did not answer in time"));
    await expect(service.runResearch(request("bonk"), "v1", null)).rejects.toMatchObject({ kind: "upstream", retryAfterSeconds: 30 });
    expect(state.gemini).toHaveBeenCalledTimes(1);
    expect(state.groq).toHaveBeenCalledTimes(1);
  });

  it("does not let a backup with a rejected key hide why the primary failed", async () => {
    const service = await load();
    state.gemini.mockRejectedValue(new service.GeminiError("upstream", "Gemini server error 503"));
    state.groq.mockRejectedValue(new service.GroqError("not_configured", "Groq rejected the API key"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(service.runResearch(request("bonk"), "v1", null)).rejects.toMatchObject({ kind: "upstream" });
    // Both failures are logged (kind and fixed message only), so a broken backup key is visible to the operator.
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
      "[ai] gemini failed: upstream (Gemini server error 503)",
      "[ai] groq failed: not_configured (Groq rejected the API key)",
    ]);
    warn.mockRestore();
  });

  it("pauses each provider on its own 429 and reports quota once every provider is paused, without using up runs", async () => {
    const { runResearch, GeminiError, GroqError } = await load();
    state.gemini.mockRejectedValue(new GeminiError("rate_limited", "Gemini quota or rate limit reached", 120));
    state.groq.mockRejectedValue(new GroqError("rate_limited", "Groq quota or rate limit reached", 20));

    await expect(runResearch(request("bonk"), "v1", null)).rejects.toMatchObject({ kind: "quota", retryAfterSeconds: 20 });
    expect(state.gemini).toHaveBeenCalledTimes(1);
    expect(state.groq).toHaveBeenCalledTimes(1);

    // Both paused: rejected before any model call, more often than the hourly per-visitor limit allows.
    for (let i = 0; i < 6; i += 1) {
      await expect(runResearch(request(`other-${i}`), "v2", null)).rejects.toMatchObject({ kind: "quota" });
    }
    expect(state.gemini).toHaveBeenCalledTimes(1);
    expect(state.groq).toHaveBeenCalledTimes(1);
  });

  it("does not charge a visitor whose providers are all paused", async () => {
    const { runResearch, GroqError } = await load();
    state.groq.mockRejectedValueOnce(new GroqError("rate_limited", "Groq quota or rate limit reached", 60));
    // This run reached Groq, so it counts.
    await expect(runResearch(request("bonk"), "eu", "DE")).rejects.toMatchObject({ kind: "quota", retryAfterSeconds: 60 });
    // Groq is paused: these never reach a model and cost nothing.
    for (let i = 0; i < 3; i += 1) {
      await expect(runResearch(request(`eu-${i}`), "eu", "DE")).rejects.toMatchObject({ kind: "quota" });
    }
    // The same visitor from outside the restricted region gets Gemini, with 3 of 5 runs left (one used before, one now).
    const result = await runResearch(request("wif"), "eu", "US");
    expect(result.run.model).toBe(GEMINI_MODEL);
    expect(result.remainingThisHour).toBe(3);
  });
});

const MINT_A = "So11111111111111111111111111111111111111112";
const MINT_B = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const compare = (...tokenIds: string[]): AiResearchRequest => ({ template: "compare", tokenIds, language: "en" });

describe("research cost rules", () => {
  it("rejects a request with an unknown id before reserving a run or loading any token", async () => {
    const { runResearch } = await load();
    state.check.mockImplementation((id) => (id === "bogus-coin" ? "unknown" : "known"));
    // More attempts than the hourly allowance: none of them is charged or loads anything.
    for (let i = 0; i < 8; i += 1) {
      await expect(runResearch(compare("bonk", "wif", "jup", "pyth", "bogus-coin"), "v1", null)).rejects.toMatchObject({
        kind: "bad_request",
        message: "Token not found: bogus-coin",
      });
    }
    expect(state.getToken).not.toHaveBeenCalled();
    expect(state.gemini).not.toHaveBeenCalled();
    const { remainingThisHour } = await runResearch(request("bonk"), "v1", null);
    expect(remainingThisHour).toBe(4);
  });

  it("does not look up coin ids the token list cannot confirm yet, and allows one unlisted mint per run", async () => {
    let service = await load();
    state.check.mockImplementation((id) => (id === "brand-new-coin" ? "unverified" : "known"));
    await expect(service.runResearch(compare("bonk", "brand-new-coin"), "v1", null)).rejects.toMatchObject({ kind: "upstream" });
    expect(state.getToken).not.toHaveBeenCalled();

    service = await load();
    state.check.mockImplementation((id) => (id === MINT_A || id === MINT_B ? "unverified" : "known"));
    await expect(service.runResearch(compare(MINT_A, MINT_B), "v1", null)).rejects.toMatchObject({ kind: "bad_request" });
    expect(state.getToken).not.toHaveBeenCalled();

    const { run } = await service.runResearch(compare("bonk", MINT_A), "v1", null);
    expect(run.tokens.map((token) => token.id)).toEqual(["bonk", MINT_A]);
    expect(state.getToken).toHaveBeenCalledWith(MINT_A);
  });

  it("charges a run that loaded token data even when it fails afterwards (no free token loads)", async () => {
    const { runResearch } = await load();
    // The unlisted mint turns out not to exist after the other tokens were loaded.
    state.check.mockImplementation((id) => (id === MINT_A ? "unverified" : "known"));
    state.getToken.mockImplementation(async (id: string) => (id === MINT_A ? null : { ...TOKENS[0], id }));
    for (let i = 0; i < 5; i += 1) {
      await expect(runResearch(compare("bonk", "wif", MINT_A), "v1", null)).rejects.toMatchObject({ kind: "bad_request" });
    }
    // Five failed runs used up the hour: the sixth is refused before loading anything.
    const loads = state.getToken.mock.calls.length;
    await expect(runResearch(compare("bonk", "wif", MINT_A), "v1", null)).rejects.toMatchObject({ kind: "rate_limited" });
    expect(state.getToken.mock.calls.length).toBe(loads);
    expect(state.gemini).not.toHaveBeenCalled();
  });

  it("charges a run whose market data failed to load", async () => {
    const { runResearch } = await load();
    const { CoinGeckoError } = await import("@/lib/data/coingecko/client");
    state.getToken.mockRejectedValueOnce(new CoinGeckoError("rate_limited", "CoinGecko rate limit reached"));
    await expect(runResearch(request("bonk"), "v1", null)).rejects.toMatchObject({ kind: "upstream" });
    const { remainingThisHour } = await runResearch(request("wif"), "v1", null);
    expect(remainingThisHour).toBe(3);
  });

  it("passes the run's deadline to the model and stops when no time is left", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.parse("2026-12-09T10:00:00.000Z"));
      const { runResearch, RESEARCH_BUDGET_MS } = await load();
      await runResearch(request("bonk"), "v1", null);
      const options = state.gemini.mock.calls[0]?.[0] as { deadline?: number };
      expect(options.deadline).toBe(Date.parse("2026-12-09T10:00:00.000Z") + RESEARCH_BUDGET_MS);

      // Token data that takes the whole budget: no model call is started.
      state.getToken.mockImplementation(async (id: string) => {
        vi.setSystemTime(Date.now() + RESEARCH_BUDGET_MS);
        return { ...TOKENS[0], id };
      });
      await expect(runResearch(request("wif"), "v2", null)).rejects.toMatchObject({ kind: "upstream" });
      expect(state.gemini).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
