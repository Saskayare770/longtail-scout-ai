import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CoinGeckoError, type CoinGeckoClient, type QueryValue, type RequestOptions } from "@/lib/data/coingecko/client";
import { WHALE_DAILY_CAPS, whaleCreditsUsed } from "@/lib/data/whales/budget";
import { CALLS_PER_RUN, CONCURRENCY, PICK_EVERY_MS, PICK_PAGES, PICK_PATH, runWhaleRefresh } from "@/lib/data/whales/refresh";
import { readWhaleFeed, syncWhaleTokens } from "@/lib/data/whales/store";
import { migrate } from "@/lib/db/schema";
import { WHALE_MIN_USD, WHALE_TOKEN_COUNT, type WhaleCandidate } from "@/lib/whales";

/** Fake CoinGecko client and invented answers only; never a real API call. */

const NOW = Date.UTC(2026, 11, 15, 12);
const MINUTE = 60_000;
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const POOLS = PICK_PATH;

/** A distinct valid mint per index. */
function mintOf(index: number): string {
  return `${BASE58[Math.floor(index / BASE58.length) % BASE58.length]}${BASE58[index % BASE58.length]}`.padEnd(44, "z");
}

interface Call {
  path: string;
  query?: Record<string, QueryValue>;
  options?: RequestOptions;
}

function fakeCoinGecko(answer: (path: string, query?: Record<string, QueryValue>) => unknown): { client: CoinGeckoClient; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      async get<T>(path: string, query?: Record<string, QueryValue>, options?: RequestOptions) {
        calls.push({ path, query, options });
        const data = answer(path, query);
        if (data instanceof Error) throw data;
        return { data: data as T, fetchedAt: new Date(NOW).toISOString() };
      },
    },
  };
}

/** A page of 20 pools, token/SOL, the lower the index the more volume (plus one SOL/USDC pool on page 1). */
function poolsAnswer(page: number) {
  const indexes = Array.from({ length: 20 }, (_, offset) => (page - 1) * 20 + offset);
  const tokenRef = (mint: string) => ({ data: { id: `solana_${mint}`, type: "token" } });
  const data = indexes.map((index) => ({
    type: "pool",
    attributes: { volume_usd: { h24: String(1_000_000 - index) }, reserve_in_usd: "500000", base_token_price_usd: "2", quote_token_price_usd: "200" },
    relationships: { base_token: tokenRef(mintOf(index)), quote_token: tokenRef(WSOL) },
  }));
  if (page === 1) {
    data.unshift({
      type: "pool",
      attributes: { volume_usd: { h24: "9000000000" }, reserve_in_usd: "90000000", base_token_price_usd: "200", quote_token_price_usd: "1" },
      relationships: { base_token: tokenRef(WSOL), quote_token: tokenRef(USDC) },
    });
  }
  return {
    data,
    included: indexes.map((index) => ({ id: `solana_${mintOf(index)}`, type: "token", attributes: { address: mintOf(index), symbol: `T${index}`, name: `Token ${index}`, coingecko_coin_id: `token-${index}` } })),
  };
}

/** One $25K buy of the mint asked for (and the pool list for the pick). */
function answers(path: string, query?: Record<string, QueryValue>) {
  if (path === POOLS) return poolsAnswer(Number(query?.page ?? 1));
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
          block_timestamp: new Date(NOW - MINUTE).toISOString(),
        },
      },
    ],
  };
}

function pick(index: number, volume: number) {
  return { mint: mintOf(index), slug: `coin-${index}`, symbol: `C${index}`, name: `Coin ${index}`, image: null, volume24h: volume };
}

