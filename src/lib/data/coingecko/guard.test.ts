import { afterEach, describe, expect, it, vi } from "vitest";
import { CoinGeckoError, PAUSED_MESSAGE, type CoinGeckoClient, type RequestOptions } from "@/lib/data/coingecko/client";
import { coinGeckoPausedFor, guardClient, resetCoinGeckoPauseForTests } from "@/lib/data/coingecko/guard";

/**
 * The shared circuit breaker. Fake upstream clients only; the cache-only
 * behaviour of the real client (aborted signal, same cache key) is tested in
 * client.test.ts.
 */

type Get = (path: string, query?: unknown, options?: RequestOptions) => Promise<{ data: unknown; fetchedAt: string }>;

const OK = { data: { ok: true }, fetchedAt: "2026-12-09T10:00:00.000Z" };

/** Answers from a pretend Data Cache in cache-only mode, otherwise from "upstream". */
function fakeClient(cached: ReadonlySet<string>, upstream: () => Promise<typeof OK>) {
  const get = vi.fn<Get>((path, _query, options) => {
    if (options?.cacheOnly) {
      return cached.has(path) ? Promise.resolve(OK) : Promise.reject(new CoinGeckoError("rate_limited", `${PAUSED_MESSAGE} (${path})`));
    }
    return upstream();
  });
  return { get, client: { get: get as unknown as CoinGeckoClient["get"] } };
}

afterEach(() => {
  resetCoinGeckoPauseForTests();
  vi.useRealTimers();
});

describe("guardClient", () => {
  it("pauses after a rate limit, but still serves what the Data Cache holds during the pause", async () => {
    let fail = true;
    const { get, client } = fakeClient(new Set(["/coins/markets"]), () =>
      fail ? Promise.reject(new CoinGeckoError("rate_limited", "CoinGecko rate limit reached (/simple/price)")) : Promise.resolve(OK),
    );
    const onError = vi.fn();
    const guarded = guardClient(client, onError);

    await expect(guarded.get("/simple/price")).rejects.toMatchObject({ kind: "rate_limited" });
    expect(coinGeckoPausedFor()).toBeGreaterThan(55_000);
    expect(onError).toHaveBeenCalledTimes(1);

    fail = false;
    // A cached read still answers during the pause...
    await expect(guarded.get("/coins/markets", { page: 1 }, { revalidateSeconds: 600 })).resolves.toEqual(OK);
    expect(get).toHaveBeenLastCalledWith("/coins/markets", { page: 1 }, { revalidateSeconds: 600, cacheOnly: true });
    // ...while one that would go upstream fails fast, without extending the pause or being logged.
    const pausedFor = coinGeckoPausedFor();
    await expect(guarded.get("/coins/solana", undefined, { revalidateSeconds: 600 })).rejects.toThrow(PAUSED_MESSAGE);
    expect(coinGeckoPausedFor()).toBeLessThanOrEqual(pausedFor);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("calls upstream normally again once the pause is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-09T10:00:00.000Z"));
    let fail = true;
    const { get, client } = fakeClient(new Set(), () =>
      fail ? Promise.reject(new CoinGeckoError("unauthorized", "CoinGecko rejected the API key")) : Promise.resolve(OK),
    );
    const guarded = guardClient(client);
    await expect(guarded.get("/coins/markets")).rejects.toMatchObject({ kind: "unauthorized" });
    fail = false;
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    await expect(guarded.get("/coins/markets", undefined, { revalidateSeconds: 600 })).resolves.toEqual(OK);
    expect(get).toHaveBeenLastCalledWith("/coins/markets", undefined, { revalidateSeconds: 600 });
  });

  it("does not pause for errors a retry cannot fix elsewhere (not found, bad request)", async () => {
    const { client } = fakeClient(new Set(), () => Promise.reject(new CoinGeckoError("not_found", "Not found on CoinGecko (/coins/x)")));
    await expect(guardClient(client).get("/coins/x")).rejects.toMatchObject({ kind: "not_found" });
    expect(coinGeckoPausedFor()).toBe(0);
  });
});
