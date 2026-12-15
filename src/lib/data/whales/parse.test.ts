import { describe, expect, it } from "vitest";
import { tokenInfosFrom, topHoldersFrom, topPoolsFrom, topTradersFrom, walletAgeFrom, walletLookupFrom, whaleTradesFrom } from "@/lib/data/whales/parse";

/** Invented fixtures only; never a real API answer. */

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WSOL = "So11111111111111111111111111111111111111112";
const WALLET = "9".repeat(44);
const POOL = "8".repeat(44);
const sig = (letter: string) => letter.repeat(88);

function trade(id: string, attributes: Record<string, unknown>) {
  return {
    id,
    type: "trade",
    attributes: {
      tx_hash: sig("A"),
      tx_from_address: WALLET,
      block_timestamp: "2026-12-15T10:00:00Z",
      volume_in_usd: "25000.5",
      pool_address: POOL,
      pool_dex: "Raydium",
      is_anomalous: false,
      ...attributes,
    },
  };
}

const buy = (id: string, extra: Record<string, unknown> = {}) =>
  trade(id, { kind: "buy", from_token_address: WSOL, to_token_address: MINT, to_token_amount: "1000000", price_to_in_usd: "0.025", ...extra });
const sell = (id: string, extra: Record<string, unknown> = {}) =>
  trade(id, { kind: "sell", from_token_address: MINT, to_token_address: WSOL, from_token_amount: "2000000", price_from_in_usd: "0.024", ...extra });

describe("whaleTradesFrom", () => {
  it("reads buys and sells of the token, newest first", () => {
    const trades = whaleTradesFrom(
      { data: [buy("t1"), sell("t2", { tx_hash: sig("B"), block_timestamp: "2026-12-15T11:00:00Z" })] },
      MINT,
      10_000,
    );
    expect(trades).toEqual([
      {
        id: `${MINT}:t2`,
        txHash: sig("B"),
        wallet: WALLET,
        side: "sell",
        volumeUsd: 25_000.5,
        tokenAmount: 2_000_000,
        priceUsd: 0.024,
        poolAddress: POOL,
        dex: "raydium",
        at: Date.parse("2026-12-15T11:00:00Z"),
      },
      {
        id: `${MINT}:t1`,
        txHash: sig("A"),
        wallet: WALLET,
        side: "buy",
        volumeUsd: 25_000.5,
        tokenAmount: 1_000_000,
        priceUsd: 0.025,
        poolAddress: POOL,
        dex: "raydium",
        at: Date.parse("2026-12-15T10:00:00Z"),
      },
    ]);
  });

  it("takes the side from which way the token moved, not from `kind`", () => {
    const [only] = whaleTradesFrom({ data: [buy("t1", { kind: "sell" })] }, MINT, 10_000);
    expect(only.side).toBe("buy");
    // A trade that does not move this token is left out.
    expect(whaleTradesFrom({ data: [buy("t1", { to_token_address: WSOL })] }, MINT, 10_000)).toEqual([]);
  });

  it("leaves out anomalous, small and malformed trades", () => {
    const body = {
      data: [
        buy("anomalous", { is_anomalous: true }),
        buy("small", { volume_in_usd: "9999.99" }),
        buy("no-value", { volume_in_usd: null }),
        buy("bad-sig", { tx_hash: "not a signature" }),
        buy("short-sig", { tx_hash: sig("C").slice(0, 40) }),
        buy("no-time", { block_timestamp: "yesterday" }),
        null,
        { attributes: null },
      ],
    };
    expect(whaleTradesFrom(body, MINT, 10_000)).toEqual([]);
    expect(whaleTradesFrom({ data: "nope" }, MINT, 10_000)).toEqual([]);
    expect(whaleTradesFrom({ data: [buy("t1")] }, "not-a-mint", 10_000)).toEqual([]);
  });

  it("keeps a trade with an odd wallet, amount or exchange name, without them", () => {
    const [only] = whaleTradesFrom(
      { data: [buy("t1", { tx_from_address: "0xabc", to_token_amount: "-5", price_to_in_usd: "", pool_address: "x", pool_dex: "<b>dex</b>" })] },
      MINT,
      10_000,
    );
    expect(only).toMatchObject({ wallet: null, tokenAmount: null, priceUsd: null, poolAddress: null, dex: null });
  });

  it("builds an id when the source gives none, and drops repeats", () => {
    const noId = { ...buy("x"), id: undefined };
    const trades = whaleTradesFrom({ data: [noId, noId, buy("t1"), buy("t1")] }, MINT, 10_000);
    expect(trades.map((item) => item.id).sort()).toEqual([`${MINT}:${sig("A")}:buy:25000.5`, `${MINT}:t1`].sort());
  });
});

