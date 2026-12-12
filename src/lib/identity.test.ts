import { describe, expect, it } from "vitest";
import { copyTarget, symbolCounts, symbolKey, tokenizedAsset, tokenMarketCapNote, WRAPPED_SOL_MINT } from "@/lib/identity";

describe("tokenizedAsset", () => {
  it("reads the issuer from a parenthesised suffix", () => {
    expect(tokenizedAsset("Micron Technology (Backpack Securities)")).toEqual({ underlying: "Micron Technology", issuer: "Backpack", kind: "stock" });
    expect(tokenizedAsset("Alphabet Class A (Ondo Tokenized Stock)")).toEqual({ underlying: "Alphabet Class A", issuer: "Ondo", kind: "stock" });
    expect(tokenizedAsset("iShares China Large-Cap ETF (Ondo Tokenized)")).toMatchObject({ issuer: "Ondo", kind: "etf" });
    expect(tokenizedAsset("Invesco QQQ (Ondo Tokenized ETF)")).toMatchObject({ issuer: "Ondo", kind: "etf" });
    expect(tokenizedAsset("SpaceX (Tessera Pre-IPO)")).toEqual({ underlying: "SpaceX", issuer: "Tessera", kind: "pre-ipo" });
    expect(tokenizedAsset("Micron Technology (bStocks Tokenized Stock)")).toMatchObject({ issuer: "bStocks", kind: "stock" });
  });

  it("reads xStocks-style and PreStocks names", () => {
    expect(tokenizedAsset("NVIDIA xStock")).toEqual({ underlying: "NVIDIA", issuer: "xStocks", kind: "stock" });
    expect(tokenizedAsset("iShares Silver Trust xStock")).toMatchObject({ issuer: "xStocks", kind: "etf" });
    expect(tokenizedAsset("SP500 xStock")).toMatchObject({ kind: "etf" });
    expect(tokenizedAsset("Micron Technology rStock")).toMatchObject({ issuer: "rStocks" });
    expect(tokenizedAsset("OpenAI PreStocks")).toEqual({ underlying: "OpenAI", issuer: "PreStocks", kind: "pre-ipo" });
  });

  it("leaves ordinary tokens alone, including other parenthesised names", () => {
    for (const name of ["Bonk", "Wrapped Solana (Universal)", "Catcoin (ETH)", "パンチ (Punch)", "AVA (Travala)", "Ondo AI Leaders Portfolio", "Stock Market Coin"]) {
      expect(tokenizedAsset(name)).toBeNull();
    }
  });

  it("explains what the market cap measures", () => {
    const asset = tokenizedAsset("Micron Technology (Backpack Securities)")!;
    expect(tokenMarketCapNote(asset)).toContain("tokens Backpack has issued, not Micron Technology's own market value");
  });
});

describe("shared symbols", () => {
  it("counts symbols case-insensitively, ignoring a leading $", () => {
    const counts = symbolCounts([{ symbol: "PUNCH" }, { symbol: "punch" }, { symbol: "$WIF" }, { symbol: "wif " }, { symbol: "BONK" }]);
    expect(counts.get(symbolKey("Punch"))).toBe(2);
    expect(counts.get("WIF")).toBe(2);
    expect(counts.get("BONK")).toBe(1);
  });
});

describe("copyTarget", () => {
  const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

  it("copies the mint with no warning on live data", () => {
    expect(copyTarget({ mint: MINT, coingeckoId: "bonk", source: "coingecko" })).toEqual({ value: MINT, what: "mint", warning: null });
  });

  it("warns that a simulated mint is made up, and still copies it", () => {
    expect(copyTarget({ mint: MINT, source: "mock" })).toMatchObject({ value: MINT, what: "mint", warning: expect.stringContaining("made up") });
  });

  it("gives every token without a Solana mint something to copy, with a warning", () => {
    expect(copyTarget({ mint: "", coingeckoId: "solana" })).toMatchObject({ value: WRAPPED_SOL_MINT, what: "wrapped SOL mint" });
    expect(copyTarget({ mint: "", coingeckoId: "catcoin-eth", otherContract: { chain: "Ethereum", address: "0xabc123" } })).toEqual({
      value: "0xabc123",
      what: "contract",
      warning: "No Solana mint on record; this copies its contract on Ethereum",
    });
    expect(copyTarget({ mint: "", coingeckoId: "million" })).toMatchObject({ value: "million", what: "CoinGecko id", warning: expect.stringContaining("No Solana mint") });
    expect(copyTarget({ mint: "" })).toBeNull();
  });
});
