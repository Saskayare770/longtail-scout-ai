import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoinGeckoClient, RequestOptions } from "@/lib/data/coingecko/client";
import type { DexScreenerClient } from "@/lib/data/dexscreener/client";
import type { TokenFactsMap } from "@/lib/data/facts/reader";
import type { SolanaChain } from "@/lib/data/solana/chain";
import type { OnchainMint } from "@/lib/types";

/**
 * The live provider with fake CoinGecko and DexScreener clients: invented
 * fixtures, no network. unstable_cache is replaced by a small in-memory cache
 * that, like Next's, keeps only successful results (keyed by key parts and
 * arguments). Each test loads a fresh provider module (empty memos).
 */

const nextCache = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>, keyParts: string[]) =>
    async (...args: A): Promise<R> => {
      const key = JSON.stringify([keyParts, args]);
      if (nextCache.store.has(key)) return nextCache.store.get(key) as R;
      const value = await fn(...args);
      nextCache.store.set(key, value);
      return value;
    },
}));

const NOW = Date.parse("2026-12-09T10:00:00.000Z");
const PROVIDER_STATE = Symbol.for("longtail-scout.provider.state");
const MINT_BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_NEW = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const POOL_NEW = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";

const iso = (ms: number) => new Date(ms).toISOString();

type Call = { path: string; query?: Record<string, unknown>; options?: RequestOptions };

interface FakeOptions {
  /** When the market pages were produced upstream. */
  marketsAt?: () => number;
  solPriceAt?: () => number;
  newPoolsAt?: () => number;
  /** Sector pages ("category:page") that fail. */
  failingSectorPages?: Set<string>;
  /** When the /coins/bonk answer was produced, by request options (a cached copy can be old). */
  detailAt?: (options?: RequestOptions) => number;
  /** The /coins/bonk request without the cache fails. */
  uncachedDetailFails?: boolean;
  /** Rows of the all-chains /coins/markets page (the Bubbles screen's top coins). */
  topCoinRows?: Array<Record<string, unknown>>;
}

function fakeCoinGecko(options: FakeOptions = {}) {
  const calls: Call[] = [];
  const get = vi.fn(async (path: string, query?: Record<string, unknown>, requestOptions?: RequestOptions) => {
    calls.push({ path, query, options: requestOptions });
    const at = (fn?: () => number) => iso(fn ? fn() : Date.now());
    if (path === "/coins/markets" && query?.category === "solana-ecosystem") {
      const rows =
        query.page === 1
          ? [
              {
                id: "bonk",
                symbol: "bonk",
                name: "Bonk",
                current_price: 0.00002,
                market_cap: 1_500_000_000,
                total_volume: 120_000_000,
                price_change_percentage_24h_in_currency: 4.2,
              },
            ]
          : [];
      return { data: rows, fetchedAt: at(options.marketsAt) };
    }
    if (path === "/coins/markets" && query?.category === undefined) {
      return { data: options.topCoinRows ?? [], fetchedAt: at() };
    }
    if (path === "/coins/markets") {
      const key = `${String(query?.category)}:${String(query?.page)}`;
      if (options.failingSectorPages?.has(key)) {
        const { CoinGeckoError } = await import("@/lib/data/coingecko/client");
        throw new CoinGeckoError("upstream", `CoinGecko server error 502 (${key})`);
      }
      return { data: query?.category === "solana-meme-coins" && query.page === 1 ? [{ id: "bonk" }] : [], fetchedAt: at() };
    }
    if (path === "/coins/bonk") {
      if (options.uncachedDetailFails && requestOptions?.revalidateSeconds === 0) {
        const { CoinGeckoError } = await import("@/lib/data/coingecko/client");
        throw new CoinGeckoError("timeout", "CoinGecko did not answer in time");
      }
      const producedAt = options.detailAt?.(requestOptions) ?? Date.now();
      return {
        data: {
          id: "bonk",
          symbol: "bonk",
          name: "Bonk",
          platforms: { solana: MINT_BONK },
          market_data: {
            current_price: { usd: producedAt === Date.now() ? 0.00003 : 0.00002 },
            market_cap: { usd: 1_500_000_000 },
            total_volume: { usd: 120_000_000 },
            last_updated: iso(producedAt),
          },
        },
        fetchedAt: iso(producedAt),
      };
    }
    if (path === "/coins/list") return { data: [{ id: "bonk", platforms: { solana: MINT_BONK } }], fetchedAt: at() };
    if (path === "/simple/price") return { data: { solana: { usd: 180, usd_24h_change: 1.5 } }, fetchedAt: at(options.solPriceAt) };
    if (path === "/coins/solana/market_chart") return { data: { prices: [], total_volumes: [] }, fetchedAt: at() };
    if (path === "/onchain/networks/solana/new_pools") return { data: { data: [] }, fetchedAt: at(options.newPoolsAt) };
    if (path.startsWith("/onchain/networks/solana/trending_pools") || path.includes("/tokens/multi/")) {
      return { data: { data: [] }, fetchedAt: at() };
    }
    if (path === `/onchain/networks/solana/tokens/${MINT_NEW}`) {
      return {
        data: {
          data: { id: `solana_${MINT_NEW}`, attributes: { address: MINT_NEW, symbol: "NEWT", name: "New Token" } },
          included: [{ type: "pool", id: `solana_${POOL_NEW}`, attributes: { address: POOL_NEW, name: "NEWT / SOL", reserve_in_usd: "25000" } }],
        },
        fetchedAt: at(),
      };
    }
    if (path.includes("/ohlcv/")) return { data: { data: { attributes: { ohlcv_list: [] } } }, fetchedAt: at() };
    if (path.endsWith("/trades")) return { data: { data: [] }, fetchedAt: at() };
    const { CoinGeckoError } = await import("@/lib/data/coingecko/client");
    throw new CoinGeckoError("not_found", `Not found on CoinGecko (${path})`);
  });
  const count = (match: (call: Call) => boolean) => calls.filter(match).length;
  return { client: { get: get as unknown as CoinGeckoClient["get"] }, calls, count };
}