describe("tokenInfosFrom", () => {
  it("names tokens from the multi-token answer, once each, leaving out malformed entries", () => {
    const tokens = tokenInfosFrom({
      data: [
        { id: `solana_${MINT}`, type: "token", attributes: { address: MINT, symbol: " BONK ", name: "Bonk", image_url: "https://coin-images.coingecko.com/coins/images/1/small/b.png", coingecko_coin_id: "bonk", price_usd: "0.00002" } },
        { id: `solana_${MINT}`, type: "token", attributes: { address: MINT, symbol: "COPY" } },
        { id: `solana_${WALLET}`, type: "token", attributes: { symbol: null, image_url: "http://insecure.example/x.png", coingecko_coin_id: "Not An Id" } },
        { id: "solana_not-a-mint", type: "token", attributes: { symbol: "BAD" } },
        { type: "token" },
        null,
      ],
    });
    expect(tokens).toEqual([
      { mint: MINT, symbol: "BONK", name: "Bonk", image: "https://coin-images.coingecko.com/coins/images/1/small/b.png", priceUsd: 0.00002, coinId: "bonk" },
      { mint: WALLET, symbol: "9999", name: "9999", image: null, priceUsd: null, coinId: null },
    ]);
    expect(tokenInfosFrom(null)).toEqual([]);
    expect(tokenInfosFrom({ data: "nope" })).toEqual([]);
  });
});

describe("topPoolsFrom", () => {
  const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
  const poolOf = (base: string, quote: string, attributes: Record<string, unknown>) => ({
    id: `solana_${POOL}`,
    type: "pool",
    attributes: { base_token_price_usd: "0.5", quote_token_price_usd: "200.1", volume_usd: { h24: "1234.5" }, reserve_in_usd: "250000.5", ...attributes },
    relationships: { base_token: { data: { id: `solana_${base}`, type: "token" } }, quote_token: { data: { id: `solana_${quote}`, type: "token" } } },
  });

  it("reads each pool's 24h volume and both tokens, named from the included tokens", () => {
    const pools = topPoolsFrom({
      data: [
        poolOf(MINT, WSOL, {}),
        poolOf(JUP, WSOL, { volume_usd: { h24: null }, base_token_price_usd: "abc", reserve_in_usd: null }),
        poolOf("not-a-mint", WSOL, {}),
        null,
      ],
      included: [
        { id: `solana_${MINT}`, type: "token", attributes: { address: MINT, symbol: "  BONK ", name: "Bonk\n Inu", image_url: "https://assets.coingecko.com/b.png", coingecko_coin_id: "bonk" } },
        { id: `solana_${WSOL}`, type: "token", attributes: { address: WSOL, symbol: "SOL", name: "Wrapped SOL", image_url: "http://insecure.example/x.png", coingecko_coin_id: "Not An Id" } },
      ],
    });
    expect(pools).toEqual([
      {
        volume24h: 1234.5,
        liquidityUsd: 250000.5,
        base: { mint: MINT, symbol: "BONK", name: "Bonk Inu", image: "https://assets.coingecko.com/b.png", priceUsd: 0.5, coinId: "bonk" },
        quote: { mint: WSOL, symbol: "SOL", name: "Wrapped SOL", image: null, priceUsd: 200.1, coinId: null },
      },
      // A token missing from `included` is named by its mint; unknown numbers stay null.
      {
        volume24h: null,
        liquidityUsd: null,
        base: { mint: JUP, symbol: "JUPy", name: "JUPy", image: null, priceUsd: null, coinId: null },
        quote: { mint: WSOL, symbol: "SOL", name: "Wrapped SOL", image: null, priceUsd: 200.1, coinId: null },
      },
    ]);
    expect(topPoolsFrom(null)).toEqual([]);
    expect(topPoolsFrom({ data: "nope" })).toEqual([]);
  });
});

