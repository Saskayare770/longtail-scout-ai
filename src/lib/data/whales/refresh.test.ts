import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CoinGeckoError, type CoinGeckoClient, type QueryValue, type RequestOptions } from "@/lib/data/coingecko/client";
import { CALLS_PER_RUN, CONCURRENCY, PICK_EVERY_MS, runWhaleRefresh } from "@/lib/data/whales/refresh";
import { readWhaleFeed, syncWhaleTokens } from "@/lib/data/whales/store";
import { migrate } from "@/lib/db/schema";
import { WHALE_MIN_USD, WHALE_TOKEN_COUNT, type WhaleCandidate } from "@/lib/whales";

/** Fake CoinGecko client and invented answers only; never a real API call. */

const NOW = Date.UTC(2026, 11, 15, 12);
const WSOL = "So11111111111111111111111111111111111111112";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** A distinct valid mint per index. */
function mintOf(index: number): string {
  return `${BASE58[Math.floor(index / BASE58.length) % BASE58.length]}${BASE58[index % BASE58.length]}`.padEnd(44, "z");
}

interface Call {
  path: string;
  query?: Record<string, QueryValue>;
  options?: RequestOptions;
}

function fakeCoinGecko(answer: (path: string) => unknown): { client: CoinGeckoClient; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      async get<T>(path: string, query?: Record<string, QueryValue>, options?: RequestOptions) {
        calls.push({ path, query, options });
        const data = answer(path);
        if (data instanceof Error) throw data;
        return { data: data as T, fetchedAt: new Date(NOW).toISOString() };
      },
    },
  };
}

const MULTI = "/onchain/networks/solana/tokens/multi/";

/** The pick's on-chain volume answer: the lower a coin's index, the more it trades on Solana. */
function multiAnswer(path: string) {
  const mints = path.slice(MULTI.length).split(",");
  return {
    data: mints.map((mint) => ({
      attributes: { address: mint, volume_usd: { h24: String(1_000 * (100 - indexOf(mint))) } },
    })),
  };
}

/** One $25K buy of the mint asked for (and the on-chain volumes for the pick). */
function tradesAnswer(path: string) {
  if (path.startsWith(MULTI)) return multiAnswer(path);
  const mint = path.split("/")[5];
  return {
    data: [
      {
        id: `trade-${mint.slice(0, 4)}`,
        attributes: {
          tx_hash: "A".repeat(88),
          tx_from_address: "9".repeat(44),
          from_token_address: WSOL,
          to_token_address: mint,
          to_token_amount: "1000",
          price_to_in_usd: "25",
          volume_in_usd: "25000",
          block_timestamp: new Date(NOW - 60_000).toISOString(),
        },
      },
    ],
  };
}

const mints = new Map<string, number>();
function indexOf(mint: string): number {
  return mints.get(mint) ?? 0;
}

function candidate(index: number, volume: number): WhaleCandidate {
  mints.set(mintOf(index), index);
  return {
    mint: mintOf(index),
    slug: `coin-${index}`,
    symbol: `C${index}`,
    name: `Coin ${index}`,
    image: null,
    sector: "Meme",
    metrics: { volume24h: volume, liquidity: 50_000 + index, price: 2, change24h: 5, change7d: 10 } as WhaleCandidate["metrics"],
  };
}

function pick(index: number, volume: number) {
  const { mint, slug, symbol, name, image } = candidate(index, volume);
  return { mint, slug, symbol, name, image, volume24h: volume };
}

let db: Client;

beforeEach(async () => {
  db = createClient({ url: ":memory:" });
  await migrate(db);
});

afterEach(() => db.close());