function fakeDex(options: { failing?: Set<string> } = {}) {
  const calls: string[] = [];
  const get = vi.fn(async (path: string) => {
    calls.push(path);
    if (options.failing?.has(path)) {
      const { DexScreenerError } = await import("@/lib/data/dexscreener/client");
      throw new DexScreenerError("upstream", `DexScreener server error 502 (${path})`);
    }
    if (path === `/tokens/v1/solana/${MINT_NEW}`) {
      return {
        data: [
          {
            chainId: "solana",
            dexId: "raydium",
            url: `https://dexscreener.com/solana/${POOL_NEW}`,
            pairAddress: POOL_NEW,
            baseToken: { address: MINT_NEW, symbol: "NEWT", name: "New Token" },
            quoteToken: { address: "So11111111111111111111111111111111111111112", symbol: "SOL", name: "Wrapped SOL" },
            priceUsd: "0.0012",
            liquidity: { usd: 25_000 },
          },
        ],
        fetchedAt: iso(Date.now()),
      };
    }
    return { data: [], fetchedAt: iso(Date.now()) };
  });
  return { client: { get: get as unknown as DexScreenerClient["get"] }, calls };
}

async function loadProvider(
  cg: ReturnType<typeof fakeCoinGecko>,
  dex = fakeDex(),
  chain: SolanaChain | null = null,
  facts: (() => Promise<TokenFactsMap | null>) | null = null,
  { oneRequest = false }: { oneRequest?: boolean } = {},
) {
  vi.resetModules();
  // The provider keeps its process state on globalThis (shared by Next's separately bundled copies): start clean.
  delete (globalThis as unknown as Record<symbol, unknown>)[PROVIDER_STATE];
  // React's cache() only memoizes inside a server render; outside one (tests) it is a pass-through. With
  // oneRequest it memoizes by its arguments for the whole test, as it would for one server request.
  if (oneRequest) {
    vi.doMock("react", async (importOriginal) => ({ ...(await importOriginal<typeof import("react")>()), cache: requestCache }));
  }
  try {
    const { createCoinGeckoProvider } = await import("@/lib/data/coingecko/provider");
    return createCoinGeckoProvider(cg.client, dex.client, chain, facts);
  } finally {
    if (oneRequest) vi.doUnmock("react");
  }
}

/** A stand-in for React's request cache: one result per argument list (compared by identity). */
function requestCache<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const seen: Array<{ args: A; result: R }> = [];
  return (...args: A): R => {
    const hit = seen.find((entry) => entry.args.length === args.length && entry.args.every((arg, i) => Object.is(arg, args[i])));
    if (hit) return hit.result;
    const result = fn(...args);
    seen.push({ args, result });
    return result;
  };
}

