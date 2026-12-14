import { describe, expect, it } from "vitest";
import {
  coinChartWindows,
  coinDetailFrom,
  isCoinId,
  pickTopCoins,
  plainText,
  TOP_COIN_MIN_VOLUME,
  roundSignificant,
  safeImageUrl,
  sectorMembership,
  solanaMintMap,
  tokenFromMarketCoin,
} from "@/lib/data/coingecko/coins";
import { hashString, seededRandom } from "@/lib/utils";

const MINT = "AAAAaaaa1111111111111111111111111111111111";
const FETCHED = "2026-12-07T12:00:00.000Z";

/** Shaped like a /coins/markets row (values invented). */
function marketRow(patch: Record<string, unknown> = {}) {
  return {
    id: "alpha-coin",
    symbol: "alpha",
    name: "Alpha Coin",
    image: "https://coin-images.coingecko.com/coins/images/1/large/alpha.png?1700000000",
    current_price: 0.5,
    market_cap: 25_000_000,
    market_cap_rank: 412,
    fully_diluted_valuation: 40_000_000,
    total_volume: 3_000_000,
    price_change_percentage_1h_in_currency: 0.8,
    price_change_percentage_24h_in_currency: -2.5,
    price_change_percentage_7d_in_currency: 12,
    last_updated: "2026-12-07T11:58:00.000Z",
    sparkline_in_7d: { price: Array.from({ length: 168 }, (_, i) => 0.4 + i / 1000) },
    ...patch,
  };
}

describe("isCoinId", () => {
  it("accepts CoinGecko ids and rejects mints and anything path-like", () => {
    expect(isCoinId("bonk")).toBe(true);
    expect(isCoinId("jupiter-exchange-solana")).toBe(true);
    expect(isCoinId(MINT)).toBe(false);
    expect(isCoinId("Bonk")).toBe(false);
    expect(isCoinId("../key")).toBe(false);
    expect(isCoinId("bonk/market_chart")).toBe(false);
    expect(isCoinId("")).toBe(false);
  });
});

describe("safeImageUrl", () => {
  it("allows only https CoinGecko image hosts and prefers the small variant", () => {
    expect(safeImageUrl("https://coin-images.coingecko.com/coins/images/1/large/a.png?1")).toBe(
      "https://coin-images.coingecko.com/coins/images/1/small/a.png?1",
    );
    expect(safeImageUrl("https://assets.geckoterminal.com/x.png")).toBe("https://assets.geckoterminal.com/x.png");
    expect(safeImageUrl("http://coin-images.coingecko.com/a.png")).toBeNull();
    expect(safeImageUrl("https://evil.example/a.png")).toBeNull();
    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    expect(safeImageUrl("missing.png")).toBeNull();
    expect(safeImageUrl(null)).toBeNull();
  });
});

describe("solanaMintMap", () => {
  it("keeps only coins with a valid Solana mint", () => {
    const map = solanaMintMap([
      { id: "alpha-coin", platforms: { solana: MINT } },
      { id: "eth-only", platforms: { ethereum: "0xabc" } },
      { id: "bad-mint", platforms: { solana: "not-a-mint" } },
      { id: "Bad Id", platforms: { solana: MINT } },
      null,
    ]);
    expect(map).toEqual({ "alpha-coin": MINT });
    expect(solanaMintMap({})).toEqual({});
  });
});

describe("sectorMembership", () => {
  it("tags each coin with the first matching sector", () => {
    const map = sectorMembership([
      { sector: "Meme", body: [{ id: "alpha-coin" }] },
      { sector: "AI", body: [{ id: "alpha-coin" }, { id: "beta" }] },
      { sector: "DeFi", body: "not a list" },
    ]);
    expect(map).toEqual({ "alpha-coin": "Meme", beta: "AI" });
  });
});

