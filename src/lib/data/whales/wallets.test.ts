import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveWhaleTrades, syncWhaleTokens } from "@/lib/data/whales/store";
import {
  dueListMints,
  LOOKUP_REUSE_MS,
  markListChecked,
  readTokenLists,
  readWalletBoard,
  readWalletProfile,
  saveTopHolders,
  saveTopTraders,
  saveWalletAges,
  saveWalletLookup,
  staleWalletCleanup,
  storedWalletLookup,
  walletLabelsFor,
  walletsWithoutAge,
} from "@/lib/data/whales/wallets";
import { migrate } from "@/lib/db/schema";
import type { TopTrader, WalletLookup, WhaleSide, WhaleTrade } from "@/lib/whales";

/** In-memory database and invented rows only. */

const NOW = Date.UTC(2026, 11, 15, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MINT_A = "A".repeat(44);
const MINT_B = "B".repeat(44);
const W1 = "1".repeat(44);
const W2 = "2".repeat(44);
const W3 = "3".repeat(44);

let db: Client;

beforeEach(async () => {
  db = createClient({ url: ":memory:" });
  await migrate(db);
  await syncWhaleTokens(
    db,
    [
      { mint: MINT_A, slug: "alpha", symbol: "ALPHA", name: "Alpha", image: null, volume24h: 2 },
      { mint: MINT_B, slug: "beta", symbol: "BETA", name: "Beta", image: null, volume24h: 1 },
    ],
    NOW - HOUR,
  );
});

afterEach(() => db.close());

let tradeCount = 0;
function trade(wallet: string, side: WhaleSide, volumeUsd: number, at: number): WhaleTrade {
  tradeCount += 1;
  return {
    id: `t${tradeCount}`,
    txHash: String(tradeCount).padStart(2, "x").repeat(44).slice(0, 88),
    wallet,
    side,
    volumeUsd,
    tokenAmount: null,
    priceUsd: null,
    poolAddress: null,
    dex: "raydium",
    at,
  };
}

function trader(wallet: string, realizedPnl: number | null, extra: Partial<TopTrader> = {}): TopTrader {
  return { wallet, realizedPnl, unrealizedPnl: null, buyUsd: 1_000, sellUsd: 2_000, buys: 1, sells: 1, name: null, label: null, type: null, ...extra };
}

describe("top-trader and top-holder lists", () => {
  it("replaces a token's list on every read", async () => {
    await saveTopTraders(db, MINT_A, [trader(W1, 50_000), trader(W2, -1_000)], NOW - HOUR);
    await saveTopTraders(db, MINT_A, [trader(W3, 20_000)], NOW);
    expect((await readTokenLists(db, MINT_A, 50)).traders.map((row) => [row.wallet, row.realizedPnl, row.checkedAt])).toEqual([[W3, 20_000, NOW]]);
    await saveTopHolders(db, MINT_A, [{ wallet: W1, rank: 2, percentage: 1.5, valueUsd: 10, label: null }, { wallet: W2, rank: 1, percentage: 9, valueUsd: 50, label: "Pool" }], NOW);
    const lists = await readTokenLists(db, MINT_A, 50);
    expect(lists.followed).toBe(true);
    expect(lists.holders.map((row) => row.wallet)).toEqual([W2, W1]);
    expect((await readTokenLists(db, "C".repeat(44), 50)).followed).toBe(false);
  });

  it("orders due lists: never read first, then the longest ago", async () => {
    const followed = [MINT_A, MINT_B, "C".repeat(44)];
    await saveTopTraders(db, MINT_A, [], NOW - 7 * HOUR);
    await markListChecked(db, MINT_B, "traders", NOW - 8 * HOUR);
    await markListChecked(db, "C".repeat(44), "traders", NOW - HOUR);
    expect(await dueListMints(db, followed, "traders", 6 * HOUR, NOW, 5)).toEqual([MINT_B, MINT_A]);
    expect(await dueListMints(db, followed, "holders", 6 * HOUR, NOW, 2)).toEqual([MINT_A, MINT_B]);
    expect(await dueListMints(db, [], "holders", 6 * HOUR, NOW, 2)).toEqual([]);
  });
});

describe("wallet ages", () => {
  it("names wallets behind recent large trades whose age was never read, largest first", async () => {
    await saveWhaleTrades(db, MINT_A, [trade(W1, "buy", 60_000, NOW - HOUR), trade(W2, "buy", 90_000, NOW - HOUR), trade(W3, "sell", 20_000, NOW - HOUR)], NOW);
    await saveWhaleTrades(db, MINT_B, [trade(W3, "buy", 70_000, NOW - 2 * DAY)], NOW);
    expect(await walletsWithoutAge(db, NOW, 50_000, 10)).toEqual([W2, W1]);
    await saveWalletAges(db, [{ wallet: W2, firstTxAt: NOW - DAY, oldestSeenAt: NOW - DAY }], NOW);
    expect(await walletsWithoutAge(db, NOW, 50_000, 10)).toEqual([W1]);
  });
});

describe("wallet labels, board and profile", () => {
  beforeEach(async () => {
    await saveWhaleTrades(db, MINT_A, [trade(W1, "buy", 150_000, NOW - HOUR), trade(W1, "sell", 40_000, NOW - 2 * DAY), trade(W2, "buy", 20_000, NOW - 2 * HOUR)], NOW);
    await saveWhaleTrades(db, MINT_B, [trade(W1, "buy", 30_000, NOW - 3 * HOUR)], NOW);
    await saveTopTraders(db, MINT_A, [trader(W1, 40_000), trader(W3, 250_000, { label: "Market maker" })], NOW);
    await saveTopTraders(db, MINT_B, [trader(W1, 15_000)], NOW);
    await saveTopHolders(db, MINT_B, [{ wallet: W2, rank: 1, percentage: 6.25, valueUsd: 1_000_000, label: null }], NOW);
    await saveWalletAges(db, [{ wallet: W2, firstTxAt: NOW - 2 * DAY, oldestSeenAt: NOW - 2 * DAY }], NOW);
  });

  it("labels wallets from stored trades, lists and ages", async () => {
    const labels = await walletLabelsFor(db, [W1, W2, W3, "4".repeat(44)], NOW);
    expect(Object.keys(labels).sort()).toEqual([W1, W2, W3]);
    expect(labels[W1].map((label) => label.kind)).toEqual(["smart", "whale", "repeat"]);
    expect(labels[W1][0].reason).toBe("Realized profit of at least $10K in 2 followed tokens (ALPHA, BETA), $55K in all.");
    expect(labels[W2].map((label) => label.kind)).toEqual(["new", "holder"]);
    expect(labels[W2][1].reason).toContain("6.25% of BETA's supply");
    expect(labels[W3].map((label) => label.text)).toEqual(["Market maker", "Smart money"]);
  });

  it("ranks wallets by whale volume and by realized profit", async () => {
    const board = await readWalletBoard(db, NOW, 10);
    expect(board.active.map((row) => row.wallet)).toEqual([W1, W2]);
    expect(board.active[0]).toMatchObject({ volumeUsd: 220_000, buyUsd: 180_000, sellUsd: 40_000, trades: 3, topMints: [MINT_A, MINT_B], lastAt: NOW - HOUR, realizedPnl: 55_000, profitableTokens: 2, profitMints: [MINT_A, MINT_B] });
    expect(board.active[1]).toMatchObject({ volumeUsd: 20_000, realizedPnl: null, profitableTokens: 0 });
    // W3 traded no whale-size trade here but is first by profit.
    expect(board.smart.map((row) => [row.wallet, row.realizedPnl])).toEqual([
      [W3, 250_000],
      [W1, 55_000],
    ]);
    expect(board.tokens.map((token) => token.symbol).sort()).toEqual(["ALPHA", "BETA"]);
    expect(Object.keys(board.labels).sort()).toEqual([W1, W2, W3]);
  });

  it("builds one wallet's profile", async () => {
    const profile = await readWalletProfile(db, W1, NOW);
    expect(profile.trades.map((row) => [row.mint, row.side, row.volumeUsd])).toEqual([
      [MINT_A, "buy", 150_000],
      [MINT_B, "buy", 30_000],
      [MINT_A, "sell", 40_000],
    ]);
    expect(profile.traders.map((row) => [row.mint, row.realizedPnl])).toEqual([
      [MINT_A, 40_000],
      [MINT_B, 15_000],
    ]);
    expect(profile).toMatchObject({ profitable: true, firstTxAt: null, ageCheckedAt: null });
    expect(profile.tokens.map((token) => token.slug).sort()).toEqual(["alpha", "beta"]);
    expect(profile.labels.map((label) => label.kind)).toEqual(["smart", "whale", "repeat"]);

    const unknown = await readWalletProfile(db, "5".repeat(44), NOW);
    expect(unknown).toMatchObject({ labels: [], trades: [], traders: [], holders: [], profitable: false });
  });
});

describe("wallet lookups", () => {
  const lookup: WalletLookup = { realizedPnl: 1, unrealizedPnl: 2, tokenCount: 3, pnlTokens: [], totalValueUsd: 4, holdings: [], trades: [], fetchedAt: NOW };

  it("reuses a lookup for 30 minutes", async () => {
    await saveWalletLookup(db, W1, lookup);
    expect(await storedWalletLookup(db, W1, NOW + LOOKUP_REUSE_MS)).toEqual(lookup);
    expect(await storedWalletLookup(db, W1, NOW + LOOKUP_REUSE_MS + 1)).toBeNull();
    expect(await storedWalletLookup(db, W2, NOW)).toBeNull();
    await db.execute({ sql: "UPDATE whale_wallet_lookups SET json = ? WHERE wallet = ?", args: ["{broken", W1] });
    expect(await storedWalletLookup(db, W1, NOW)).toBeNull();
  });
});

describe("staleWalletCleanup", () => {
  it("deletes old lists, checks, ages and lookups", async () => {
    await saveTopTraders(db, MINT_A, [trader(W1, 1)], NOW - 8 * DAY);
    await saveTopTraders(db, MINT_B, [trader(W1, 1)], NOW - DAY);
    await saveTopHolders(db, MINT_A, [{ wallet: W1, rank: 1, percentage: 1, valueUsd: 1, label: null }], NOW - 8 * DAY);
    await saveWalletAges(db, [{ wallet: W1, firstTxAt: 1, oldestSeenAt: 1 }], NOW - 31 * DAY);
    await saveWalletAges(db, [{ wallet: W2, firstTxAt: 1, oldestSeenAt: 1 }], NOW - DAY);
    await saveWalletLookup(db, W1, { ...{ realizedPnl: null, unrealizedPnl: null, tokenCount: null, pnlTokens: [], totalValueUsd: null, holdings: [], trades: [] }, fetchedAt: NOW - 2 * DAY });
    const results = await db.batch(staleWalletCleanup(NOW, 100), "write");
    expect(results.map((result) => result.rowsAffected)).toEqual([1, 1, 2, 1, 1]);
    expect((await readTokenLists(db, MINT_B, 50)).traders).toHaveLength(1);
  });
});