describe("topTradersFrom", () => {
  it("reads each wallet once, money as numbers, unknowns as null", () => {
    const body = {
      data: {
        attributes: {
          traders: [
            {
              address: WALLET,
              name: " Jump\n Trading ",
              label: "Market maker",
              type: "fund",
              realized_pnl_usd: "123456.78",
              unrealized_pnl_usd: "-500.5",
              token_balance: "10",
              total_buy_count: 12,
              total_sell_count: "3",
              total_buy_usd: "900000",
              total_sell_usd: "1023456.78",
            },
            { address: WALLET, realized_pnl_usd: "1" }, // listed twice: counts once
            { address: "0xnot-solana", realized_pnl_usd: "99999" },
            { address: POOL, name: null, label: null, type: null, realized_pnl_usd: null, total_buy_usd: "-5", total_buy_count: -1 },
            "not an object",
          ],
        },
      },
    };
    expect(topTradersFrom(body)).toEqual([
      {
        wallet: WALLET,
        realizedPnl: 123456.78,
        unrealizedPnl: -500.5,
        buyUsd: 900000,
        sellUsd: 1023456.78,
        buys: 12,
        sells: 3,
        name: "Jump Trading",
        label: "Market maker",
        type: "fund",
      },
      { wallet: POOL, realizedPnl: null, unrealizedPnl: null, buyUsd: null, sellUsd: null, buys: null, sells: null, name: null, label: null, type: null },
    ]);
    expect(topTradersFrom(null)).toEqual([]);
    expect(topTradersFrom({ data: { attributes: { traders: "nope" } } })).toEqual([]);
  });
});

describe("topHoldersFrom", () => {
  it("reads rank, share and value, dropping impossible shares", () => {
    const body = {
      data: {
        attributes: {
          last_updated_at: "2026-12-15T00:00:00Z",
          holders: [
            { rank: 1, address: WALLET, label: "Exchange hot wallet", amount: "1000", percentage: "12.3456", value: "4500000.5" },
            { rank: "2", address: POOL, label: null, percentage: "250", value: null },
            { rank: 3, address: "bad", percentage: "1" },
          ],
        },
      },
    };
    expect(topHoldersFrom(body)).toEqual([
      { wallet: WALLET, rank: 1, percentage: 12.3456, valueUsd: 4500000.5, label: "Exchange hot wallet" },
      { wallet: POOL, rank: 2, percentage: null, valueUsd: null, label: null },
    ]);
  });
});

describe("walletAgeFrom", () => {
  const signatures = (times: Array<number | null>) => times.map((time) => ({ signature: sig("S"), blockTime: time }));

  it("knows the first transaction when the page is not full", () => {
    expect(walletAgeFrom(signatures([1_800_000_300, 1_800_000_200, null, 1_800_000_100]), 1000)).toEqual({
      firstTxAt: 1_800_000_100_000,
      oldestSeenAt: 1_800_000_100_000,
    });
  });

  it("only knows the oldest seen when the page is full, and nothing without times", () => {
    expect(walletAgeFrom(signatures([1_800_000_300, 1_800_000_200]), 2)).toEqual({ firstTxAt: null, oldestSeenAt: 1_800_000_200_000 });
    expect(walletAgeFrom(signatures([null]), 1000)).toEqual({ firstTxAt: null, oldestSeenAt: null });
    expect(walletAgeFrom([], 1000)).toEqual({ firstTxAt: null, oldestSeenAt: null });
    expect(walletAgeFrom({ error: "x" }, 1000)).toEqual({ firstTxAt: null, oldestSeenAt: null });
  });
});