describe("tokenFromMarketCoin", () => {
  it("builds a coin-index token with logo, sparkline and provenance", () => {
    const token = tokenFromMarketCoin(marketRow(), { fetchedAt: FETCHED, mint: MINT, sector: "Meme", liquidity: 900_000 });
    expect(token).toMatchObject({
      id: "alpha-coin",
      slug: "alpha-coin",
      symbol: "ALPHA",
      name: "Alpha Coin",
      sector: "Meme",
      coingeckoId: "alpha-coin",
      marketCapRank: 412,
      mint: MINT,
      source: "coingecko",
      dataAsOf: "2026-12-07T11:58:00.000Z",
      verified: true,
      listedAt: "",
    });
    expect(token?.image).toContain("/small/");
    expect(token?.sparkline).toHaveLength(28);
    expect(token?.metrics).toMatchObject({ price: 0.5, marketCap: 25_000_000, fdv: 40_000_000, volume24h: 3_000_000, liquidity: 900_000, change7d: 12 });
    expect(token?.metrics.turnover).toBeCloseTo(0.12, 10);
    expect(token?.score.scoredAt).toBe(FETCHED);
    expect(token?.score.status).toBe("complete");
  });

  it("keeps missing data missing and never calls unchecked security safe", () => {
    const token = tokenFromMarketCoin(
      marketRow({ market_cap: 0, total_volume: null, image: "https://evil.example/x.png", sparkline_in_7d: null }),
      { fetchedAt: FETCHED, mint: null, sector: null, liquidity: null },
    );
    expect(token?.metrics.marketCap).toBeNull();
    expect(token?.metrics.volume24h).toBeNull();
    expect(token?.metrics.liquidity).toBeNull();
    expect(token?.metrics.holders).toBeNull();
    expect(token?.metrics.turnover).toBeNull();
    expect(token?.image).toBeNull();
    expect(token?.sparkline).toBeNull();
    expect(token?.sector).toBe("Other");
    expect(token?.mint).toBe("");
    expect(token?.risk).toBe("medium");
    expect(token?.riskUnknown).toBe(4);
    expect(token?.score.status).not.toBe("complete");
  });

  it("rejects rows without a valid id", () => {
    expect(tokenFromMarketCoin({ id: "../x" }, { fetchedAt: FETCHED, mint: null, sector: null, liquidity: null })).toBeNull();
    expect(tokenFromMarketCoin(null, { fetchedAt: FETCHED, mint: null, sector: null, liquidity: null })).toBeNull();
  });
});

describe("plainText", () => {
  it("strips tags and decodes common entities", () => {
    expect(plainText('Alpha is <a href="https://x">great</a> &amp; fast.<br/>\r\n  New&nbsp;line')).toBe("Alpha is great & fast. New line");
  });

  it("decodes each entity once (an escaped entity stays literal text)", () => {
    expect(plainText("Use &amp;lt;b&amp;gt; for bold")).toBe("Use &lt;b&gt; for bold");
    expect(plainText("&amp;amp; stays one level")).toBe("&amp; stays one level");
    expect(plainText("1 &lt; 2 &amp;&amp; 3 &gt; 2")).toBe("1 < 2 && 3 > 2");
  });
});

