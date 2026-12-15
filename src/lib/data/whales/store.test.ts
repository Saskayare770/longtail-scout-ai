import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireWhaleLease,
  followedMints,
  followedTokens,
  lastPickedAt,
  markWhaleChecked,
  readWhaleFeed,
  readWhaleWatch,
  releaseWhaleLease,
  sameWatch,
  saveWhaleTrades,
  staleWhaleCleanup,
  syncWhaleTokens,
  syncWhaleWatch,
  WHALE_KEEP_MS,
  WHALE_RETENTION_MS,
  WHALE_WINDOW_MS,
  whaleSchedule,
} from "@/lib/data/whales/store";
import { saveTopTraders } from "@/lib/data/whales/wallets";
import { migrate } from "@/lib/db/schema";
import type { WhalePick, WhaleQuery, WhaleTrade } from "@/lib/whales";

const NOW = Date.UTC(2026, 11, 15, 12);
const MINUTE = 60_000;
const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const MINT_C = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

function candidate(mint: string, symbol: string, volume: number): WhalePick {
  return {
    mint,
    slug: symbol.toLowerCase(),
    symbol,
    name: `${symbol} token`,
    image: "https://coin-images.coingecko.com/coins/images/1/small/x.png",
    volume24h: volume,
  };
}

function trade(id: string, side: "buy" | "sell", volumeUsd: number, at: number): WhaleTrade {
  return { id, txHash: "A".repeat(88), wallet: "9".repeat(44), side, volumeUsd, tokenAmount: 10, priceUsd: 1, poolAddress: null, dex: "orca", at };
}

const QUERY: WhaleQuery = { min: 10_000, side: "all", mint: null, limit: 100, smart: false };

let client: Client;

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrate(client);
});

afterEach(() => client.close());

