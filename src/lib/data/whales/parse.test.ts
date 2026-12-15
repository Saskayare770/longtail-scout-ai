import { describe, expect, it } from "vitest";
import { topPoolsFrom, whaleTradesFrom } from "@/lib/data/whales/parse";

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
