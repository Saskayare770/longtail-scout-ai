import { afterEach, describe, expect, it, vi } from "vitest";
import { CoinGeckoError, PAUSED_MESSAGE, type CoinGeckoClient, type CoinGeckoResult } from "@/lib/data/coingecko/client";
import { guardClient, resetCoinGeckoPauseForTests } from "@/lib/data/coingecko/guard";
import { FX_RATES } from "@/lib/currency";
import {
  createFxSource,
  fiatRatesFrom,
  FX_FRESH_MS,
  FX_MAX_STALE_MS,
  FX_RETRY_AFTER_FAILURE_MS,
  getFxRates,
  type FxSnapshot,
  type FxSourceOptions,
} from "@/lib/data/fx";

// Invented fixtures; no test reaches CoinGecko.
const START = Date.parse("2026-12-08T12:00:00.000Z");
const OBSERVED = "2026-12-08T11:59:00.000Z";

const SIMULATED: FxSnapshot = { rates: FX_RATES, asOf: null, live: false, fallback: "simulated" };
const UNAVAILABLE: FxSnapshot = { rates: FX_RATES, asOf: null, live: false, fallback: "unavailable" };

/** Live data without live EUR/GBP: the fixed EUR/GBP with the live SOL rate, not live. */
function fiatUnavailable(solPriceUsd: number): FxSnapshot {
  return {
    rates: { USD: 1, EUR: FX_RATES.EUR, GBP: FX_RATES.GBP, SOL: 1 / solPriceUsd },
    asOf: null,
    live: false,
    fallback: "fiat_unavailable",
  };
}

afterEach(() => resetCoinGeckoPauseForTests());

function body(usd: unknown = 100_000, eur: unknown = 92_000, gbp: unknown = 79_000) {
  return { rates: { btc: { value: 1 }, usd: { value: usd }, eur: { value: eur }, gbp: { value: gbp } } };
}

