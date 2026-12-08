import { describe, expect, it } from "vitest";
import {
  callsFor,
  coinBatches,
  fetchQuotes,
  MAX_IDS_PER_RUN,
  MAX_MINTS_PER_RUN,
  parseOnchainPrice,
  parseSimplePrice,
  planQuotes,
  QUOTE_MAX_AGE_MS,
} from "@/lib/alerts/prices";
import type { CoinGeckoClient, QueryValue } from "@/lib/data/coingecko/client";

const NOW = Date.UTC(2026, 11, 8, 12);
const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

/** Deterministic, unique fake mint (base58 alphabet, 44 chars). */
function fakeMint(index: number): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let digits = "";
  let n = index;
  do {
    digits = alphabet[n % 58] + digits;
    n = Math.floor(n / 58);
  } while (n > 0);
  return `So${digits.padStart(42, "1")}`;
}

interface Call {
  path: string;
  query: Record<string, QueryValue> | undefined;
  revalidateSeconds: number | undefined;
}

function fakeClient(respond: (path: string, query: Record<string, QueryValue> | undefined) => unknown, fetchedAt = new Date(NOW).toISOString()) {
  const calls: Call[] = [];
  const client: CoinGeckoClient = {
    async get<T>(path: string, query?: Record<string, QueryValue>, options?: { revalidateSeconds?: number }) {
      calls.push({ path, query, revalidateSeconds: options?.revalidateSeconds });
      return { data: respond(path, query) as T, fetchedAt };
    },
  };
  return { client, calls };
}

describe("planQuotes", () => {
  it("splits coin ids and mints, drops anything that is not a valid id", () => {
    const plan = planQuotes(["bonk", MINT_A, "Bad Id!", "../etc/passwd", "bonk", "dogwifcoin", "", "a/b"]);
    expect(plan).toEqual({ coinIds: ["bonk", "dogwifcoin"], mints: [MINT_A], overCap: [] });
  });

  it("caps a run at MAX_IDS_PER_RUN tokens and MAX_MINTS_PER_RUN mints, keeping the first (most watched)", () => {
    const coins = Array.from({ length: MAX_IDS_PER_RUN + 50 }, (_, index) => `coin-${index}`);
    const plan = planQuotes(coins);
    expect(plan.coinIds).toHaveLength(MAX_IDS_PER_RUN);
    expect(plan.overCap).toEqual(coins.slice(MAX_IDS_PER_RUN));

    const mints = Array.from({ length: MAX_MINTS_PER_RUN + 5 }, (_, index) => fakeMint(index));
    expect(new Set(mints).size).toBe(mints.length);
    const mixed = planQuotes([...mints, "bonk"]);
    expect(mixed.mints).toHaveLength(MAX_MINTS_PER_RUN);
    expect(mixed.coinIds).toEqual(["bonk"]);
    expect(mixed.overCap).toHaveLength(5);
  });

  it("batches coin ids by count and by URL length", () => {
    const short = Array.from({ length: 600 }, (_, index) => `c${index}`);
    expect(coinBatches(short).map((batch) => batch.length)).toEqual([250, 250, 100]);
    const long = Array.from({ length: 100 }, (_, index) => `${"x".repeat(90)}-${index}`);
    const batches = coinBatches(long);
    expect(batches.every((batch) => batch.join(",").length <= 4_000)).toBe(true);
    expect(batches.flat()).toEqual(long);
    expect(callsFor({ coinIds: short, mints: Array.from({ length: 31 }, (_, index) => fakeMint(index)), overCap: [] })).toBe(5);
  });
});

describe("parsers", () => {
  it("reads /simple/price for the requested ids only, never inventing a price", () => {
    const quotes = parseSimplePrice(
      {
        bonk: { usd: 0.0000312, usd_24h_change: 18.2 },
        dogwifcoin: { usd: 0 },
        jito: { usd: "n/a" },
        raydium: { usd: 2.5 },
        unrequested: { usd: 1 },
        __proto__: { usd: 1 },
      },
      ["bonk", "dogwifcoin", "jito", "raydium", "missing"],
    );
    expect([...quotes.entries()]).toEqual([
      ["bonk", { price: 0.0000312, change24h: 18.2 }],
      ["raydium", { price: 2.5, change24h: null }],
    ]);
  });

  it("reads the on-chain token price endpoint, matching addresses exactly first", () => {
    const quotes = parseOnchainPrice(
      {
        data: {
          id: "x",
          type: "simple_token_price",
          attributes: {
            token_prices: { [MINT_A]: "0.0000311", [MINT_B.toLowerCase()]: "1.5" },
            h24_price_change_percentage: { [MINT_A]: "-3.5" },
          },
        },
      },
      [MINT_A, MINT_B],
    );
    expect(quotes.get(MINT_A)).toEqual({ price: 0.0000311, change24h: -3.5 });
    expect(quotes.get(MINT_B)).toEqual({ price: 1.5, change24h: null });
    expect(parseOnchainPrice({ data: null }, [MINT_A]).size).toBe(0);
  });
});

describe("fetchQuotes", () => {
  it("sends only validated ids upstream, in the documented shape", async () => {
    const { client, calls } = fakeClient((path) =>
      path === "/simple/price"
        ? { bonk: { usd: 0.00003, usd_24h_change: 2 } }
        : { data: { attributes: { token_prices: { [MINT_A]: "0.5" }, h24_price_change_percentage: { [MINT_A]: "20" } } } },
    );
    // A plan built by hand with junk in it: fetchQuotes re-validates.
    const quotes = await fetchQuotes(client, { coinIds: ["bonk", "Bad Id!"], mints: [MINT_A, "not-a-mint/../x"], overCap: [] }, NOW);
    expect(calls).toEqual([
      { path: "/simple/price", query: { ids: "bonk", vs_currencies: "usd", include_24hr_change: true }, revalidateSeconds: 60 },
      { path: `/onchain/simple/networks/solana/token_price/${MINT_A}`, query: { include_24hr_price_change: true }, revalidateSeconds: 60 },
    ]);
    expect(quotes.get("bonk")).toEqual({ price: 0.00003, change24h: 2 });
    expect(quotes.get(MINT_A)).toEqual({ price: 0.5, change24h: 20 });
    expect(quotes.size).toBe(2);
  });

  it("makes no call for an empty plan", async () => {
    const { client, calls } = fakeClient(() => ({}));
    expect((await fetchQuotes(client, { coinIds: [], mints: [], overCap: [] }, NOW)).size).toBe(0);
    expect(calls).toEqual([]);
  });

  it("treats quotes from an old response as unknown", async () => {
    const old = new Date(NOW - QUOTE_MAX_AGE_MS - 1_000).toISOString();
    const { client } = fakeClient(() => ({ bonk: { usd: 1 } }), old);
    expect((await fetchQuotes(client, { coinIds: ["bonk"], mints: [], overCap: [] }, NOW)).size).toBe(0);
  });

  it("rejects when any call fails, so the run is skipped", async () => {
    const { client } = fakeClient((path) => {
      if (path !== "/simple/price") throw new Error("upstream down");
      return { bonk: { usd: 1 } };
    });
    await expect(fetchQuotes(client, { coinIds: ["bonk"], mints: [MINT_A], overCap: [] }, NOW)).rejects.toThrow("upstream down");
  });
});
