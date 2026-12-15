import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CoinGeckoError, type CoinGeckoClient, type QueryValue, type RequestOptions } from "@/lib/data/coingecko/client";
import { WHALE_DAILY_CAPS, whaleCreditsUsed } from "@/lib/data/whales/budget";
import {
  AGE_SIGNATURES,
  CALLS_PER_RUN,
  CONCURRENCY,
  LIST_CALLS_PER_RUN,
  PICK_EVERY_MS,
  PICK_PAGES,
  PICK_PATH,
  runWhaleRefresh,
  TRADERS_EVERY_MS,
} from "@/lib/data/whales/refresh";
import { readWhaleFeed, readWhaleWatch, syncWhaleTokens, whaleSchedule } from "@/lib/data/whales/store";
import { readTokenLists, readWalletProfile } from "@/lib/data/whales/wallets";
import { SolanaRpcError, type SolanaRpcClient } from "@/lib/data/solana/rpc";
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

const TRADER = "7".repeat(44);
const HOLDER = "8".repeat(44);
const SENDER = "9".repeat(44);

/** One $25K buy of the mint asked for (and the pool list for the pick, one top trader and one top holder). */
function answers(path: string, query?: Record<string, QueryValue>, volumeUsd = "25000") {
  if (path === POOLS) return poolsAnswer(Number(query?.page ?? 1));
  if (path.endsWith("/top_traders")) {
    return { data: { attributes: { traders: [{ address: TRADER, realized_pnl_usd: "52000.5", unrealized_pnl_usd: "-10", total_buy_usd: "90000", total_sell_usd: "142000", total_buy_count: 4, total_sell_count: 2, name: null, label: "Some Exchange", type: null }] } } };
  }
  if (path.endsWith("/top_holders")) {
    return { data: { attributes: { holders: [{ rank: 1, address: HOLDER, label: null, amount: "1000", percentage: "4.5", value: "880000" }] } } };
  }
  const mint = path.split("/")[5];
  return {
    data: [
      {
        id: `trade-${mint.slice(0, 4)}`,
        attributes: {
          tx_hash: "A".repeat(88),
          tx_from_address: SENDER,
          from_token_address: WSOL,
          to_token_address: mint,
          to_token_amount: "1000",
          price_to_in_usd: "25",
          volume_in_usd: volumeUsd,
          block_timestamp: new Date(NOW - MINUTE).toISOString(),
        },
      },
    ],
  };
}

function pick(index: number, volume: number) {
  return { mint: mintOf(index), slug: `coin-${index}`, symbol: `C${index}`, name: `Coin ${index}`, image: null, volume24h: volume };
}

const tradeCalls = (calls: Call[]) => calls.filter((call) => call.path.endsWith("/trades"));
const listCalls = (calls: Call[]) => calls.filter((call) => call.path.endsWith("/top_traders") || call.path.endsWith("/top_holders"));

/** A fake Solana RPC: every wallet has `signatures` signatures, the oldest at `oldestAt`. */
function fakeRpc(signatures: number, oldestAt: number, fail?: SolanaRpcError): { rpc: SolanaRpcClient; calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    rpc: {
      isPublic: false,
      async call<T>(method: string, params: readonly unknown[] = []) {
        calls.push([method, ...params]);
        if (fail) throw fail;
        const result = Array.from({ length: signatures }, (_, index) => ({ signature: "S".repeat(88), blockTime: Math.floor(oldestAt / 1000) + (signatures - index) * 60 }));
        return { result: result as T, fetchedAt: new Date(NOW).toISOString() };
      },
    },
  };
}

let db: Client;

beforeEach(async () => {
  db = createClient({ url: ":memory:" });
  await migrate(db);
});

afterEach(() => db.close());

