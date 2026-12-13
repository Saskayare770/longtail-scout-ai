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
) {
  vi.resetModules();
  const { createCoinGeckoProvider } = await import("@/lib/data/coingecko/provider");
  return createCoinGeckoProvider(cg.client, dex.client, chain, facts);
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
    expect(await provider.getStatus()).toEqual({ stale: false, partial: false, asOf: iso(NOW) });
  });

  const marketBuilds = (cg: ReturnType<typeof fakeCoinGecko>) =>
    cg.count((call) => call.path === "/coins/markets" && call.query?.category === "solana-ecosystem");
  const loggedFailing = () => vi.mocked(console.warn).mock.calls.some((call) => String(call[0]).includes("the cache refresh is failing"));

  it("marks market pages older than twice their cache lifetime as stale, and rebuilds soon after an idle spell", async () => {
    let marketsAt = NOW - 25 * 60_000;
    const cg = fakeCoinGecko({ marketsAt: () => marketsAt });
    const provider = await loadProvider(cg);
    await provider.getTokens();
    expect(await provider.getStatus()).toEqual({ stale: true, partial: false, asOf: iso(NOW - 25 * 60_000) });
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
    expect((await provider.getStatus()).stale).toBe(true);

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
    expect((await provider.getStatus()).stale).toBe(true);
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

describe("New feed status", () => {
  it("is partial when a source did not answer", async () => {
    const provider = await loadProvider(fakeCoinGecko(), fakeDex({ failing: new Set(["/token-boosts/latest/v1"]) }));
    await provider.getNewListings();
    expect(await provider.getNewListingsStatus()).toEqual({ stale: false, partial: true, asOf: iso(NOW) });
  });

  it("is stale when the shown feed is older than twice the new-pools cache lifetime", async () => {
    const provider = await loadProvider(fakeCoinGecko({ newPoolsAt: () => NOW - 7 * 60_000 }));
    await provider.getNewListings();
    expect(await provider.getNewListingsStatus()).toMatchObject({ stale: true, partial: false, asOf: iso(NOW - 7 * 60_000) });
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
    advance(2 * 60_000);
    // Served from the memo while the rebuild runs (and fails) in the background.
    await provider.getNewListings();
    await vi.waitFor(async () => expect((await provider.getNewListingsStatus()).stale).toBe(true));
  });
});