describe("walletLookupFrom", () => {
  it("reads PnL, holdings and trades, Solana only, newest trades first", () => {
    const pnl = {
      data: {
        attributes: {
          wallet_address: WALLET,
          total_realized_pnl_usd: "25000.5",
          total_unrealized_pnl_usd: "-120",
          total_tokens: 7,
          token_stats: [
            { network: "solana", address: MINT, name: "Bonk", symbol: "BONK", realized_pnl_usd: "20000", unrealized_pnl_usd: null, total_buy_usd: "50000", total_sell_usd: "70000" },
            { network: "eth", address: MINT, symbol: "X" },
            { network: "solana", address: "bad", symbol: "Y" },
          ],
        },
      },
    };
    const balances = {
      data: {
        attributes: {
          total_value_usd: "88000",
          balances: [
            { network: "solana", address: null, token_type: "native", name: "Solana", symbol: "SOL", balance: "100.5", price_usd: "200", value_usd: "20100" },
            { network: "solana", address: MINT, token_type: "spl", name: null, symbol: "BONK", balance: "1000000", price_usd: "0.00002", value_usd: "20" },
          ],
        },
      },
    };
    const trades = {
      data: [
        { attributes: { tx_hash: sig("A"), block_timestamp: "2026-12-14T10:00:00Z", from_token_address: WSOL, to_token_address: MINT, from_token_amount: "10", to_token_amount: "1000", volume_in_usd: "2000", pool_dex: "raydium" } },
        { attributes: { tx_hash: sig("B"), block_timestamp: "2026-12-15T10:00:00Z", from_token_address: MINT, to_token_address: WSOL, volume_in_usd: "3000", pool_dex: "Evil<script>" } },
        { attributes: { tx_hash: sig("C"), block_timestamp: "2026-12-15T11:00:00Z", from_token_address: MINT, to_token_address: WSOL, is_anomalous: true } },
        { attributes: { tx_hash: "short", block_timestamp: "2026-12-15T11:00:00Z", from_token_address: MINT, to_token_address: WSOL } },
      ],
    };
    const lookup = walletLookupFrom(pnl, balances, trades, 1_797_000_000_000);
    expect(lookup).toMatchObject({ realizedPnl: 25000.5, unrealizedPnl: -120, tokenCount: 7, totalValueUsd: 88000, fetchedAt: 1_797_000_000_000 });
    expect(lookup.pnlTokens).toEqual([{ mint: MINT, symbol: "BONK", name: "Bonk", realizedPnl: 20000, unrealizedPnl: null, buyUsd: 50000, sellUsd: 70000 }]);
    expect(lookup.holdings).toEqual([
      { mint: WSOL, symbol: "SOL", name: "Solana", valueUsd: 20100, balance: 100.5, priceUsd: 200 },
      { mint: MINT, symbol: "BONK", name: "BONK", valueUsd: 20, balance: 1000000, priceUsd: 0.00002 },
    ]);
    expect(lookup.trades.map((trade) => [trade.txHash[0], trade.dex])).toEqual([
      ["B", null],
      ["A", "raydium"],
    ]);
    expect(lookup.trades[1]).toMatchObject({ fromMint: WSOL, toMint: MINT, fromAmount: 10, toAmount: 1000, volumeUsd: 2000, at: Date.parse("2026-12-14T10:00:00Z") });
  });

  it("gives empty parts for answers that did not load", () => {
    expect(walletLookupFrom(null, null, null, 5)).toEqual({
      realizedPnl: null,
      unrealizedPnl: null,
      tokenCount: null,
      pnlTokens: [],
      totalValueUsd: null,
      holdings: [],
      trades: [],
      fetchedAt: 5,
    });
  });
});