function fakeChain(mint: OnchainMint | null) {
  const asked: string[] = [];
  const chain: SolanaChain = {
    largestAccountsEnabled: true,
    mint: vi.fn(async (address: string) => {
      asked.push(address);
      return mint && mint.address === address ? mint : null;
    }),
    largestAccounts: vi.fn(async () => null),
    network: vi.fn(async () => null),
  };
  return { chain, asked };
}

const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  nextCache.store.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("freshness of the token list", () => {
  it("reports current market pages as plain live", async () => {
    const provider = await loadProvider(fakeCoinGecko());
    expect((await provider.getTokens()).map((token) => token.id)).toEqual(["bonk"]);
    expect(await provider.getStatus()).toEqual({ stale: false, staleReason: null, staleAsOf: null, partial: false, asOf: iso(NOW) });
  });

  const marketBuilds = (cg: ReturnType<typeof fakeCoinGecko>) =>
    cg.count((call) => call.path === "/coins/markets" && call.query?.category === "solana-ecosystem");
  const loggedFailing = () => vi.mocked(console.warn).mock.calls.some((call) => String(call[0]).includes("the cache refresh is failing"));

  it("marks market pages older than twice their cache lifetime as stale, and rebuilds soon after an idle spell", async () => {
    let marketsAt = NOW - 25 * 60_000;
    const cg = fakeCoinGecko({ marketsAt: () => marketsAt });
    const provider = await loadProvider(cg);
    await provider.getTokens();
    // Old, but nothing failed: the reason says so (never "the last refresh failed").
    expect(await provider.getStatus()).toEqual({
      stale: true,
      staleReason: "old_data",
      staleAsOf: iso(NOW - 25 * 60_000),
      partial: false,
      asOf: iso(NOW - 25 * 60_000),
    });
    // The first old build is what an idle cache looks like (Next refreshes it in the background): not logged as failing.
    expect(loggedFailing()).toBe(false);

    const before = marketBuilds(cg);
    advance(10_000);
    await provider.getTokens();
    expect(marketBuilds(cg)).toBe(before);

    // Once the cache has refreshed, the next build is live again.
    advance(6_000);
    marketsAt = Date.now() - 60_000;
    await provider.getTokens();
    expect(marketBuilds(cg)).toBeGreaterThan(before);
    expect(await provider.getStatus()).toMatchObject({ stale: false, partial: false });
  });

  it("logs a failing refresh and backs off only when the list stays old past the grace period", async () => {
    const cg = fakeCoinGecko({ marketsAt: () => NOW - 25 * 60_000 });
    const provider = await loadProvider(cg);
    await provider.getTokens();
    advance(16_000);
    await provider.getTokens();
    expect(loggedFailing()).toBe(false);

    advance(2 * 60_000);
    await provider.getTokens();
    expect(loggedFailing()).toBe(true);
    // Old past the grace period: now the refresh really is failing, and the reason says that.
    expect(await provider.getStatus()).toMatchObject({ stale: true, staleReason: "refresh_failed", staleAsOf: iso(NOW - 25 * 60_000) });

    // Now a real failure: wait the full retry pause before building again.
    const before = marketBuilds(cg);
    advance(20_000);
    await provider.getTokens();
    expect(marketBuilds(cg)).toBe(before);
    advance(15_000);
    await provider.getTokens();
    expect(marketBuilds(cg)).toBeGreaterThan(before);
  });

  it("does not flag pages that are only past their lifetime once (normal stale-while-revalidate)", async () => {
    const provider = await loadProvider(fakeCoinGecko({ marketsAt: () => NOW - 15 * 60_000 }));
    await provider.getTokens();
    expect((await provider.getStatus()).stale).toBe(false);
  });

  it("marks an old SOL price in the market snapshot as stale", async () => {
    const provider = await loadProvider(fakeCoinGecko({ solPriceAt: () => NOW - 11 * 60_000 }));
    const market = await provider.getMarket();
    expect(market.solPrice).toBe(180);
    expect(await provider.getStatus()).toMatchObject({ stale: true, staleReason: "old_sol_price", staleAsOf: iso(NOW - 11 * 60_000) });
  });

  it("reads the top bar's SOL quote with one call, without building the token list", async () => {
    const cg = fakeCoinGecko({ solPriceAt: () => NOW - 11 * 60_000 });
    const provider = await loadProvider(cg);
    expect(await provider.getTicker()).toEqual({ solPrice: 180, solChange24h: 1.5 });
    expect(cg.calls.map((call) => call.path)).toEqual(["/simple/price"]);
    // An old quote still makes the shell say "delayed".
    expect((await provider.getStatus()).stale).toBe(true);
  });
});