describe("coinDetailFrom", () => {
  const detail = {
    id: "alpha-coin",
    symbol: "alpha",
    name: "Alpha Coin",
    categories: ["Meme", "Solana Ecosystem", ""],
    description: { en: "<p>Alpha <b>coin</b></p>" },
    genesis_date: "2024-01-15",
    platforms: { solana: MINT },
    image: { thumb: "https://coin-images.coingecko.com/t.png", small: "https://coin-images.coingecko.com/coins/images/1/small/a.png" },
    links: {
      homepage: ["javascript:alert(1)", "https://alpha.example"],
      twitter_screen_name: "alpha_coin",
      telegram_channel_identifier: "bad id!",
      subreddit_url: "https://evil.example/r/alpha",
      repos_url: { github: ["https://github.com/alpha/alpha"] },
    },
    market_data: {
      current_price: { usd: 0.5 },
      market_cap: { usd: 25_000_000 },
      fully_diluted_valuation: { usd: 40_000_000 },
      total_volume: { usd: 3_000_000 },
      market_cap_rank: 412,
      ath: { usd: 2 },
      ath_date: { usd: "2025-03-01T00:00:00.000Z" },
      ath_change_percentage: { usd: -75 },
      atl: { usd: 0.01 },
      atl_date: { usd: "2024-02-01T00:00:00.000Z" },
      circulating_supply: 50_000_000,
      total_supply: 80_000_000,
      max_supply: null,
      price_change_percentage_30d: 20,
      price_change_percentage_1y: null,
      last_updated: "2026-12-07T11:58:00.000Z",
    },
  };

  it("extracts a sanitised profile, the Solana mint and a market row", () => {
    const parsed = coinDetailFrom(detail);
    expect(parsed?.mint).toBe(MINT);
    expect(parsed?.profile.description).toBe("Alpha coin");
    expect(parsed?.profile.categories).toEqual(["Meme", "Solana Ecosystem"]);
    expect(parsed?.profile.links).toEqual([
      { label: "Website", url: "https://alpha.example/" },
      { label: "X / Twitter", url: "https://x.com/alpha_coin" },
      { label: "GitHub", url: "https://github.com/alpha/alpha" },
      { label: "Chart", url: `https://dexscreener.com/solana/${MINT}` },
      { label: "Solscan", url: `https://solscan.io/token/${MINT}` },
      { label: "Market page", url: "https://www.coingecko.com/en/coins/alpha-coin" },
    ]);
    expect(parsed?.profile).toMatchObject({ ath: 2, athChangePct: -75, atl: 0.01, circulatingSupply: 50_000_000, maxSupply: null, change30d: 20, change1y: null, genesisDate: "2024-01-15" });
    expect(parsed?.marketRow).toMatchObject({ id: "alpha-coin", current_price: 0.5, market_cap: 25_000_000 });
  });

  it("labels Reddit only for reddit.com and its subdomains", () => {
    const withReddit = (url: string) => coinDetailFrom({ ...detail, links: { subreddit_url: url } })?.profile.links.map((link) => link.label);
    expect(withReddit("https://www.reddit.com/r/alpha")).toContain("Reddit");
    expect(withReddit("https://reddit.com/r/alpha")).toContain("Reddit");
    expect(withReddit("https://www.secure-reddit.com/r/x")).not.toContain("Reddit");
    expect(withReddit("https://notreddit.com/r/x")).not.toContain("Reddit");
  });

  it("keeps another chain's contract only when there is no Solana mint", () => {
    expect(coinDetailFrom(detail)?.otherContract).toBeNull();
    const eth = coinDetailFrom({ ...detail, platforms: { "": "x", ethereum: "0x1a2B3c4D5e6F7a8B9c0D1e2F3a4B5c6D7e8F9a0b" } });
    expect(eth?.mint).toBeNull();
    expect(eth?.otherContract).toEqual({ chain: "Ethereum", address: "0x1a2B3c4D5e6F7a8B9c0D1e2F3a4B5c6D7e8F9a0b" });
    expect(coinDetailFrom({ ...detail, platforms: { "binance-smart-chain": "<script>" } })?.otherContract).toBeNull();
    expect(coinDetailFrom({ ...detail, platforms: { "binance-smart-chain": "0xabcdef12" } })?.otherContract?.chain).toBe("Binance Smart Chain");
  });

  it("returns null for unusable bodies", () => {
    expect(coinDetailFrom({ id: "Bad Id" })).toBeNull();
    expect(coinDetailFrom(null)).toBeNull();
  });
});

describe("coinChartWindows", () => {
  const series = (n: number, stepMs: number) => ({
    prices: Array.from({ length: n }, (_, i) => [1_700_000_000_000 + i * stepMs, 1 + i / 100]),
    total_volumes: [],
  });

  it("builds every window from real points", () => {
    const windows = coinChartWindows(series(288, 300_000), series(168, 3_600_000), series(91, 86_400_000));
    expect(windows["24H"]?.length).toBeGreaterThan(40);
    expect(windows["7D"]?.length).toBe(56);
    expect(windows["30D"]).toHaveLength(31);
    expect(windows["90D"]).toHaveLength(91);
    expect(coinChartWindows(null, null, null)).toEqual({});
  });

  it("takes the 24H window from the 7-day hourly series when no 1-day series is fetched", () => {
    const hourly = series(168, 3_600_000);
    const windows = coinChartWindows(null, hourly, null);
    expect(windows["24H"]).toHaveLength(25);
    expect(windows["24H"]?.at(-1)?.marketCap).toBeCloseTo(hourly.prices.at(-1)![1] as number, 10);
  });
});

