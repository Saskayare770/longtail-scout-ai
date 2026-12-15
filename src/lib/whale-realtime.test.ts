import { describe, expect, it } from "vitest";
import {
  addressKey,
  mintsToPrice,
  REALTIME_MAX_TXS,
  realtimeTradesFrom,
  realtimeTxFrom,
  realtimeTxsFrom,
  realtimeWallets,
  walletLegs,
  walletsIn,
} from "@/lib/whale-realtime";
import { WHALE_MIN_USD } from "@/lib/whales";

/** Invented transactions in Helius's enhanced shape; never a real API call. */

const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const JITOSOL = "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const WALLET = "9PCDsj7fVSF2Q8GEuDzfEqGRCUZqB5DpbDQ2VS9XnyG4";
const OTHER = "HKkLx3p4w4i6hTcF1W6v8nWmZo8r4eW2u4PqJ1yybR6R";
const TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const TOKEN_B = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const AT = 1_797_400_000;

function signature(index: number): string {
  return `${BASE58[index % BASE58.length]}${"5".repeat(87)}`;
}

function change(owner: string, mint: string, raw: string, decimals: number) {
  return { userAccount: owner, tokenAccount: OTHER, mint, rawTokenAmount: { tokenAmount: raw, decimals } };
}

/** An enhanced transaction: per-account SOL changes (lamports) and token changes. */
function tx(
  index: number,
  accounts: Array<{ account: string; nativeBalanceChange: number; tokenBalanceChanges?: unknown[] }>,
  extra: Record<string, unknown> = {},
) {
  return { signature: signature(index), timestamp: AT, fee: 5_000, feePayer: WALLET, source: "JUPITER", type: "SWAP", accountData: accounts, ...extra };
}

/** WALLET pays 100 SOL (plus the fee) for 1,000,000 TOKEN (6 decimals). */
const BUY_WITH_SOL = tx(1, [
  { account: WALLET, nativeBalanceChange: -100_000_005_000, tokenBalanceChanges: [change(WALLET, TOKEN, "1000000000000", 6)] },
  { account: OTHER, nativeBalanceChange: 100_000_000_000, tokenBalanceChanges: [change(OTHER, TOKEN, "-1000000000000", 6)] },
]);

describe("realtimeTxFrom", () => {
  it("reads signature, time in milliseconds, fee payer, source and balance changes", () => {
    const parsed = realtimeTxFrom(BUY_WITH_SOL);
    expect(parsed).not.toBeNull();
    expect(parsed?.signature).toBe(signature(1));
    expect(parsed?.at).toBe(AT * 1_000);
    expect(parsed?.feePayer).toBe(WALLET);
    expect(parsed?.fee).toBe(5_000);
    expect(parsed?.source).toBe("jupiter");
    expect(parsed?.native.get(WALLET)).toBe(-100_000_005_000);
    expect(parsed?.tokens).toEqual([
      { owner: WALLET, mint: TOKEN, amount: 1_000_000 },
      { owner: OTHER, mint: TOKEN, amount: -1_000_000 },
    ]);
  });

  it("drops failed and malformed transactions and malformed balance changes", () => {
    expect(realtimeTxFrom({ ...BUY_WITH_SOL, transactionError: { InstructionError: [0, "Custom"] } })).toBeNull();
    expect(realtimeTxFrom({ ...BUY_WITH_SOL, signature: "not a signature" })).toBeNull();
    expect(realtimeTxFrom({ ...BUY_WITH_SOL, timestamp: "soon" })).toBeNull();
    expect(realtimeTxFrom(null)).toBeNull();
    const odd = realtimeTxFrom(
      tx(2, [
        {
          account: WALLET,
          nativeBalanceChange: 0,
          tokenBalanceChanges: [change(WALLET, TOKEN, "12.5", 6), change(WALLET, "nope", "1", 0), change(WALLET, TOKEN, "1", 40), change(WALLET, USDC, "-2000000", 6)],
        },
      ]),
    );
    expect(odd?.tokens).toEqual([{ owner: WALLET, mint: USDC, amount: -2 }]);
    expect(odd?.native.size).toBe(0);
    expect(realtimeTxFrom({ ...BUY_WITH_SOL, source: "<script>" })?.source).toBeNull();
  });
});

describe("realtimeTxsFrom", () => {
  it("takes a list or a single transaction, once per signature, at most the cap", () => {
    expect(realtimeTxsFrom([BUY_WITH_SOL, BUY_WITH_SOL, { junk: true }])).toHaveLength(1);
    expect(realtimeTxsFrom(BUY_WITH_SOL)).toHaveLength(1);
    expect(realtimeTxsFrom(null)).toEqual([]);
    const many = Array.from({ length: REALTIME_MAX_TXS + 20 }, (_, index) => ({ ...BUY_WITH_SOL, signature: `${BASE58[index % 58]}${BASE58[Math.floor(index / 58)]}${"7".repeat(86)}` }));
    expect(realtimeTxsFrom(many)).toHaveLength(REALTIME_MAX_TXS);
  });
});