describe("building the list only where it is shown", () => {
  const marketCalls = (cg: ReturnType<typeof fakeCoinGecko>) =>
    cg.count((call) => call.path === "/coins/markets" && call.query?.category === "solana-ecosystem");

  const trendingCalls = (cg: ReturnType<typeof fakeCoinGecko>) =>
    cg.count((call) => call.path === "/onchain/networks/solana/trending_pools");

  it("reuses a complete, current list for 5 minutes", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg);
    await provider.getTokens();
    const first = trendingCalls(cg);
    expect(first).toBeGreaterThan(0);
    advance(4 * 60_000 + 50_000);
    await provider.getTokens();
    expect(trendingCalls(cg)).toBe(first);
    advance(15_000);
    // Rebuilt: the trending pools (5-minute cache lifetime) are asked again.
    await provider.getTokens();
    expect(trendingCalls(cg)).toBeGreaterThan(first);
  });

  it("rebuilds from answers kept in memory until their own cache lifetime has passed", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg);
    const multiCalls = () => cg.count((call) => call.path.includes("/tokens/multi/"));
    await provider.getTokens();
    const markets = marketCalls(cg);
    const multi = multiCalls();
    const trending = trendingCalls(cg);
    expect(markets).toBeGreaterThan(0);
    expect(multi).toBeGreaterThan(0);
    // A rebuild 5 minutes later (the trending pools are asked again) reads the market pages (10-minute
    // lifetime) and the liquidity (1 hour) from memory.
    advance(5 * 60_000 + 5_000);
    await provider.getTokens();
    expect(trendingCalls(cg)).toBe(2 * trending);
    expect(marketCalls(cg)).toBe(markets);
    expect(multiCalls()).toBe(multi);
    // Past their 10 minutes the market pages are asked again; the liquidity only after its hour.
    advance(5 * 60_000);
    await provider.getTokens();
    expect(marketCalls(cg)).toBe(2 * markets);
    expect(multiCalls()).toBe(multi);
    advance(50 * 60_000);
    await provider.getTokens();
    expect(multiCalls()).toBe(2 * multi);
  });

  it("shares one list between separately loaded copies of the module, as Next loads it for pages and route handlers", async () => {
    const cg = fakeCoinGecko();
    const page = await loadProvider(cg);
    const tokens = await page.getTokens();
    const calls = cg.calls.length;
    // A second copy of the module in the same process (the process state stays on globalThis).
    vi.resetModules();
    const { createCoinGeckoProvider } = await import("@/lib/data/coingecko/provider");
    const route = createCoinGeckoProvider(cg.client, fakeDex().client);
    expect(await route.getTokens()).toBe(tokens);
    expect(route.peekTokens()).toBe(tokens);
    expect(cg.calls.length).toBe(calls);
  });

  it("reports a kept list as delayed once its market pages pass 20 minutes", async () => {
    const provider = await loadProvider(fakeCoinGecko({ marketsAt: () => NOW - 17 * 60_000 }));
    await provider.getTokens();
    expect((await provider.getStatus()).stale).toBe(false);
    advance(4 * 60_000);
    expect(await provider.getStatus()).toMatchObject({ stale: true, staleReason: "old_data", staleAsOf: iso(NOW - 17 * 60_000) });
  });

  it("lends the built list to other pages only while it is recent, and never builds one for them", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg);
    expect(provider.peekTokens()).toBeNull();
    expect(marketCalls(cg)).toBe(0);
    await provider.getTokens();
    expect(provider.peekTokens()?.map((token) => token.id)).toEqual(["bonk"]);
    advance(15 * 60_000);
    expect(provider.peekTokens()).toBeNull();
  });

  it("opens a coin the daily mint map knows without building the list", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg);
    expect((await provider.getToken("bonk"))?.id).toBe("bonk");
    expect(marketCalls(cg)).toBe(0);
  });

  it("builds the list only for a coin id the mint map does not know", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg);
    await provider.getToken("no-such-coin").catch(() => null);
    expect(marketCalls(cg)).toBeGreaterThan(0);
    expect(cg.calls.some((call) => call.path === "/coins/no-such-coin")).toBe(false);
  });

  it("checks an unknown mint on DexScreener without building the list", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg);
    expect((await provider.getToken(MINT_NEW))?.id).toBe(MINT_NEW);
    expect(marketCalls(cg)).toBe(0);
  });

  it("gives a page without the list the source's health without building it", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg, fakeDex(), null, null, { oneRequest: true });
    await provider.getTicker();
    expect(await provider.getShellStatus(5)).toEqual({ error: null, stale: false, staleReason: null, staleAsOf: null, partial: false });
    expect(marketCalls(cg)).toBe(0);
  });

  it("says delayed for an old SOL quote and error for a missing one on a page without the list", async () => {
    const old = await loadProvider(fakeCoinGecko({ solPriceAt: () => NOW - 11 * 60_000 }), fakeDex(), null, null, { oneRequest: true });
    await old.getTicker();
    expect(await old.getShellStatus(5)).toEqual({
      error: null,
      stale: true,
      staleReason: "old_sol_price",
      staleAsOf: iso(NOW - 11 * 60_000),
      partial: false,
    });

    const cg = fakeCoinGecko();
    const get = cg.client.get;
    cg.client.get = (async (...args: Parameters<CoinGeckoClient["get"]>) => {
      if (args[0] === "/simple/price") {
        const { CoinGeckoError } = await import("@/lib/data/coingecko/client");
        throw new CoinGeckoError("upstream", "CoinGecko server error 503");
      }
      return get(...args);
    }) as CoinGeckoClient["get"];
    const missing = await loadProvider(cg, fakeDex(), null, null, { oneRequest: true });
    expect((await missing.getTicker()).solPrice).toBeNull();
    expect(await missing.getShellStatus(5)).toEqual({ error: "unavailable", stale: false, staleReason: null, staleAsOf: null, partial: false });
  });

  it("tells a page without the list about a failing source, not about old list data it does not show", async () => {
    const cg = fakeCoinGecko({ marketsAt: () => NOW - 25 * 60_000 });
    const provider = await loadProvider(cg);
    // An old build within the grace period (an idle cache): the list is old, but nothing failed.
    await provider.getTokens();
    advance(16_000);
    expect(await provider.getShellStatus(5)).toEqual({ error: null, stale: false, staleReason: null, staleAsOf: null, partial: false });

    // Still old two minutes later: the refresh is failing, which every page reports.
    await provider.getTokens();
    advance(2 * 60_000);
    await provider.getTokens();
    advance(31_000);
    expect(await provider.getShellStatus(5)).toEqual({
      error: null,
      stale: true,
      staleReason: "refresh_failed",
      staleAsOf: null,
      partial: false,
    });
  });

  it("reports on a kept build at once, without waiting for the page", async () => {
    const failing = new Set(["meme-token:2"]);
    const cg = fakeCoinGecko({ failingSectorPages: failing });
    // A list page in an earlier request built the list (partial: a sector page failed).
    const earlier = await loadProvider(cg);
    await earlier.getTokens();
    // Same process (memo), new request: a status that waited for the page would take the full 10 s window.
    const started = performance.now();
    expect(await earlier.getShellStatus(10_000)).toEqual({ error: null, stale: false, staleReason: null, staleAsOf: null, partial: true });
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("waits for the list a page starts loading and reports on it", async () => {
    const failing = new Set(["meme-token:2"]);
    const cg = fakeCoinGecko({ failingSectorPages: failing });
    const provider = await loadProvider(cg, fakeDex(), null, null, { oneRequest: true });
    const status = provider.getShellStatus(1_000);
    // The page asks for the list after the layout: the status waits for that load, not just the window.
    const tokens = await provider.getTokens();
    expect(tokens.map((token) => token.id)).toEqual(["bonk"]);
    expect(await status).toEqual({ error: null, stale: false, staleReason: null, staleAsOf: null, partial: true });
  });

  it("rejects when the list the page loads fails", async () => {
    const cg = fakeCoinGecko();
    const get = cg.client.get;
    cg.client.get = (async (...args: Parameters<CoinGeckoClient["get"]>) => {
      if (args[0] === "/coins/markets" && args[1]?.category === "solana-ecosystem") {
        const { CoinGeckoError } = await import("@/lib/data/coingecko/client");
        throw new CoinGeckoError("upstream", "CoinGecko server error 503");
      }
      return get(...args);
    }) as CoinGeckoClient["get"];
    const provider = await loadProvider(cg, fakeDex(), null, null, { oneRequest: true });
    const status = provider.getShellStatus(1_000);
    await expect(provider.getTokens()).rejects.toThrow();
    await expect(status).rejects.toThrow();
  });
});

