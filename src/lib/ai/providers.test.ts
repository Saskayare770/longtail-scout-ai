import { afterEach, describe, expect, it, vi } from "vitest";
import { GEMINI_MODEL } from "@/lib/ai/gemini";
import { GROQ_MODEL } from "@/lib/ai/groq";
import { ResearchLimiter } from "@/lib/ai/limits";
import { configuredProviders, countryFromHeaders, normalizeCountry, PROVIDERS, ProviderError, providerOrder } from "@/lib/ai/providers";

const both = { gemini: true, groq: true };
const geminiOnly = { gemini: true, groq: false };
const groqOnly = { gemini: false, groq: true };
const none = { gemini: false, groq: false };

describe("provider order", () => {
  it("sends EEA, UK and Swiss visitors to Groq only", () => {
    for (const country of ["DE", "FR", "IE", "NL", "SE", "RE", "NO", "IS", "LI", "GB", "UK", "CH", "de", " ch "]) {
      expect(providerOrder(country, both), country).toEqual(["groq"]);
      expect(providerOrder(country, groqOnly), country).toEqual(["groq"]);
      // Gemini is not their fallback: with only a Gemini key nobody may serve them.
      expect(providerOrder(country, geminiOnly), country).toEqual([]);
    }
  });

  it("tries Gemini first, then Groq, everywhere else and when the country is unknown", () => {
    for (const country of ["US", "SO", "KE", "TR", "AE", "JP", null, undefined, "", "XX", "T1", "not-a-country"]) {
      expect(providerOrder(country, both), String(country)).toEqual(["gemini", "groq"]);
      expect(providerOrder(country, geminiOnly), String(country)).toEqual(["gemini"]);
      expect(providerOrder(country, groqOnly), String(country)).toEqual(["groq"]);
    }
  });

  it("returns nothing when no provider is configured", () => {
    expect(providerOrder("US", none)).toEqual([]);
    expect(providerOrder("DE", none)).toEqual([]);
    expect(providerOrder(null, none)).toEqual([]);
  });
});

describe("visitor country", () => {
  const headers = (values: Record<string, string>) => new Headers(values);

  it("reads Vercel's header first, then Cloudflare's, and ignores unknown or malformed codes", () => {
    expect(countryFromHeaders(headers({ "x-vercel-ip-country": "de" }))).toBe("DE");
    expect(countryFromHeaders(headers({ "cf-ipcountry": "CH" }))).toBe("CH");
    expect(countryFromHeaders(headers({ "x-vercel-ip-country": "US", "cf-ipcountry": "DE" }))).toBe("US");
    expect(countryFromHeaders(headers({ "x-vercel-ip-country": "", "cf-ipcountry": "GB" }))).toBe("GB");
    expect(countryFromHeaders(headers({ "cf-ipcountry": "XX" }))).toBeNull();
    expect(countryFromHeaders(headers({ "cf-ipcountry": "T1" }))).toBeNull();
    expect(countryFromHeaders(headers({}))).toBeNull();
    expect(normalizeCountry("DEU")).toBeNull();
  });
});

describe("provider wrappers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("report configuration and pinned models", () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "k");
    expect(configuredProviders()).toEqual(groqOnly);
    expect(PROVIDERS.gemini.model).toBe(GEMINI_MODEL);
    expect(PROVIDERS.groq.model).toBe(GROQ_MODEL);
  });

  it("turn each client's failure into a ProviderError that names the provider", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k1");
    vi.stubEnv("GROQ_API_KEY", "k2");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 429, headers: { "retry-after": "9" } })),
    );
    const gemini = await PROVIDERS.gemini.generate("s", "u").catch((error: unknown) => error);
    expect(gemini).toBeInstanceOf(ProviderError);
    expect(gemini).toMatchObject({ provider: "gemini", kind: "rate_limited", retryAfterSeconds: 9 });
    const groq = await PROVIDERS.groq.generate("s", "u").catch((error: unknown) => error);
    expect(groq).toBeInstanceOf(ProviderError);
    expect(groq).toMatchObject({ provider: "groq", kind: "rate_limited", retryAfterSeconds: 9 });
  });
});

describe("per-provider pause", () => {
  it("pauses one provider without blocking runs or the other provider, and expires", () => {
    let now = Date.parse("2026-12-08T10:00:00Z");
    const limiter = new ResearchLimiter(undefined, () => now);
    limiter.pauseProvider("gemini", 60);
    expect(limiter.providerPausedFor("gemini")).toBe(60);
    expect(limiter.providerPausedFor("groq")).toBe(0);
    expect(limiter.acquire("v")).toHaveProperty("release");
    limiter.pauseProvider("gemini", 10); // a shorter pause never shortens a longer one
    expect(limiter.providerPausedFor("gemini")).toBe(60);
    now += 30_000;
    expect(limiter.providerPausedFor("gemini")).toBe(30);
    now += 30_001;
    expect(limiter.providerPausedFor("gemini")).toBe(0);
  });
});