describe("roundSignificant", () => {
  it("rounds like toPrecision for prices of every size", () => {
    const next = seededRandom(hashString("round-significant"));
    let mismatches = 0;
    for (let exponent = -12; exponent <= 9; exponent += 1) {
      for (let i = 0; i < 2_000; i += 1) {
        const value = (1 + next() * 9) * 10 ** exponent;
        if (roundSignificant(value, 4) !== Number(value.toPrecision(4))) mismatches += 1;
      }
    }
    expect(mismatches).toBe(0);
  });

  it("handles negatives, zero and non-finite values", () => {
    expect(roundSignificant(-0.000123456, 4)).toBe(-0.0001235);
    expect(roundSignificant(98_765.4, 4)).toBe(98_770);
    expect(roundSignificant(0, 4)).toBe(0);
    expect(roundSignificant(Number.NaN, 4)).toBeNaN();
    expect(roundSignificant(Number.POSITIVE_INFINITY, 4)).toBe(Number.POSITIVE_INFINITY);
  });

  it("is what a coin's sparkline carries", () => {
    const token = tokenFromMarketCoin(marketRow(), { fetchedAt: FETCHED, mint: MINT, sector: "Meme", liquidity: 900_000 });
    expect(token?.sparkline?.every((value) => value === Number(value.toPrecision(4)))).toBe(true);
  });
});

describe("pickTopCoins", () => {
  const coin = (id: string, symbol: string, name: string, patch: Record<string, unknown> = {}) => {
    const token = tokenFromMarketCoin(
      marketRow({ id, symbol, name, current_price: 100, total_volume: 2e9, price_change_percentage_24h_in_currency: 2, price_change_percentage_7d_in_currency: 6, ...patch }),
      { fetchedAt: FETCHED, mint: null, sector: null, liquidity: null, explainScore: false },
    );
    if (!token) throw new Error("fixture");
    return token;
  };

  it("keeps the largest real coins in order, without stablecoins, copies or thin trading", () => {
    const coins = [
      coin("bitcoin", "btc", "Bitcoin"),
      coin("tether", "usdt", "Tether", { current_price: 1, price_change_percentage_24h_in_currency: 0.01, price_change_percentage_7d_in_currency: 0.02 }),
      coin("ethereum", "eth", "Ethereum"),
      coin("wrapped-bitcoin", "wbtc", "Wrapped Bitcoin"),
      coin("lido-staked-ether", "steth", "Lido Staked Ether"),
      coin("coinbase-btc", "cbbtc", "Coinbase BTC"),
      coin("figure-heloc", "figr_heloc", "Figure Heloc", { total_volume: TOP_COIN_MIN_VOLUME - 1 }),
      coin("sonic", "s", "Sonic"),
      coin("solana", "sol", "Solana"),
    ];
    expect(pickTopCoins(coins).map((token) => token.id)).toEqual(["bitcoin", "ethereum", "sonic", "solana"]);
    expect(pickTopCoins(coins, 2).map((token) => token.id)).toEqual(["bitcoin", "ethereum"]);
  });
});

describe("tokenFromMarketCoin without score explanations", () => {
  it("scores the same, with the reasons left out", () => {
    const context = { fetchedAt: FETCHED, mint: MINT, sector: "Meme" as const, liquidity: 900_000 };
    const full = tokenFromMarketCoin(marketRow(), context);
    const bare = tokenFromMarketCoin(marketRow(), { ...context, explainScore: false });
    expect(bare?.score.total).toBe(full?.score.total);
    expect(bare?.score.factors.map((item) => item.value)).toEqual(full?.score.factors.map((item) => item.value));
    expect(bare?.score.headline).toBe("");
    expect(full?.score.headline).not.toBe("");
  });
});

describe("safeImageUrl repeat checks", () => {
  it("answers a repeated URL the same way (cached by the raw string)", () => {
    const inputs = [
      "https://coin-images.coingecko.com/coins/images/7/large/b.png?2",
      " https://coin-images.coingecko.com/coins/images/7/large/b.png?2 ",
      "https://evil.example/b.png",
      "",
    ];
    const first = inputs.map((input) => safeImageUrl(input));
    expect(first).toEqual([
      "https://coin-images.coingecko.com/coins/images/7/small/b.png?2",
      "https://coin-images.coingecko.com/coins/images/7/small/b.png?2",
      null,
      null,
    ]);
    expect(inputs.map((input) => safeImageUrl(input))).toEqual(first);
  });
});