describe("daily maps", () => {
  it("loads the coin list once, retries a failed sector page alone after 30 minutes, and reports the gap as partial", async () => {
    const failing = new Set(["meme-token:2"]);
    const cg = fakeCoinGecko({ failingSectorPages: failing });
    const provider = await loadProvider(cg);
    const page = (key: string) =>
      cg.count((call) => call.path === "/coins/markets" && `${String(call.query?.category)}:${String(call.query?.page)}` === key);
    const coinList = () => cg.count((call) => call.path === "/coins/list");

    const [first] = await Promise.all([provider.getTokens(), provider.getTokens(), provider.getTokens()]);
    expect(first[0]?.sector).toBe("Meme");
    expect(await provider.getStatus()).toMatchObject({ partial: true });
    expect(page("meme-token:2")).toBe(1);
    expect(page("solana-meme-coins:1")).toBe(1);
    expect(coinList()).toBe(1);

    // Rebuilds within the backoff do not touch the failed page (or any category page) again.
    for (let i = 0; i < 3; i += 1) {
      advance(20_000);
      await provider.getTokens();
    }
    expect(page("meme-token:2")).toBe(1);
    expect(coinList()).toBe(1);

    // After the backoff only the failed page is fetched again; the others come from their own cache entries.
    failing.clear();
    advance(30 * 60_000);
    await provider.getTokens();
    // The refresh runs in the background (the previous map is served meanwhile); the next build uses the complete map.
    await vi.waitFor(() => expect(page("meme-token:2")).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page("solana-meme-coins:1")).toBe(1);
    advance(20_000);
    await provider.getTokens();
    expect(await provider.getStatus()).toMatchObject({ partial: false });
    expect(coinList()).toBe(1);
  });
});