describe("walletsIn and walletLegs", () => {
  it("finds followed wallets as fee payer, SOL change or token owner", () => {
    const parsed = realtimeTxFrom(BUY_WITH_SOL)!;
    expect(walletsIn(parsed, new Set([WALLET, OTHER, TOKEN_B]))).toEqual([OTHER, WALLET].sort());
    expect(walletsIn(parsed, new Set([TOKEN_B]))).toEqual([]);
  });

  it("adds the fee back, merges SOL and wrapped SOL and drops dust", () => {
    const parsed = realtimeTxFrom(
      tx(3, [
        { account: WALLET, nativeBalanceChange: -50_000_005_000, tokenBalanceChanges: [change(WALLET, WSOL, "-25000000000", 9), change(WALLET, TOKEN, "1", 18)] },
      ]),
    )!;
    const legs = walletLegs(parsed, WALLET);
    expect(legs.get(WSOL)).toBeCloseTo(-75, 9);
    expect(legs.has(TOKEN)).toBe(false);
    // Not the fee payer: nothing added back.
    expect(walletLegs({ ...parsed, feePayer: OTHER }, WALLET).get(WSOL)).toBeCloseTo(-75.000005, 9);
  });

  it("asks prices for everything but the dollar stablecoins", () => {
    expect(mintsToPrice([new Map([[TOKEN, 1], [USDC, -1], [WSOL, -1]])])).toEqual([TOKEN, WSOL].sort());
  });
});

describe("realtimeTradesFrom", () => {
  const prices = new Map([[WSOL, 150]]);

  it("values a buy with SOL by the SOL paid", () => {
    const trades = realtimeTradesFrom(realtimeTxFrom(BUY_WITH_SOL)!, WALLET, prices, WHALE_MIN_USD);
    expect(trades).toEqual([
      {
        id: `${TOKEN}:rt:${signature(1)}`,
        txHash: signature(1),
        wallet: WALLET,
        side: "buy",
        volumeUsd: 15_000,
        tokenAmount: 1_000_000,
        priceUsd: 0.015,
        poolAddress: null,
        dex: "jupiter",
        at: AT * 1_000,
      },
    ]);
    // The other side of the same swap sold.
    expect(realtimeTradesFrom(realtimeTxFrom(BUY_WITH_SOL)!, OTHER, prices, WHALE_MIN_USD)[0]).toMatchObject({ side: "sell", volumeUsd: 15_000 });
  });

  it("values a sale for USDC at $1 per USDC, ignoring the rent of a token account", () => {
    const sale = realtimeTxFrom(
      tx(4, [{ account: WALLET, nativeBalanceChange: -2_044_280, tokenBalanceChanges: [change(WALLET, TOKEN, "-500000000", 6), change(WALLET, USDC, "12000000000", 6)] }]),
    )!;
    const [trade] = realtimeTradesFrom(sale, WALLET, prices, WHALE_MIN_USD);
    expect(trade.side).toBe("sell");
    expect(trade.volumeUsd).toBe(12_000);
    expect(trade.tokenAmount).toBe(500);
  });

  it("leaves out small trades, airdrops, unpriced trades and staked SOL", () => {
    const small = realtimeTxFrom(tx(5, [{ account: WALLET, nativeBalanceChange: -10_000_005_000, tokenBalanceChanges: [change(WALLET, TOKEN, "5", 0)] }]))!;
    expect(realtimeTradesFrom(small, WALLET, prices, WHALE_MIN_USD)).toEqual([]);
    const airdrop = realtimeTxFrom(tx(6, [{ account: WALLET, nativeBalanceChange: -5_000, tokenBalanceChanges: [change(WALLET, TOKEN, "999999999", 0)] }]))!;
    expect(realtimeTradesFrom(airdrop, WALLET, new Map([[TOKEN, 1]]), WHALE_MIN_USD)).toEqual([]);
    expect(realtimeTradesFrom(realtimeTxFrom(BUY_WITH_SOL)!, WALLET, new Map(), WHALE_MIN_USD)).toEqual([]);
    const stake = realtimeTxFrom(tx(7, [{ account: WALLET, nativeBalanceChange: -100_000_005_000, tokenBalanceChanges: [change(WALLET, JITOSOL, "85000000000", 9)] }]))!;
    expect(realtimeTradesFrom(stake, WALLET, prices, WHALE_MIN_USD)).toEqual([]);
  });

  it("reads a token-for-token swap as a sale of one and a purchase of the other at their prices", () => {
    const swap = realtimeTxFrom(
      tx(8, [{ account: WALLET, nativeBalanceChange: -5_000, tokenBalanceChanges: [change(WALLET, TOKEN, "-10000", 0), change(WALLET, TOKEN_B, "30000", 0)] }]),
    )!;
    const trades = realtimeTradesFrom(swap, WALLET, new Map([[TOKEN, 2], [TOKEN_B, 1]]), WHALE_MIN_USD);
    expect(trades.map((trade) => [trade.id.split(":")[0], trade.side, trade.volumeUsd])).toEqual([
      [TOKEN, "sell", 20_000],
      [TOKEN_B, "buy", 30_000],
    ]);
  });
});

describe("realtimeWallets", () => {
  it("counts each account once, drops invalid and muted wallets, most followed first, at most max", () => {
    const rows = realtimeWallets(
      [
        [WALLET, WALLET, OTHER],
        [OTHER, "not-an-address"],
        new Set([OTHER, TOKEN]),
      ],
      new Set([TOKEN]),
    );
    expect(rows).toEqual([
      { wallet: OTHER, users: 3 },
      { wallet: WALLET, users: 1 },
    ]);
    expect(realtimeWallets([[WALLET], [OTHER]], new Set(), 1)).toEqual([{ wallet: OTHER < WALLET ? OTHER : WALLET, users: 1 }]);
  });

  it("keys an address list regardless of order", () => {
    expect(addressKey([WALLET, OTHER, WALLET])).toBe(addressKey([OTHER, WALLET]));
    expect(addressKey([])).toBe("");
  });
});