describe("whale store", () => {
  it("records picks and keeps a token followed for a while after the last pick that chose it", async () => {
    expect(await lastPickedAt(client)).toBeNull();
    expect(await syncWhaleTokens(client, [], NOW)).toBe(0);
    expect(await lastPickedAt(client)).toBeNull(); // an empty pick changes nothing
    expect(await whaleSchedule(client, NOW)).toEqual([]);
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 3e6), candidate(MINT_B, "BBB", 2e6), candidate(MINT_C, "CCC", 1e6)], NOW);
    expect(await lastPickedAt(client)).toBe(NOW);
    await markWhaleChecked(client, MINT_A, NOW);
    await saveWhaleTrades(client, MINT_B, [trade(`${MINT_B}:1`, "buy", 20_000, NOW - MINUTE), trade(`${MINT_B}:old`, "buy", 20_000, NOW - WHALE_WINDOW_MS - 1)], NOW - MINUTE);
    const schedule = await whaleSchedule(client, NOW);
    expect(schedule.sort((x, y) => x.mint.localeCompare(y.mint))).toEqual(
      [
        { mint: MINT_A, checkedAt: NOW, trades24h: 0, watched: false },
        { mint: MINT_B, checkedAt: NOW - MINUTE, trades24h: 1, watched: false },
        { mint: MINT_C, checkedAt: null, trades24h: 0, watched: false },
      ].sort((x, y) => x.mint.localeCompare(y.mint)),
    );
    // A later pick without C: C stays followed for WHALE_KEEP_MS, then only names its older trades.
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 3e6), candidate(MINT_B, "BBB", 2e6)], NOW + MINUTE);
    expect((await whaleSchedule(client, NOW + MINUTE)).map((row) => row.mint).sort()).toEqual([MINT_A, MINT_B, MINT_C].sort());
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 3e6)], NOW + WHALE_KEEP_MS + MINUTE);
    expect((await whaleSchedule(client, NOW + WHALE_KEEP_MS + MINUTE)).map((row) => row.mint).sort()).toEqual([MINT_A, MINT_B].sort());
  });

  it("follows the newest pick first, then by volume, up to the count", () => {
    const rows = [
      { mint: "old-big", pickedAt: NOW - MINUTE, volume: 9e9 },
      { mint: "new-small", pickedAt: NOW, volume: 1 },
      { mint: "new-big", pickedAt: NOW, volume: 5 },
      { mint: "old-unknown", pickedAt: NOW - MINUTE, volume: null },
      { mint: "expired", pickedAt: NOW - WHALE_KEEP_MS - 1, volume: 9e12 },
    ];
    expect([...followedMints(rows, NOW, 10)]).toEqual(["new-big", "new-small", "old-big", "old-unknown"]);
    expect([...followedMints(rows, NOW, 3)]).toEqual(["new-big", "new-small", "old-big"]);
    expect(followedMints(rows, null).size).toBe(0);
  });

  it("stores each trade once and marks the token as read", async () => {
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 3e6)], NOW);
    const first = [trade(`${MINT_A}:1`, "buy", 20_000, NOW - MINUTE), trade(`${MINT_A}:2`, "sell", 60_000, NOW - 2 * MINUTE)];
    expect(await saveWhaleTrades(client, MINT_A, first, NOW)).toBe(2);
    expect(await saveWhaleTrades(client, MINT_A, [...first, trade(`${MINT_A}:3`, "buy", 15_000, NOW)], NOW + MINUTE)).toBe(1);
    const feed = await readWhaleFeed(client, QUERY, NOW + MINUTE);
    expect(feed.trades.map((item) => item.id)).toEqual([`${MINT_A}:3`, `${MINT_A}:1`, `${MINT_A}:2`]);
    expect(feed.updatedAt).toBe(NOW + MINUTE);
    expect(await saveWhaleTrades(client, MINT_A, [], NOW + 2 * MINUTE)).toBe(0);
    expect((await readWhaleFeed(client, QUERY, NOW + 2 * MINUTE)).updatedAt).toBe(NOW + 2 * MINUTE);
  });

  it("filters the feed by size, side, token and window, and sums flows per token", async () => {
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 3e6), candidate(MINT_B, "BBB", 2e6)], NOW);
    await saveWhaleTrades(
      client,
      MINT_A,
      [
        trade(`${MINT_A}:1`, "buy", 20_000, NOW - MINUTE),
        trade(`${MINT_A}:2`, "sell", 60_000, NOW - 2 * MINUTE),
        trade(`${MINT_A}:3`, "buy", 70_000, NOW - 3 * MINUTE),
        trade(`${MINT_A}:old`, "buy", 900_000, NOW - WHALE_WINDOW_MS - 1),
      ],
      NOW,
    );
    await saveWhaleTrades(client, MINT_B, [trade(`${MINT_B}:1`, "sell", 80_000, NOW - 4 * MINUTE)], NOW);

    const all = await readWhaleFeed(client, QUERY, NOW);
    expect(all.trades.map((item) => item.id)).toEqual([`${MINT_A}:1`, `${MINT_A}:2`, `${MINT_A}:3`, `${MINT_B}:1`]);
    expect(all.trades[0]).toMatchObject({ mint: MINT_A, side: "buy", volumeUsd: 20_000, dex: "orca", poolAddress: null });
    expect(all.tokens.map((token) => token.symbol)).toEqual(["AAA", "BBB"]);
    expect(all.liveOnly).toBe(false);

    const big = await readWhaleFeed(client, { ...QUERY, min: 50_000 }, NOW);
    expect(big.trades.map((item) => item.id)).toEqual([`${MINT_A}:2`, `${MINT_A}:3`, `${MINT_B}:1`]);
    // Flows cover every token and both sides at the minimum, whatever the side or token filter.
    const sells = await readWhaleFeed(client, { ...QUERY, min: 50_000, side: "sell", mint: MINT_A }, NOW);
    expect(sells.trades.map((item) => item.id)).toEqual([`${MINT_A}:2`]);
    expect(sells.flows.sort((a, b) => a.mint.localeCompare(b.mint))).toEqual([
      { mint: MINT_A, buyUsd: 70_000, sellUsd: 60_000, buys: 1, sells: 1, buyers: 1, sellers: 1, smartBuyUsd: 0, smartSellUsd: 0 },
      { mint: MINT_B, buyUsd: 0, sellUsd: 80_000, buys: 0, sells: 1, buyers: 0, sellers: 1, smartBuyUsd: 0, smartSellUsd: 0 },
    ].sort((a, b) => a.mint.localeCompare(b.mint)));

    const limited = await readWhaleFeed(client, { ...QUERY, limit: 5 }, NOW);
    expect(limited.trades).toHaveLength(4);
  });

  it("counts different wallets, keeps profitable wallets apart, and labels the listed wallets", async () => {
    const SMART = "7".repeat(44);
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 3e6)], NOW);
    await saveWhaleTrades(
      client,
      MINT_A,
      [
        trade(`${MINT_A}:1`, "buy", 20_000, NOW - MINUTE),
        trade(`${MINT_A}:2`, "buy", 30_000, NOW - 2 * MINUTE),
        { ...trade(`${MINT_A}:3`, "buy", 150_000, NOW - 3 * MINUTE), wallet: SMART },
      ],
      NOW,
    );
    await saveTopTraders(client, MINT_A, [{ wallet: SMART, realizedPnl: 40_000, unrealizedPnl: null, buyUsd: null, sellUsd: null, buys: null, sells: null, name: null, label: null, type: null }], NOW);
    const feed = await readWhaleFeed(client, QUERY, NOW);
    expect(feed.flows).toEqual([{ mint: MINT_A, buyUsd: 200_000, sellUsd: 0, buys: 3, sells: 0, buyers: 2, sellers: 0, smartBuyUsd: 150_000, smartSellUsd: 0 }]);
    expect(Object.keys(feed.labels)).toEqual([SMART]);
    expect(feed.labels[SMART].map((label) => label.kind)).toEqual(["profitable", "whale"]);
    const smart = await readWhaleFeed(client, { ...QUERY, smart: true }, NOW);
    expect(smart.trades.map((item) => item.id)).toEqual([`${MINT_A}:3`]);
  });

  it("names trades of a token that is no longer followed, after the followed ones", async () => {
    await syncWhaleTokens(client, [candidate(MINT_C, "CCC", 9e6)], NOW - WHALE_KEEP_MS - MINUTE);
    await saveWhaleTrades(client, MINT_C, [trade(`${MINT_C}:1`, "buy", 20_000, NOW - MINUTE)], NOW - MINUTE);
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 3e6)], NOW);
    const feed = await readWhaleFeed(client, QUERY, NOW);
    expect(feed.tokens.map((token) => token.symbol)).toEqual(["AAA", "CCC"]);
    expect(feed.trades.map((item) => item.mint)).toEqual([MINT_C]);
    expect(feed.updatedAt).toBeNull(); // the followed token was not read yet
  });

  it("keeps only allow-listed logos", async () => {
    await syncWhaleTokens(client, [{ ...candidate(MINT_A, "AAA", 1), image: "https://evil.example/x.png" }], NOW);
    expect((await readWhaleFeed(client, QUERY, NOW)).tokens[0].image).toBeNull();
  });

  it("deletes old trades, then tokens not picked for the retention once their trades are gone", async () => {
    await syncWhaleTokens(client, [candidate(MINT_C, "CCC", 1)], NOW - WHALE_RETENTION_MS - 2 * MINUTE);
    await saveWhaleTrades(client, MINT_C, [trade(`${MINT_C}:1`, "buy", 20_000, NOW - WHALE_RETENTION_MS - MINUTE)], NOW);
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 1)], NOW);
    await saveWhaleTrades(client, MINT_A, [trade(`${MINT_A}:1`, "buy", 20_000, NOW - MINUTE)], NOW);
    const count = async (table: string) => Number((await client.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);

    const [trades, tokens] = await client.batch(staleWhaleCleanup(NOW, 100), "write");
    expect([trades.rowsAffected, tokens.rowsAffected]).toEqual([1, 1]);
    expect(await count("whale_trades")).toBe(1);
    expect(await count("whale_tokens")).toBe(1);
  });

  it("follows watched tokens first, in places taken from the pick, and only with a stored row", () => {
    const rows: Array<{ mint: string; pickedAt: number; volume: number | null }> = Array.from({ length: 6 }, (_, index) => ({ mint: `M${index}`, pickedAt: NOW, volume: 100 - index }));
    rows.push({ mint: "W1", pickedAt: 0, volume: null }, { mint: "W2", pickedAt: 0, volume: null });
    const watch = [
      { mint: "W2", users: 1 },
      { mint: "W1", users: 3 },
      { mint: "M5", users: 1 }, // also picked: counts once, as watched
      { mint: "NOPE", users: 9 }, // no stored row yet: not followed
    ];
    const { followed, watched } = followedTokens(rows, NOW, watch, 5);
    expect([...watched].sort()).toEqual(["M5", "W1", "W2"]);
    expect([...followed].sort()).toEqual(["M0", "M1", "M5", "W1", "W2"]);
    // Without a pick yet, the watched tokens are still followed.
    expect([...followedTokens(rows, null, watch, 40).followed].sort()).toEqual(["M5", "W1", "W2"]);
    expect(followedTokens(rows, NOW, [], 5).followed).toEqual(followedMints(rows, NOW, 5));
  });

  it("stores the watch set, reads tokens followed only because of alerts, and keeps them through the cleanup", async () => {
    await syncWhaleTokens(client, [candidate(MINT_A, "AAA", 3e6)], NOW);
    const watched = { mint: MINT_C, slug: "ccc-coin", symbol: "CCC", name: "CCC token", image: "https://evil.example/x.png" };
    await syncWhaleWatch(client, [{ mint: MINT_C, users: 2 }, { mint: MINT_A, users: 1 }], [watched], NOW);
    const stored = await readWhaleWatch(client);
    expect(sameWatch(stored.watched, [{ mint: MINT_A, users: 1 }, { mint: MINT_C, users: 2 }])).toBe(true);
    expect(sameWatch(stored.watched, [{ mint: MINT_C, users: 3 }, { mint: MINT_A, users: 1 }])).toBe(false);
    expect(stored.mintBySlug.get("ccc-coin")).toBe(MINT_C);
    expect(stored.mintBySlug.get("aaa")).toBe(MINT_A);
    const image = await client.execute({ sql: "SELECT image, picked_at FROM whale_tokens WHERE mint = ?", args: [MINT_C] });
    expect(image.rows[0]).toMatchObject({ image: null, picked_at: 0 });

    const schedule = await whaleSchedule(client, NOW);
    expect(schedule.map((token) => [token.mint, token.watched]).sort()).toEqual([
      [MINT_A, true],
      [MINT_C, true],
    ]);
    // The feed names the watched token as a current one.
    await saveWhaleTrades(client, MINT_C, [trade(`${MINT_C}:1`, "buy", 20_000, NOW - MINUTE)], NOW);
    const feed = await readWhaleFeed(client, QUERY, NOW);
    expect(feed.tokens.map((token) => token.symbol)).toContain("CCC");

    // A watched token without trades survives the cleanup; once unwatched it goes.
    await client.execute({ sql: "DELETE FROM whale_trades", args: [] });
    await client.batch(staleWhaleCleanup(NOW, 100), "write");
    expect((await readWhaleWatch(client)).mintBySlug.has("ccc-coin")).toBe(true);
    await syncWhaleWatch(client, [], [], NOW);
    await client.batch(staleWhaleCleanup(NOW, 100), "write");
    expect((await readWhaleWatch(client)).mintBySlug.has("ccc-coin")).toBe(false);
    expect(await whaleSchedule(client, NOW)).toEqual([{ mint: MINT_A, checkedAt: null, trades24h: 0, watched: false }]);
  });

  it("runs once at a time across instances", async () => {
    expect(await acquireWhaleLease(client, NOW, 60_000)).toBe(true);
    expect(await acquireWhaleLease(client, NOW + 1_000, 60_000)).toBe(false);
    await releaseWhaleLease(client, NOW, 4.5 * MINUTE);
    expect(await acquireWhaleLease(client, NOW + 2 * MINUTE, 60_000)).toBe(false);
    expect(await acquireWhaleLease(client, NOW + 5 * MINUTE, 60_000)).toBe(true);
  });
});