describe("token pages", () => {
  it("remembers a confirmed untracked mint, so repeat views skip the lookup budget and the DexScreener check", async () => {
    const cg = fakeCoinGecko();
    const dex = fakeDex();
    const provider = await loadProvider(cg, dex);
    // More views than the 60-a-minute budget for new lookups.
    for (let i = 0; i < 70; i += 1) {
      const token = await provider.getToken(MINT_NEW);
      expect(token?.id).toBe(MINT_NEW);
    }
    // One existence check on the first view; later views only load the pair for the page itself.
    expect(dex.calls.filter((path) => path === `/tokens/v1/solana/${MINT_NEW}`).length).toBe(71);
  });

  it("loads trades with a 10-minute cache and the page's budget (deadline, one retry)", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg);
    await provider.getTrades(MINT_NEW);
    const trades = cg.calls.find((call) => call.path.endsWith("/trades"));
    expect(trades?.path).toBe(`/onchain/networks/solana/pools/${POOL_NEW}/trades`);
    expect(trades?.options).toMatchObject({ revalidateSeconds: 600, maxRetries: 1 });
    expect(trades?.options?.deadline).toBeGreaterThan(NOW);
    expect(trades?.options?.deadline).toBeLessThanOrEqual(NOW + 25_000);
  });
});

describe("old cached coin answers", () => {
  const HOUR = 3_600_000;
  const detailCalls = (cg: ReturnType<typeof fakeCoinGecko>) => cg.calls.filter((call) => call.path === "/coins/bonk");

  it("asks again without the cache when the cached copy is over twice its lifetime old", async () => {
    // The cached copy is 5 hours old; an uncached request answers with a current one.
    const cg = fakeCoinGecko({ detailAt: (options) => (options?.revalidateSeconds === 0 ? Date.now() : Date.now() - 5 * HOUR) });
    const provider = await loadProvider(cg);
    const token = await provider.getToken("bonk");
    expect(detailCalls(cg).map((call) => call.options?.revalidateSeconds)).toEqual([600, 0]);
    expect(token?.metrics.price).toBe(0.00003);
    expect(token?.score.scoredAt).toBe(iso(NOW));
  });

  it("keeps a copy within twice its lifetime without another call", async () => {
    const cg = fakeCoinGecko({ detailAt: () => Date.now() - 15 * 60_000 });
    const provider = await loadProvider(cg);
    const token = await provider.getToken("bonk");
    expect(detailCalls(cg)).toHaveLength(1);
    expect(token?.metrics.price).toBe(0.00002);
  });

  it("keeps the old copy, with its own time, when the uncached request fails", async () => {
    const cg = fakeCoinGecko({ detailAt: () => Date.now() - 5 * HOUR, uncachedDetailFails: true });
    const provider = await loadProvider(cg);
    const token = await provider.getToken("bonk");
    expect(detailCalls(cg)).toHaveLength(2);
    expect(token?.metrics.price).toBe(0.00002);
    expect(token?.score.scoredAt).toBe(iso(NOW - 5 * HOUR));
  });
});