describe("runWhaleRefresh", () => {
  it("runs the whale alerts after saving new trades, and a failing alert step never fails the run", async () => {
    const seen: Array<[Client, number]> = [];
    const { client } = fakeCoinGecko(answers);
    const summary = await runWhaleRefresh(NOW, {
      client: db,
      coingecko: client,
      afterSave: async (given, at) => {
        seen.push([given, at]);
        return 3;
      },
    });
    expect(summary).toMatchObject({ saved: CALLS_PER_RUN, alerts: 3, skipped: null });
    expect(seen).toEqual([[db, NOW]]);

    const other = createClient({ url: ":memory:" });
    await migrate(other);
    const failing = await runWhaleRefresh(NOW, {
      client: other,
      coingecko: fakeCoinGecko(answers).client,
      afterSave: async () => {
        throw new Error("push service down");
      },
    });
    expect(failing).toMatchObject({ saved: CALLS_PER_RUN, alerts: 0, skipped: null });
    other.close();
  });

  it("follows the tokens accounts get whale alerts for, naming new ones with one call, and writes only on a change", async () => {
    const WATCH_A = mintOf(200); // named by the live list
    const WATCH_B = mintOf(201); // named by the multi-token call
    const UNKNOWN = mintOf(202); // the multi-token call does not know it
    const multi = (path: string) => path.startsWith("/onchain/networks/solana/tokens/multi/");
    const { client, calls } = fakeCoinGecko((path, query) =>
      multi(path)
        ? { data: [{ id: `solana_${WATCH_B}`, type: "token", attributes: { address: WATCH_B, symbol: "BEE", name: "Bee coin", image_url: "https://coin-images.coingecko.com/coins/images/2/small/b.png", coingecko_coin_id: "bee-coin" } }] }
        : answers(path, query),
    );
    const listed: WhaleCandidate[] = [
      { mint: WATCH_A, slug: "aye", symbol: "AYE", name: "Aye", image: null, sector: "Meme", metrics: {} as WhaleCandidate["metrics"] },
    ];
    const asked: string[][] = [];
    const deps = {
      client: db,
      coingecko: client,
      candidates: async () => listed,
      watchers: async () => [
        { tokens: [WATCH_B], watchIds: ["aye", "bee-coin", "nowhere"] },
        { tokens: [UNKNOWN, WSOL], watchIds: [WATCH_B] },
      ],
      mintsFor: async (ids: readonly string[]) => {
        asked.push([...ids]);
        return new Map(ids.includes("bee-coin") ? [["bee-coin", WATCH_B]] : []);
      },
    };
    const summary = await runWhaleRefresh(NOW, deps);
    expect(summary).toMatchObject({ picked: WHALE_TOKEN_COUNT, watched: 3, skipped: null });
    // Only ids neither stored nor on the live list are looked up.
    expect(asked).toEqual([["bee-coin", "nowhere"]]);
    // One naming call for the two tokens the list does not name, cached for an hour.
    const naming = calls.filter((call) => multi(call.path));
    expect(naming).toHaveLength(1);
    expect(naming[0].path.split("/").pop()?.split(",").sort()).toEqual([UNKNOWN, WATCH_B].sort());
    expect(naming[0].options).toMatchObject({ revalidateSeconds: 3_600, maxRetries: 0 });
    expect(await whaleCreditsUsed(db, NOW)).toMatchObject({ pick: PICK_PAGES, trades: CALLS_PER_RUN + 1 });

    const stored = await readWhaleWatch(db);
    expect(stored.watched).toEqual(expect.arrayContaining([{ mint: WATCH_B, users: 2 }, { mint: WATCH_A, users: 1 }, { mint: UNKNOWN, users: 1 }]));
    expect(stored.mintBySlug.get("aye")).toBe(WATCH_A);
    expect(stored.mintBySlug.get("bee-coin")).toBe(WATCH_B);
    expect(stored.mintBySlug.get(UNKNOWN)).toBe(UNKNOWN); // stored under its mint, never asked for again
    // The watched tokens take places among the followed ones and are read at least every 20 minutes.
    const schedule = await whaleSchedule(db, NOW);
    expect(schedule).toHaveLength(WHALE_TOKEN_COUNT);
    expect(schedule.filter((token) => token.watched).map((token) => token.mint).sort()).toEqual([UNKNOWN, WATCH_A, WATCH_B].sort());
    // The run read the watched (never-read) tokens among its first calls.
    expect(tradeCalls(calls).map((call) => call.path.split("/")[5])).toEqual(expect.arrayContaining([UNKNOWN, WATCH_A, WATCH_B]));

    // Next run: nothing new to name, nothing changed, so no naming call and no write.
    const before = calls.length;
    const again = await runWhaleRefresh(NOW + 5 * MINUTE, deps);
    expect(again).toMatchObject({ watched: 3, skipped: null });
    expect(calls.slice(before).filter((call) => multi(call.path))).toEqual([]);
    // "bee-coin" is stored now; only the id nobody can place is looked up again.
    expect(asked).toEqual([["bee-coin", "nowhere"], ["nowhere"]]);
  });

  it("is skipped without live data", async () => {
    expect(await runWhaleRefresh(NOW, { client: db, coingecko: null })).toMatchObject({ skipped: "not_live" });
  });

  it("picks from the busiest pools, then reads a few followed tokens per run, uncached", async () => {
    const { client, calls } = fakeCoinGecko(answers);
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: client });
    // Three pages of 20 token pools: the 40 with the most volume are followed.
    expect(summary).toEqual({ picked: WHALE_TOKEN_COUNT, checked: CALLS_PER_RUN, saved: CALLS_PER_RUN, failed: 0, lists: LIST_CALLS_PER_RUN, ages: 0, capped: false, watched: 0, alerts: 0, skipped: null });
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
    expect(await whaleCreditsUsed(db, NOW)).toMatchObject({ pick: PICK_PAGES, trades: CALLS_PER_RUN, traders: LIST_CALLS_PER_RUN });

    // The next run reads other tokens and keeps the pick; after PICK_EVERY_MS it picks again.
    const later = await runWhaleRefresh(NOW + 5 * MINUTE, { client: db, coingecko: client });
    expect(later).toMatchObject({ picked: 0, checked: CALLS_PER_RUN });
    expect(new Set(tradeCalls(calls).map((call) => call.path)).size).toBe(2 * CALLS_PER_RUN);
    const again = await runWhaleRefresh(NOW + PICK_EVERY_MS, { client: db, coingecko: client });
    expect(again.picked).toBe(WHALE_TOKEN_COUNT);

    const feed = await readWhaleFeed(db, { min: 10_000, side: "all", mint: null, limit: 300, smart: false }, NOW + PICK_EVERY_MS);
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
    const feed = await readWhaleFeed(db, { min: 10_000, side: "all", mint: null, limit: 300, smart: false }, NOW);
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
    const used = await whaleCreditsUsed(db, NOW);
    expect(used.trades).toBe(tradeCalls(limited.calls).length);
    expect(used.traders).toBe(listCalls(limited.calls).length);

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
        { sql: "INSERT INTO whale_budget (day, kind, used) VALUES ('2026-12-15', 'traders', ?)", args: [WHALE_DAILY_CAPS.traders] },
      ],
      "write",
    );
    const { client, calls } = fakeCoinGecko(answers);
    const capped = await runWhaleRefresh(NOW + PICK_EVERY_MS, { client: db, coingecko: client });
    expect(capped).toMatchObject({ picked: 0, checked: 2, lists: 0, capped: true });
    expect(calls).toHaveLength(2);
    expect(await whaleCreditsUsed(db, NOW)).toMatchObject({ trades: WHALE_DAILY_CAPS.trades, pick: WHALE_DAILY_CAPS.pick, traders: WHALE_DAILY_CAPS.traders });

    const nextDay = Date.UTC(2026, 11, 16, 0, 5);
    const fresh = await runWhaleRefresh(nextDay, { client: db, coingecko: client });
    expect(fresh).toMatchObject({ picked: WHALE_TOKEN_COUNT, capped: false });
  });

  it("starts the list calls first and gives back credits for calls a run had no time for", async () => {
    await syncWhaleTokens(db, Array.from({ length: 10 }, (_, index) => pick(index, 1_000 + index)), NOW);
    let ticks = 0;
    // The deadline is read once, then each lane checks the clock before a call: only two calls start, and the
    // (slow) list calls go first.
    const clock = () => (ticks++ < 3 ? NOW : NOW + 10 * MINUTE);
    const { client, calls } = fakeCoinGecko(answers);
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: client, clock });
    expect(listCalls(calls)).toHaveLength(2);
    expect(calls).toHaveLength(2);
    expect(summary).toMatchObject({ checked: 0, lists: 2, capped: false });
    // The trade calls that never started give their credits back.
    expect((await whaleCreditsUsed(db, NOW)).traders).toBe(2);
    expect((await whaleCreditsUsed(db, NOW)).trades ?? 0).toBe(0);
  });

  it("runs once at a time across instances and spaces extra callers", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW);
    const { client, calls } = fakeCoinGecko(answers);
    expect((await runWhaleRefresh(NOW, { client: db, coingecko: client })).skipped).toBeNull();
    expect((await runWhaleRefresh(NOW + MINUTE, { client: db, coingecko: client })).skipped).toBe("busy");
    expect(tradeCalls(calls)).toHaveLength(1);
    expect(calls).toHaveLength(1 + LIST_CALLS_PER_RUN);
  });

  it("reads each followed token's top traders and holders in turn, a few per run", async () => {
    await syncWhaleTokens(db, [pick(1, 5), pick(2, 4)], NOW);
    // An empty pool list keeps the pick: only these two tokens are followed.
    const { client, calls } = fakeCoinGecko((path, query) => (path === POOLS ? { data: [] } : answers(path, query)));
    const first = await runWhaleRefresh(NOW, { client: db, coingecko: client, rpc: null });
    expect(first).toMatchObject({ lists: 2, failed: 0 });
    // One traders list and one holders list, both of the first token, uncached.
    expect(listCalls(calls).map((call) => [call.path.split("/")[5], call.path.split("/")[6], call.query])).toEqual([
      [mintOf(1), "top_traders", { traders: 50, sort: "realized_pnl_usd_desc", include_address_label: true }],
      [mintOf(1), "top_holders", { holders: 40 }],
    ]);
    expect(listCalls(calls)[0].options).toMatchObject({ revalidateSeconds: 0, maxRetries: 0 });
    const lists = await readTokenLists(db, mintOf(1), 50);
    expect(lists.traders).toMatchObject([{ wallet: TRADER, realizedPnl: 52000.5, label: "Some Exchange", buys: 4, checkedAt: NOW }]);
    expect(lists.holders).toMatchObject([{ wallet: HOLDER, rank: 1, percentage: 4.5, valueUsd: 880000 }]);

    // The next run reads the second token's; after that nothing is due until TRADERS_EVERY_MS.
    await runWhaleRefresh(NOW + 5 * MINUTE, { client: db, coingecko: client, rpc: null });
    expect(listCalls(calls).slice(2).map((call) => call.path.split("/")[5])).toEqual([mintOf(2), mintOf(2)]);
    expect((await runWhaleRefresh(NOW + 10 * MINUTE, { client: db, coingecko: client, rpc: null })).lists).toBe(0);
    const later = await runWhaleRefresh(NOW + TRADERS_EVERY_MS + 5 * MINUTE, { client: db, coingecko: client, rpc: null });
    expect(later.lists).toBe(2);
    // Traders lists are due again (holders only after HOLDERS_EVERY_MS).
    expect(listCalls(calls).slice(4).map((call) => call.path.split("/").slice(5, 7).join(" "))).toEqual([`${mintOf(1)} top_traders`, `${mintOf(2)} top_traders`]);
  });

  it("marks a list the plan or the source does not cover as read, without ending the run", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW);
    const restricted = fakeCoinGecko((path, query) =>
      path.endsWith("/top_traders") ? new CoinGeckoError("plan_restricted", "no") : path.endsWith("/top_holders") ? new CoinGeckoError("bad_request", "old token") : answers(path, query),
    );
    const summary = await runWhaleRefresh(NOW, { client: db, coingecko: restricted.client, rpc: null });
    expect(summary).toMatchObject({ checked: 1, lists: 2, failed: 0 });
    // Read: not asked again in the next run.
    await runWhaleRefresh(NOW + 5 * MINUTE, { client: db, coingecko: restricted.client, rpc: null });
    expect(listCalls(restricted.calls)).toHaveLength(2);
  });

  it("reads the age of wallets behind large trades from the blockchain, once", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW);
    const { client } = fakeCoinGecko((path, query) => answers(path, query, "60000"));
    // The trades are saved in the first run; their wallet's age is read in the next.
    await runWhaleRefresh(NOW, { client: db, coingecko: client, rpc: null });
    const young = fakeRpc(12, NOW - 2 * 86_400_000);
    const second = await runWhaleRefresh(NOW + 5 * MINUTE, { client: db, coingecko: client, rpc: young.rpc });
    expect(second.ages).toBe(1);
    expect(young.calls).toEqual([["getSignaturesForAddress", SENDER, { limit: AGE_SIGNATURES }]]);
    const profile = await readWalletProfile(db, SENDER, NOW + 5 * MINUTE);
    expect(profile.firstTxAt).toBe(NOW - 2 * 86_400_000 + 60_000);
    expect(profile.labels.map((label) => label.kind)).toContain("new");
    // Read once: not asked again.
    await runWhaleRefresh(NOW + 10 * MINUTE, { client: db, coingecko: client, rpc: young.rpc });
    expect(young.calls).toHaveLength(1);
  });

  it("keeps a busy wallet's age unknown, and stops age reads on a rate limit", async () => {
    await syncWhaleTokens(db, [pick(1, 5)], NOW);
    const { client } = fakeCoinGecko((path, query) => answers(path, query, "60000"));
    await runWhaleRefresh(NOW, { client: db, coingecko: client, rpc: null });
    const limited = fakeRpc(0, NOW, new SolanaRpcError("rate_limited", "slow down"));
    expect((await runWhaleRefresh(NOW + 5 * MINUTE, { client: db, coingecko: client, rpc: limited.rpc })).ages).toBe(0);
    // A full page of signatures does not reach the first transaction.
    const busy = fakeRpc(AGE_SIGNATURES, NOW - 2 * 86_400_000);
    expect((await runWhaleRefresh(NOW + 10 * MINUTE, { client: db, coingecko: client, rpc: busy.rpc })).ages).toBe(1);
    const profile = await readWalletProfile(db, SENDER, NOW + 10 * MINUTE);
    expect(profile).toMatchObject({ firstTxAt: null, ageCheckedAt: NOW + 10 * MINUTE });
    expect(profile.oldestSeenAt).toBe(NOW - 2 * 86_400_000 + 60_000);
    expect(profile.labels.map((label) => label.kind)).not.toContain("new");
  });

  it("never throws when the database is unavailable", async () => {
    const broken = { execute: async () => Promise.reject(new Error("offline")) } as unknown as Client;
    const { client } = fakeCoinGecko(answers);
    expect(await runWhaleRefresh(NOW, { client: broken, coingecko: client })).toMatchObject({ skipped: "database_error" });
  });
});