function answer(data: unknown = body(), fetchedAt = OBSERVED): Promise<CoinGeckoResult<unknown>> {
  return Promise.resolve({ data, fetchedAt });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const flush = () => new Promise((done) => setTimeout(done, 0));

function setup(impl: () => Promise<CoinGeckoResult<unknown>>, extra: Partial<FxSourceOptions> = {}) {
  let clock = START;
  const get = vi.fn(impl);
  const client = { get: get as unknown as CoinGeckoClient["get"] };
  const keepAlive = vi.fn();
  const log = vi.fn();
  const source = createFxSource({ client: () => client, now: () => clock, waitMs: 20, keepAlive, log, ...extra });
  return {
    source,
    get,
    keepAlive,
    log,
    advance(ms: number) {
      clock += ms;
    },
  };
}

describe("fiatRatesFrom", () => {
  it("derives EUR and GBP per USD from BTC-based rates", () => {
    const rates = fiatRatesFrom(body());
    expect(rates?.EUR).toBeCloseTo(0.92, 10);
    expect(rates?.GBP).toBeCloseTo(0.79, 10);
  });

  it("accepts the band edges", () => {
    expect(fiatRatesFrom(body(100, 50, 40))).not.toBeNull();
    expect(fiatRatesFrom(body(100, 200, 200))).not.toBeNull();
  });

  it.each([
    ["EUR above its band", body(100_000, 250_000, 79_000)],
    ["EUR below its band", body(100_000, 40_000, 79_000)],
    ["GBP above its band", body(100_000, 92_000, 210_000)],
    ["GBP below its band", body(100_000, 92_000, 30_000)],
    ["a missing usd rate", { rates: { eur: { value: 92_000 }, gbp: { value: 79_000 } } }],
    ["a zero usd rate", body(0)],
    ["a negative rate", body(100_000, -92_000)],
    ["a non-finite rate", body(100_000, 92_000, Number.POSITIVE_INFINITY)],
    ["a NaN rate", body(Number.NaN)],
    ["a string rate", body("100000")],
    ["no rates object", { data: {} }],
    ["a null body", null],
    ["an array body", []],
  ])("rejects the whole answer for %s", (_label, input) => {
    expect(fiatRatesFrom(input)).toBeNull();
  });
});

describe("FX source", () => {
  it("returns the labelled fixed table on simulated data and never calls CoinGecko", async () => {
    const { source, get } = setup(() => answer());
    const fx = await source.get(false, 250);
    expect(fx).toEqual(SIMULATED);
    expect(get).not.toHaveBeenCalled();
  });

  it("builds live rates: SOL from the live price, EUR/GBP from /exchange_rates, asOf from the response", async () => {
    const { source, get } = setup(() => answer());
    const fx = await source.get(true, 250);
    expect(fx.live).toBe(true);
    expect(fx.fallback).toBeNull();
    expect(fx.asOf).toBe(OBSERVED);
    expect(fx.rates.USD).toBe(1);
    expect(fx.rates.EUR).toBeCloseTo(0.92, 10);
    expect(fx.rates.GBP).toBeCloseTo(0.79, 10);
    expect(fx.rates.SOL).toBeCloseTo(1 / 250, 12);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]).toEqual(["/exchange_rates", undefined, expect.objectContaining({ revalidateSeconds: 600 })]);
  });

  it("memoises for 10 minutes, then refreshes", async () => {
    const { source, get, advance } = setup(() => answer());
    await source.get(true, 250);
    advance(FX_FRESH_MS - 1);
    await source.get(true, 251);
    expect(get).toHaveBeenCalledTimes(1);
    advance(1);
    await source.get(true, 251);
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight request across concurrent callers", async () => {
    const pending = deferred<CoinGeckoResult<unknown>>();
    const { source, get } = setup(() => pending.promise, { waitMs: 1_000 });
    const calls = [source.get(true, 250), source.get(true, 250), source.get(true, 250)];
    pending.resolve({ data: body(), fetchedAt: OBSERVED });
    const results = await Promise.all(calls);
    expect(get).toHaveBeenCalledTimes(1);
    for (const fx of results) expect(fx.live).toBe(true);
  });

  it("answers with fixed EUR/GBP and the live SOL rate when nothing is ready within the wait, and keeps the refresh alive", async () => {
    const pending = deferred<CoinGeckoResult<unknown>>();
    const { source, get, keepAlive } = setup(() => pending.promise);
    const first = await source.get(true, 250);
    expect(first).toEqual(fiatUnavailable(250));
    expect(first.rates.SOL).not.toBe(FX_RATES.SOL);
    expect(keepAlive).toHaveBeenCalledTimes(1);
    pending.resolve({ data: body(), fetchedAt: OBSERVED });
    await flush();
    const second = await source.get(true, 250);
    expect(second.live).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("serves the last good value without waiting while a refresh runs", async () => {
    let next: () => Promise<CoinGeckoResult<unknown>> = () => answer();
    const { source, keepAlive, advance } = setup(() => next());
    await source.get(true, 250);
    const slow = deferred<CoinGeckoResult<unknown>>();
    next = () => slow.promise;
    advance(FX_FRESH_MS);
    const stale = await source.get(true, 250);
    expect(stale.live).toBe(true);
    expect(stale.asOf).toBe(OBSERVED);
    expect(keepAlive).toHaveBeenCalled();
    slow.resolve({ data: body(100_000, 90_000, 78_000), fetchedAt: "2026-12-08T12:09:00.000Z" });
    await flush();
    const fresh = await source.get(true, 250);
    expect(fresh.rates.EUR).toBeCloseTo(0.9, 10);
    expect(fresh.asOf).toBe("2026-12-08T12:09:00.000Z");
  });

  describe("fallback order", () => {
    it("keeps the live SOL rate with fixed EUR/GBP, not live, when the first fetch fails", async () => {
      const { source, log } = setup(() => Promise.reject(new CoinGeckoError("upstream", "CoinGecko server error 502 (/exchange_rates)")));
      const fx = await source.get(true, 250);
      expect(fx).toEqual(fiatUnavailable(250));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("upstream"));
    });

    it("keeps following the live SOL price during the pause after a failed refresh", async () => {
      const { source, get, advance } = setup(() => Promise.reject(new CoinGeckoError("timeout", "timed out")));
      await source.get(true, 250);
      advance(60_000);
      const fx = await source.get(true, 200);
      expect(get).toHaveBeenCalledTimes(1);
      expect(fx).toEqual(fiatUnavailable(200));
    });

    it("keeps the last good value and its asOf when a refresh fails", async () => {
      let fail = false;
      const { source, advance } = setup(() => (fail ? Promise.reject(new CoinGeckoError("timeout", "timed out")) : answer()));
      await source.get(true, 250);
      fail = true;
      advance(FX_FRESH_MS);
      await source.get(true, 250);
      await flush();
      const fx = await source.get(true, 250);
      expect(fx.live).toBe(true);
      expect(fx.asOf).toBe(OBSERVED);
      expect(fx.rates.EUR).toBeCloseTo(0.92, 10);
    });

    it("rejects an out-of-band answer whole and keeps the last good value", async () => {
      let data: unknown = body();
      const { source, advance, log } = setup(() => answer(data));
      await source.get(true, 250);
      data = body(100_000, 500_000, 79_000);
      advance(FX_FRESH_MS);
      await source.get(true, 250);
      await flush();
      const fx = await source.get(true, 250);
      expect(fx.rates.EUR).toBeCloseTo(0.92, 10);
      expect(fx.asOf).toBe(OBSERVED);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("invalid_response"));
    });

    it("stops serving a last good value older than 24 hours", async () => {
      let fail = false;
      const { source, advance } = setup(() => (fail ? Promise.reject(new CoinGeckoError("network", "down")) : answer()));
      await source.get(true, 250);
      fail = true;
      // OBSERVED is one minute before START, so this is just past 24 h since the observation.
      advance(FX_MAX_STALE_MS - 60_000 + 1);
      const fx = await source.get(true, 250);
      expect(fx).toEqual(fiatUnavailable(250));
    });

    it("waits 5 minutes after a failure before asking CoinGecko again", async () => {
      const { source, get, advance } = setup(() => Promise.reject(new CoinGeckoError("rate_limited", "limited")));
      await source.get(true, 250);
      advance(FX_RETRY_AFTER_FAILURE_MS - 1);
      await source.get(true, 250);
      expect(get).toHaveBeenCalledTimes(1);
      advance(1);
      await source.get(true, 250);
      expect(get).toHaveBeenCalledTimes(2);
    });

    it("shares the CoinGecko pause: exchange rates are only read from the cache while other CoinGecko calls are paused", async () => {
      const market = guardClient({ get: () => Promise.reject(new CoinGeckoError("unauthorized", "CoinGecko rejected the API key")) });
      await expect(market.get("/coins/markets")).rejects.toThrow();
      // Behaves like the real client: a cache-only request that is not cached fails without reaching CoinGecko.
      const upstream = vi.fn((_path: string, _query?: unknown, options?: { cacheOnly?: boolean }) =>
        options?.cacheOnly ? Promise.reject(new CoinGeckoError("rate_limited", `${PAUSED_MESSAGE} (/exchange_rates)`)) : answer(),
      );
      const log = vi.fn();
      const source = createFxSource({
        client: () => guardClient({ get: upstream as unknown as CoinGeckoClient["get"] }),
        now: () => START,
        waitMs: 20,
        keepAlive: vi.fn(),
        log,
      });
      const fx = await source.get(true, 250);
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(upstream.mock.calls[0]?.[2]).toMatchObject({ cacheOnly: true });
      expect(fx).toEqual(fiatUnavailable(250));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("paused"));
    });
  });

  describe("SOL price", () => {
    it.each([null, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, 0.5, 1e9])(
      "never builds live rates from a missing or implausible SOL price (%s)",
      async (price) => {
        const { source } = setup(() => answer());
        const fx = await source.get(true, price);
        // Live data, but no usable rate for SOL: the fixed table, labelled unavailable (not simulated).
        expect(fx).toEqual(UNAVAILABLE);
      },
    );

    it("stops using a SOL price older than 24 hours", async () => {
      let fail = false;
      const { source, advance } = setup(() => (fail ? Promise.reject(new CoinGeckoError("network", "down")) : answer()));
      await source.get(true, 250);
      fail = true;
      advance(FX_MAX_STALE_MS + 1);
      expect(await source.get(true, null)).toEqual(UNAVAILABLE);
    });

    it("reuses the last good SOL price, and its time, when the current one is missing", async () => {
      const { source, advance } = setup(() => answer(body(), "2026-12-08T12:00:00.000Z"));
      await source.get(true, 200);
      advance(5 * 60_000);
      const fx = await source.get(true, null);
      expect(fx.live).toBe(true);
      expect(fx.rates.SOL).toBeCloseTo(1 / 200, 12);
      expect(fx.asOf).toBe("2026-12-08T12:00:00.000Z");
    });
  });

  it("never throws into the caller", async () => {
    const throwing = createFxSource({
      client: () => {
        throw new Error("boom");
      },
      log: () => undefined,
    });
    await expect(throwing.get(true, 250)).resolves.toEqual(fiatUnavailable(250));
    const unconfigured = createFxSource({ client: () => null });
    await expect(unconfigured.get(true, 250)).resolves.toEqual(fiatUnavailable(250));
    await expect(unconfigured.get(false, 250)).resolves.toEqual(SIMULATED);
  });

  it("getFxRates serves the fixed table for simulated data", async () => {
    await expect(getFxRates(false, 182.4)).resolves.toEqual(SIMULATED);
  });
});