describe("on-chain checks from the Solana RPC", () => {
  const mintAccount: OnchainMint = {
    address: MINT_NEW,
    program: "spl-token-2022",
    mintAuthority: null,
    freezeAuthority: POOL_NEW,
    supplyRaw: "1000000000000",
    decimals: 6,
    supply: 1_000_000,
    warnings: ["Transfer fee of 5% on every transfer"],
    notes: [],
    slot: 1,
    fetchedAt: iso(NOW),
  };

  it("replaces unknown authorities with the chain's answer and adds Token-2022 warnings to the risk", async () => {
    const { chain, asked } = fakeChain(mintAccount);
    const provider = await loadProvider(fakeCoinGecko(), fakeDex(), chain);
    const token = await provider.getToken(MINT_NEW);
    expect(asked).toEqual([MINT_NEW]);
    expect(token?.onchain).toEqual(mintAccount);
    expect(token?.riskNotes).toContain("Freeze authority not renounced");
    expect(token?.riskNotes).toContain("Transfer fee of 5% on every transfer");
    expect(token?.riskNotes.some((note) => note.startsWith("Mint authority"))).toBe(false);
    expect(token?.metrics.safetyFlags).toBe(2);
    expect(token?.risk).toBe("medium");
    expect(token?.profile?.totalSupply).toBe(1_000_000);
  });

  it("keeps the indexer's answer when the chain gives none", async () => {
    const { chain } = fakeChain(null);
    const provider = await loadProvider(fakeCoinGecko(), fakeDex(), chain);
    const token = await provider.getToken(MINT_NEW);
    expect(token?.onchain).toBeUndefined();
    expect(token?.riskNotes).toContain("Mint authority unknown");
    expect(token?.metrics.safetyFlags).toBe(0);
  });
});

describe("stored token facts", () => {
  const DAY = 86_400_000;

  it("adds the stored holder count and the age since the first market price to listed coins", async () => {
    const facts: TokenFactsMap = new Map([["bonk", { listedAt: NOW - 400 * DAY - 3_600_000, holders: 900_000 }]]);
    const provider = await loadProvider(fakeCoinGecko(), fakeDex(), null, async () => facts);
    const bonk = (await provider.getTokens()).find((token) => token.slug === "bonk");
    expect(bonk?.metrics.holders).toBe(900_000);
    expect(bonk?.metrics.ageDays).toBe(400);
  });

  it("lists coins without them when the store fails", async () => {
    const failing = await loadProvider(fakeCoinGecko(), fakeDex(), null, () => Promise.reject(new Error("offline")));
    const bonk = (await failing.getTokens()).find((token) => token.slug === "bonk");
    expect(bonk).toBeDefined();
    expect(bonk?.metrics.holders).toBeNull();
    expect(bonk?.metrics.ageDays).toBeNull();
  });
});

describe("id checks before work is reserved", () => {
  it("answers from the shared lookups only, never with a per-token call", async () => {
    const cg = fakeCoinGecko();
    const provider = await loadProvider(cg);
    const checks = await provider.checkTokenIds(["bonk", "no-such-coin", "../etc", MINT_BONK, MINT_NEW]);
    expect(checks).toEqual(["known", "unknown", "unknown", "known", "unverified"]);
    expect(cg.calls.some((call) => call.path.startsWith("/coins/bonk") || call.path.includes(`/tokens/${MINT_NEW}`))).toBe(false);
  });
});

