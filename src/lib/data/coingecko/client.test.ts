import { describe, expect, it, vi } from "vitest";
import {
  CoinGeckoError,
  coinGeckoFromEnv,
  createCoinGeckoClient,
  errorFromResponse,
  PAUSED_MESSAGE,
  withBudget,
  type CoinGeckoClient,
  type CoinGeckoClientOptions,
} from "@/lib/data/coingecko/client";

const KEY = "CG-test-key-not-real";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function setup(responses: Array<Response | Error>, options: Partial<CoinGeckoClientOptions> = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  const sleeps: number[] = [];
  const client = createCoinGeckoClient({
    apiKey: KEY,
    fetchImpl,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => Date.parse("2026-12-07T12:00:00.000Z"),
    ...options,
  });
  return { client, calls, sleeps };
}

async function caught(promise: Promise<unknown>): Promise<CoinGeckoError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CoinGeckoError) return error;
    throw error;
  }
  throw new Error("expected a CoinGeckoError");
}

describe("createCoinGeckoClient", () => {
  it("sends the key only in the header and builds the Pro URL with query params", async () => {
    const { client, calls } = setup([jsonResponse(200, { data: [] })]);
    const result = await client.get("/onchain/networks/solana/trending_pools", { page: 2, include: "base_token", skip: undefined });
    expect(result.data).toEqual({ data: [] });
    expect(result.fetchedAt).toBe("2026-12-07T12:00:00.000Z");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "https://pro-api.coingecko.com/api/v3/onchain/networks/solana/trending_pools?page=2&include=base_token",
    );
    expect(calls[0].url).not.toContain(KEY);
    expect((calls[0].init.headers as Record<string, string>)["x-cg-pro-api-key"]).toBe(KEY);
  });

  it("asks Next to cache responses for five minutes by default", async () => {
    const { client, calls } = setup([jsonResponse(200, {})]);
    await client.get("/key");
    expect((calls[0].init as RequestInit & { next?: { revalidate?: number } }).next).toEqual({ revalidate: 300 });
  });

  it("retries a 429 using Retry-After, then succeeds", async () => {
    const { client, calls, sleeps } = setup([
      jsonResponse(429, { status: { error_code: 429, error_message: "Too many" } }, { "retry-after": "2" }),
      jsonResponse(200, { ok: true }),
    ]);
    await expect(client.get("/key")).resolves.toMatchObject({ data: { ok: true } });
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([2000]);
  });

  it("backs off exponentially on 5xx and network errors, then gives up", async () => {
    const { client, calls, sleeps } = setup([
      jsonResponse(502, {}),
      new TypeError("fetch failed"),
      jsonResponse(503, {}),
    ]);
    const error = await caught(client.get("/key"));
    expect(error.kind).toBe("upstream");
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  it("does not retry errors that cannot succeed on retry", async () => {
    const { client, calls } = setup([jsonResponse(401, { status: { error_code: 10002, error_message: "Missing key" } })]);
    const error = await caught(client.get("/key"));
    expect(error.kind).toBe("unauthorized");
    expect(calls).toHaveLength(1);
  });

  it("maps a timeout to a retryable timeout error", async () => {
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    const { client, calls } = setup([timeout, timeout, timeout]);
    const error = await caught(client.get("/key"));
    expect(error.kind).toBe("timeout");
    expect(error.retryable).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("rejects a non-JSON success body", async () => {
    const { client } = setup([new Response("<html>oops</html>", { status: 200 })]);
    expect((await caught(client.get("/key"))).kind).toBe("invalid_response");
  });

  it("never puts the key in an error message", async () => {
    const { client } = setup([jsonResponse(400, { status: { error_code: 10014, error_message: "per_page must be an integer" } })]);
    const error = await caught(client.get("/onchain/pools/megafilter", { per_page: "x" }));
    expect(error.kind).toBe("bad_request");
    expect(error.message).not.toContain(KEY);
    expect(error.message).toContain("per_page must be an integer");
  });

  it("refuses an empty key and a path without a leading slash", async () => {
    expect(() => createCoinGeckoClient({ apiKey: "   " })).toThrow(CoinGeckoError);
    const { client } = setup([]);
    expect((await caught(client.get("key"))).kind).toBe("bad_request");
  });
});

describe("errorFromResponse", () => {
  it("maps CoinGecko codes and HTTP statuses to stable kinds", () => {
    expect(errorFromResponse(403, { status: { error_code: 10005 } }, "/x", null).kind).toBe("plan_restricted");
    expect(errorFromResponse(401, { status: { error_code: 10010 } }, "/x", null).kind).toBe("unauthorized");
    expect(errorFromResponse(401, {}, "/x", null).kind).toBe("unauthorized");
    expect(errorFromResponse(403, {}, "/x", null).kind).toBe("forbidden");
    expect(errorFromResponse(404, {}, "/x", null).kind).toBe("not_found");
    expect(errorFromResponse(408, {}, "/x", null).kind).toBe("timeout");
    expect(errorFromResponse(500, {}, "/x", null).kind).toBe("upstream");
    expect(errorFromResponse(422, { error: "bad" }, "/x", null).kind).toBe("bad_request");
  });

  it("reads Retry-After and caps it at a minute", () => {
    expect(errorFromResponse(429, {}, "/x", "5").retryAfterMs).toBe(5000);
    expect(errorFromResponse(429, {}, "/x", "999").retryAfterMs).toBe(60_000);
    expect(errorFromResponse(429, {}, "/x", null).retryAfterMs).toBeNull();
  });
});

describe("coinGeckoFromEnv", () => {
  it("returns null without a key so the app stays on demo data", () => {
    expect(coinGeckoFromEnv({})).toBeNull();
    expect(coinGeckoFromEnv({ COINGECKO_API_KEY: "  " })).toBeNull();
  });

  it("returns a client when the key is set", () => {
    expect(coinGeckoFromEnv({ COINGECKO_API_KEY: KEY })).not.toBeNull();
  });
});

describe("per-request options", () => {
  it("overrides cache lifetime and can disable caching", async () => {
    const { client, calls } = setup([jsonResponse(200, {}), jsonResponse(200, {})]);
    await client.get("/key", undefined, { revalidateSeconds: 3600 });
    await client.get("/coins/list", undefined, { revalidateSeconds: 0 });
    const first = calls[0].init as RequestInit & { next?: { revalidate?: number } };
    const second = calls[1].init as RequestInit & { next?: { revalidate?: number } };
    expect(first.next).toEqual({ revalidate: 3600 });
    expect(second.next).toBeUndefined();
    expect(second.cache).toBe("no-store");
  });
});

describe("cache-only requests (the guard's pause)", () => {
  it("keeps the cache key (same URL, headers and revalidate) but sends an already-aborted signal", async () => {
    const { client, calls } = setup([jsonResponse(200, { cached: true })]);
    await expect(client.get("/coins/markets", { page: 1 }, { revalidateSeconds: 600, cacheOnly: true })).resolves.toMatchObject({
      data: { cached: true },
    });
    const init = calls[0].init as RequestInit & { next?: { revalidate?: number } };
    expect(calls[0].url).toBe("https://pro-api.coingecko.com/api/v3/coins/markets?page=1");
    expect(init.next).toEqual({ revalidate: 600 });
    expect(init.cache).toBeUndefined();
    expect((init.headers as Record<string, string>)["x-cg-pro-api-key"]).toBe(KEY);
    expect(init.signal?.aborted).toBe(true);
  });

  it("fails at once on a cache miss, without retrying", async () => {
    const abort = Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
    const { client, calls, sleeps } = setup([abort, jsonResponse(200, {})]);
    const error = await caught(client.get("/coins/markets", undefined, { revalidateSeconds: 600, cacheOnly: true }));
    expect(error.kind).toBe("rate_limited");
    expect(error.message).toContain(PAUSED_MESSAGE);
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("never fetches an uncached request", async () => {
    const { client, calls } = setup([jsonResponse(200, {})]);
    const error = await caught(client.get("/coins/list", undefined, { revalidateSeconds: 0, cacheOnly: true }));
    expect(error.message).toContain(PAUSED_MESSAGE);
    expect(calls).toHaveLength(0);
  });
});

describe("time budget", () => {
  it("does not wait for a Retry-After longer than the time left, and fails at once instead", async () => {
    const start = Date.parse("2026-12-07T12:00:00.000Z");
    const { client, calls, sleeps } = setup([jsonResponse(429, {}, { "retry-after": "30" }), jsonResponse(200, { ok: true })]);
    const error = await caught(client.get("/key", undefined, { deadline: start + 10_000 }));
    expect(error.kind).toBe("rate_limited");
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("caps each attempt's timeout at the time left and refuses to start after the deadline", async () => {
    let clock = Date.parse("2026-12-07T12:00:00.000Z");
    const deadline = clock + 2_000;
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { client, calls } = setup([jsonResponse(200, {})], { now: () => clock });
    await client.get("/key", undefined, { deadline, timeoutMs: 60_000 });
    expect(timeout).toHaveBeenLastCalledWith(2_000);
    clock = deadline;
    expect((await caught(client.get("/key", undefined, { deadline }))).kind).toBe("timeout");
    expect(calls).toHaveLength(1);
    timeout.mockRestore();
  });

  it("withBudget limits retries and passes the earlier deadline", async () => {
    const start = Date.parse("2026-12-07T12:00:00.000Z");
    const { client, calls, sleeps } = setup([jsonResponse(502, {}), jsonResponse(502, {}), jsonResponse(200, {})]);
    const page = withBudget(client, start + 25_000, 1);
    expect(page.deadline).toBe(start + 25_000);
    expect((await caught(page.get("/key"))).kind).toBe("upstream");
    expect(calls).toHaveLength(2); // one retry, not the client's default two
    expect(sleeps).toEqual([500]);

    const inner = vi.fn(async () => ({ data: {}, fetchedAt: "2026-12-07T12:00:00.000Z" }));
    await withBudget({ get: inner as unknown as CoinGeckoClient["get"] }, start + 25_000).get("/x", undefined, { deadline: start + 5_000, maxRetries: 3 });
    expect(inner).toHaveBeenCalledWith("/x", undefined, { deadline: start + 5_000, maxRetries: 1 });
  });
});