describe("runWhaleRefresh", () => {
  it("is skipped without live data", async () => {
    expect(await runWhaleRefresh(NOW, { client: db, coingecko: null })).toMatchObject({ skipped: "not_live" });
  });

  it("picks the tokens most traded on Solana, then reads a few of them per run, uncached", async () => {
    // The list's volume ranks the coins the other way round from their on-chain volume.
    const candidates = Array.from({ length: 30 }, (_, index) => candidate(index, 1_000_000 + index));
    const { client, calls } = fakeCoinGecko(tradesAnswer);
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: client, candidates: async () => candidates });
    expect(summary).toEqual({ picked: WHALE_TOKEN_COUNT, checked: CALLS_PER_RUN, saved: CALLS_PER_RUN, failed: 0, skipped: null });
    // One on-chain volume call for the shortlist, uncached, then the trades.
    expect(calls).toHaveLength(1 + CALLS_PER_RUN);
    expect(calls[0].path.startsWith(MULTI)).toBe(true);
    expect(new Set(calls[0].path.slice(MULTI.length).split(","))).toEqual(new Set(candidates.map((token) => token.mint)));
    expect(calls[0].options).toMatchObject({ revalidateSeconds: 0, maxRetries: 0 });
    const trades = calls.slice(1);
    expect(trades[0].path).toMatch(/^\/onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{44}\/trades$/);
    expect(trades[0].query).toEqual({ trade_volume_in_usd_greater_than: WHALE_MIN_USD });
    expect(trades[0].options).toMatchObject({ revalidateSeconds: 0, maxRetries: 0 });
    expect(trades[0].options?.deadline).toBeGreaterThan(0);
    // Only the 16 with the most on-chain volume were picked.
    const picked = new Set(candidates.slice(0, WHALE_TOKEN_COUNT).map((token) => token.mint));
    for (const call of trades) expect(picked.has(call.path.split("/")[5])).toBe(true);

    // The next run (after the spacing) reads the other half; the pick is kept.
    let listRead = false;
    const later = await runWhaleRefresh(NOW + 5 * 60_000, {
      client: db,
      coingecko: client,
      candidates: async () => {
        listRead = true;
        return candidates;
      },
    });
    expect(listRead).toBe(false);
    expect(later.checked).toBe(CALLS_PER_RUN);
    expect(new Set(calls.slice(1).map((call) => call.path)).size).toBe(WHALE_TOKEN_COUNT);

    const feed = await readWhaleFeed(db, { min: 10_000, side: "all", mint: null, limit: 300 }, NOW + 5 * 60_000);
    expect(feed.trades).toHaveLength(WHALE_TOKEN_COUNT);
    expect(feed.tokens).toHaveLength(WHALE_TOKEN_COUNT);
  });

  it("picks again after PICK_EVERY_MS, and keeps the old pick when the list is unavailable", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW - PICK_EVERY_MS);
    const { client, calls } = fakeCoinGecko(tradesAnswer);
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: client, candidates: async () => null });
    expect(summary).toMatchObject({ picked: 0, checked: 1 });
    expect(calls.map((call) => call.path.split("/")[5])).toEqual([mintOf(1)]);
  });

  it("keeps the old pick when the on-chain volume call fails, and stops on a rate limit", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW - PICK_EVERY_MS);
    const candidates = Array.from({ length: 20 }, (_, index) => candidate(index + 2, 1_000_000));
    const down = fakeCoinGecko((path) => (path.startsWith(MULTI) ? new CoinGeckoError("upstream", "down") : tradesAnswer(path)));
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: down.client, candidates: async () => candidates });
    expect(summary).toMatchObject({ picked: 0, checked: 1, failed: 1 });
    expect(down.calls.slice(1).map((call) => call.path.split("/")[5])).toEqual([mintOf(1)]);

    const limited = fakeCoinGecko(() => new CoinGeckoError("rate_limited", "slow down"));
    const stopped = await runWhaleRefresh(NOW + 5 * 60_000, { client: db, coingecko: limited.client, candidates: async () => candidates });
    expect(stopped).toMatchObject({ picked: 0, checked: 0, failed: 1 });
    expect(limited.calls).toHaveLength(1);
  });

  it("stops on a rate limit, and counts other failures", async () => {
    await syncWhaleTokens(db, Array.from({ length: 10 }, (_, index) => pick(index, 1_000 + index)), NOW);
    const limited = fakeCoinGecko(() => new CoinGeckoError("rate_limited", "slow down"));
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: limited.client });
    expect(limited.calls.length).toBeLessThanOrEqual(CONCURRENCY);
    expect(summary.failed).toBe(limited.calls.length);
    expect(summary.checked).toBe(0);

    const missing = fakeCoinGecko(() => new CoinGeckoError("not_found", "no trades"));
    const next = await runWhaleRefresh(NOW + 5 * 60_000, { client: db, coingecko: missing.client });
    // "Not found" counts as read, so the token waits for its next turn.
    expect(next).toMatchObject({ checked: CALLS_PER_RUN, failed: 0 });
  });

  it("runs once at a time across instances and spaces extra callers", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW);
    const { client, calls } = fakeCoinGecko(tradesAnswer);
    expect((await runWhaleRefresh(NOW, { client: db, coingecko: client })).skipped).toBeNull();
    expect((await runWhaleRefresh(NOW + 60_000, { client: db, coingecko: client })).skipped).toBe("busy");
    expect(calls).toHaveLength(1);
  });

  it("never throws when the database is unavailable", async () => {
    const broken = { execute: async () => Promise.reject(new Error("offline")) } as unknown as Client;
    const { client } = fakeCoinGecko(tradesAnswer);
    expect(await runWhaleRefresh(NOW, { client: broken, coingecko: client })).toMatchObject({ skipped: "database_error" });
  });
});