describe("top coins for the Bubbles screen", () => {
  const row = (id: string, symbol: string, name: string, patch: Record<string, unknown> = {}) => ({
    id,
    symbol,
    name,
    current_price: 100,
    market_cap: 1e11,
    total_volume: 2e9,
    price_change_percentage_24h_in_currency: 1.5,
    price_change_percentage_7d_in_currency: 4,
    ...patch,
  });
  const rows = [
    row("bitcoin", "btc", "Bitcoin"),
    row("tether", "usdt", "Tether", { current_price: 1, price_change_percentage_24h_in_currency: 0.01, price_change_percentage_7d_in_currency: 0.02 }),
    row("wrapped-bitcoin", "wbtc", "Wrapped Bitcoin"),
    row("ethereum", "eth", "Ethereum"),
  ];
  const topCalls = (cg: ReturnType<typeof fakeCoinGecko>) => cg.count((call) => call.path === "/coins/markets" && call.query?.category === undefined);

  it("asks one all-chains page by market cap and keeps the real coins, without building the token list", async () => {
    const cg = fakeCoinGecko({ topCoinRows: rows });
    const provider = await loadProvider(cg);
    const coins = await provider.getTopCoins();
    expect(coins.map((coin) => coin.id)).toEqual(["bitcoin", "ethereum"]);
    expect(coins.every((coin) => coin.mint === "" && coin.metrics.liquidity === null)).toBe(true);
    const call = cg.calls.find((item) => item.path === "/coins/markets" && item.query?.category === undefined);
    expect(call?.query).toMatchObject({ vs_currency: "usd", order: "market_cap_desc", page: 1 });
    expect(cg.count((item) => item.query?.category === "solana-ecosystem")).toBe(0);
  });

  it("reuses the answer for 5 minutes", async () => {
    const cg = fakeCoinGecko({ topCoinRows: rows });
    const provider = await loadProvider(cg);
    await provider.getTopCoins();
    advance(4 * 60_000);
    await provider.getTopCoins();
    expect(topCalls(cg)).toBe(1);
    advance(2 * 60_000);
    await provider.getTopCoins();
    expect(topCalls(cg)).toBe(2);
  });

  it("has none on the simulated dataset", async () => {
    const { mockProvider } = await import("@/lib/data/mock-provider");
    expect(await mockProvider.getTopCoins()).toEqual([]);
  });
});

describe("New feed status", () => {
  it("is partial when a source did not answer", async () => {
    const provider = await loadProvider(fakeCoinGecko(), fakeDex({ failing: new Set(["/token-boosts/latest/v1"]) }));
    await provider.getNewListings();
    expect(await provider.getNewListingsStatus()).toEqual({ stale: false, staleReason: null, staleAsOf: null, partial: true, asOf: iso(NOW) });
  });

  it("is stale when the shown feed is older than twice the new-pools cache lifetime", async () => {
    const provider = await loadProvider(fakeCoinGecko({ newPoolsAt: () => NOW - 7 * 60_000 }));
    await provider.getNewListings();
    // Only old (nothing failed): called old, not "could not be refreshed".
    expect(await provider.getNewListingsStatus()).toMatchObject({
      stale: true,
      staleReason: "old_data",
      staleAsOf: iso(NOW - 7 * 60_000),
      partial: false,
      asOf: iso(NOW - 7 * 60_000),
    });
  });

  it("is stale when a refresh failed and the previous feed is still shown", async () => {
    let down = false;
    const cg = fakeCoinGecko();
    const failing = new Set<string>();
    const dex = fakeDex({ failing });
    const get = cg.client.get;
    cg.client.get = (async (...args: Parameters<CoinGeckoClient["get"]>) => {
      if (down && args[0] === "/onchain/networks/solana/new_pools") {
        const { CoinGeckoError } = await import("@/lib/data/coingecko/client");
        throw new CoinGeckoError("upstream", "CoinGecko server error 503");
      }
      return get(...args);
    }) as CoinGeckoClient["get"];
    const provider = await loadProvider(cg, dex);
    await provider.getNewListings();
    expect((await provider.getNewListingsStatus()).stale).toBe(false);

    down = true;
    for (const path of ["/token-profiles/latest/v1", "/token-boosts/latest/v1", "/community-takeovers/latest/v1"]) failing.add(path);
    // Past the new-pools cache lifetime (3 minutes), so the rebuild asks CoinGecko again instead of reusing them.
    advance(4 * 60_000);
    // Served from the memo while the rebuild runs (and fails) in the background.
    await provider.getNewListings();
    await vi.waitFor(async () => expect(await provider.getNewListingsStatus()).toMatchObject({ stale: true, staleReason: "refresh_failed" }));
  });
});