const tradeCalls = (calls: Call[]) => calls.filter((call) => call.path !== POOLS);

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

  it("picks from the busiest pools, then reads a few followed tokens per run, uncached", async () => {
    const { client, calls } = fakeCoinGecko(answers);
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: client });
    // Three pages of 20 token pools: the 40 with the most volume are followed.
    expect(summary).toEqual({ picked: WHALE_TOKEN_COUNT, checked: CALLS_PER_RUN, saved: CALLS_PER_RUN, failed: 0, capped: false, skipped: null });
    // PICK_PAGES pool list pages, uncached, then the trades.
    const pages = calls.filter((call) => call.path === POOLS);
    expect(pages.map((call) => call.query)).toEqual(
      Array.from({ length: PICK_PAGES }, (_, index) => ({
        networks: "solana",
        sort: "h24_volume_usd_desc",
        reserve_in_usd_min: 100_000,
        checks: "on_coingecko",
        include: "base_token,quote_token",
        page: index + 1,
      })),
    );
    expect(pages[0].options).toMatchObject({ revalidateSeconds: 0, maxRetries: 0 });
    const trades = tradeCalls(calls);
    expect(trades).toHaveLength(CALLS_PER_RUN);
    expect(trades[0].path).toMatch(/^\/onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{44}\/trades$/);
    expect(trades[0].query).toEqual({ trade_volume_in_usd_greater_than: WHALE_MIN_USD });
    expect(trades[0].options).toMatchObject({ revalidateSeconds: 0, maxRetries: 0 });
    expect(trades[0].options?.deadline).toBeGreaterThan(0);
    // Wrapped SOL and USDC are never followed.
    for (const call of trades) expect([WSOL, USDC]).not.toContain(call.path.split("/")[5]);
    expect(await whaleCreditsUsed(db, NOW)).toMatchObject({ pick: PICK_PAGES, trades: CALLS_PER_RUN });

    // The next run reads other tokens and keeps the pick; after PICK_EVERY_MS it picks again.
    const later = await runWhaleRefresh(NOW + 5 * MINUTE, { client: db, coingecko: client });
    expect(later).toMatchObject({ picked: 0, checked: CALLS_PER_RUN });
    expect(new Set(tradeCalls(calls).map((call) => call.path)).size).toBe(2 * CALLS_PER_RUN);
    const again = await runWhaleRefresh(NOW + PICK_EVERY_MS, { client: db, coingecko: client });
    expect(again.picked).toBe(WHALE_TOKEN_COUNT);

    const feed = await readWhaleFeed(db, { min: 10_000, side: "all", mint: null, limit: 300 }, NOW + PICK_EVERY_MS);
    expect(feed.tokens).toHaveLength(WHALE_TOKEN_COUNT);
    expect(feed.trades).toHaveLength(3 * CALLS_PER_RUN);
  });

  it("names tokens as a recent live list does, without waiting for a build", async () => {
    const listed: WhaleCandidate = {
      mint: mintOf(0),
      slug: "coin-zero",
      symbol: "ZERO",
      name: "Coin Zero",
      image: null,
      sector: "Meme",
      metrics: { volume24h: 1, liquidity: 1, price: 2, change24h: 5, change7d: 10 } as WhaleCandidate["metrics"],
    };
    const { client } = fakeCoinGecko(answers);
    await runWhaleRefresh(NOW, { client: db, coingecko: client, candidates: async () => [listed, { ...listed, mint: mintOf(1), sector: "LST" }] });
    const feed = await readWhaleFeed(db, { min: 10_000, side: "all", mint: null, limit: 300 }, NOW);
    expect(feed.tokens[0]).toMatchObject({ mint: mintOf(0), slug: "coin-zero", symbol: "ZERO" });
    expect(feed.tokens.find((token) => token.mint === mintOf(1))).toBeUndefined(); // the list's LST is left out
    expect(feed.tokens.find((token) => token.mint === mintOf(2))).toMatchObject({ slug: mintOf(2), symbol: "T2" });
  });

  it("keeps the old pick when the pool list fails, and stops on a rate limit", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW - PICK_EVERY_MS);
    const down = fakeCoinGecko((path, query) => (path === POOLS ? new CoinGeckoError("upstream", "down") : answers(path, query)));
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: down.client });
    expect(summary).toMatchObject({ picked: 0, checked: 1, failed: PICK_PAGES });
    expect(tradeCalls(down.calls).map((call) => call.path.split("/")[5])).toEqual([mintOf(1)]);

    const limited = fakeCoinGecko(() => new CoinGeckoError("rate_limited", "slow down"));
    const stopped = await runWhaleRefresh(NOW + 5 * MINUTE, { client: db, coingecko: limited.client });
    expect(stopped).toMatchObject({ picked: 0, checked: 0, failed: PICK_PAGES });
    expect(tradeCalls(limited.calls)).toHaveLength(0);
  });

  it("stops on a rate limit, and counts other failures", async () => {
    await syncWhaleTokens(db, Array.from({ length: 10 }, (_, index) => pick(index, 1_000 + index)), NOW);
    const limited = fakeCoinGecko(() => new CoinGeckoError("rate_limited", "slow down"));
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: limited.client });
    expect(limited.calls.length).toBeLessThanOrEqual(CONCURRENCY);
    expect(summary.failed).toBe(limited.calls.length);
    expect(summary.checked).toBe(0);
    // Credits for calls that never started go back.
    expect((await whaleCreditsUsed(db, NOW)).trades).toBe(limited.calls.length);

    const missing = fakeCoinGecko(() => new CoinGeckoError("not_found", "no trades"));
    const next = await runWhaleRefresh(NOW + 5 * MINUTE, { client: db, coingecko: missing.client });
    // "Not found" counts as read, so the token waits for its next turn.
    expect(next).toMatchObject({ checked: CALLS_PER_RUN, failed: 0 });
  });

  it("holds calls back once a daily credit cap is reached, until the next UTC day", async () => {
    await syncWhaleTokens(db, Array.from({ length: 10 }, (_, index) => pick(index, 1_000 + index)), NOW);
    await db.batch(
      [
        { sql: "INSERT INTO whale_budget (day, kind, used) VALUES ('2026-12-15', 'trades', ?)", args: [WHALE_DAILY_CAPS.trades - 2] },
        { sql: "INSERT INTO whale_budget (day, kind, used) VALUES ('2026-12-15', 'pick', ?)", args: [WHALE_DAILY_CAPS.pick] },
      ],
      "write",
    );
    const { client, calls } = fakeCoinGecko(answers);
    const capped = await runWhaleRefresh(NOW + PICK_EVERY_MS, { client: db, coingecko: client });
    expect(capped).toMatchObject({ picked: 0, checked: 2, capped: true });
    expect(calls).toHaveLength(2);
    expect(await whaleCreditsUsed(db, NOW)).toMatchObject({ trades: WHALE_DAILY_CAPS.trades, pick: WHALE_DAILY_CAPS.pick });

    const nextDay = Date.UTC(2026, 11, 16, 0, 5);
    const fresh = await runWhaleRefresh(nextDay, { client: db, coingecko: client });
    expect(fresh).toMatchObject({ picked: WHALE_TOKEN_COUNT, capped: false });
  });

  it("gives back credits for calls a run had no time for", async () => {
    await syncWhaleTokens(db, Array.from({ length: 10 }, (_, index) => pick(index, 1_000 + index)), NOW);
    let ticks = 0;
    // The deadline is read once, then each lane checks the clock before a call: only two calls start.
    const clock = () => (ticks++ < 3 ? NOW : NOW + 10 * MINUTE);
    const { client, calls } = fakeCoinGecko(answers);
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: client, clock });
    expect(calls).toHaveLength(2);
    expect(summary).toMatchObject({ checked: 2, capped: false });
    expect((await whaleCreditsUsed(db, NOW)).trades).toBe(2);
  });

  it("runs once at a time across instances and spaces extra callers", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW);
    const { client, calls } = fakeCoinGecko(answers);
    expect((await runWhaleRefresh(NOW, { client: db, coingecko: client })).skipped).toBeNull();
    expect((await runWhaleRefresh(NOW + MINUTE, { client: db, coingecko: client })).skipped).toBe("busy");
    expect(calls).toHaveLength(1);
  });

  it("never throws when the database is unavailable", async () => {
    const broken = { execute: async () => Promise.reject(new Error("offline")) } as unknown as Client;
    const { client } = fakeCoinGecko(answers);
    expect(await runWhaleRefresh(NOW, { client: broken, coingecko: client })).toMatchObject({ skipped: "database_error" });
  });
});
