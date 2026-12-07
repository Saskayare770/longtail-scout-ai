import { describe, expect, it } from "vitest";
import {
  buildListings,
  dedupeLinks,
  dexPairsByToken,
  dexProfilesFrom,
  linkFrom,
  snapshotFromDexPair,
} from "@/lib/data/dexscreener/normalize";
import { normalizePoolList } from "@/lib/data/coingecko/normalize";
import { forListings } from "@/lib/data/slim";
import { DEFAULT_WEIGHTS, rescoreListing } from "@/lib/score";

const AS_OF = "2026-12-07T12:00:00.000Z";
const MINT_A = "AAAAaaaa1111111111111111111111111111111111";
const MINT_B = "BBBBbbbb2222222222222222222222222222222222";
const MINT_C = "CCCCcccc3333333333333333333333333333333333";

/** Shaped like /tokens/v1/solana/{addresses} (values invented). */
function pair(address: string, liquidity: number | null, patch: Record<string, unknown> = {}) {
  return {
    chainId: "solana",
    dexId: "pumpswap",
    url: `https://dexscreener.com/solana/pair${liquidity ?? 0}`,
    pairAddress: `pair${liquidity ?? 0}`,
    baseToken: { address, name: "Alpha", symbol: "alpha" },
    quoteToken: { address: "So11111111111111111111111111111111111111112", name: "Wrapped SOL", symbol: "SOL" },
    priceUsd: "0.00042",
    txns: { m5: { buys: 3, sells: 1 }, h1: { buys: 40, sells: 22 }, h24: { buys: 90, sells: 60 } },
    volume: { m5: 100, h1: 5000, h24: 12000 },
    priceChange: { m5: 1.5, h1: 12, h24: 40 },
    liquidity: liquidity === null ? null : { usd: liquidity, base: 1, quote: 2 },
    fdv: 420000,
    marketCap: 400000,
    pairCreatedAt: Date.parse("2026-12-07T11:30:00.000Z"),
    info: {
      imageUrl: "https://cdn.dexscreener.com/cms/images/alpha.png",
      websites: [{ url: "https://alpha.example" }],
      socials: [{ type: "twitter", url: "https://x.com/alpha" }, { type: "telegram", url: "http://t.me/insecure" }],
    },
    ...patch,
  };
}

describe("linkFrom", () => {
  it("accepts https links in DexScreener's shapes and labels them", () => {
    expect(linkFrom({ type: "twitter", url: "https://x.com/alpha" })).toEqual({ label: "X / Twitter", url: "https://x.com/alpha" });
    expect(linkFrom({ label: "Website", url: "https://alpha.example" })).toEqual({ label: "Website", url: "https://alpha.example/" });
    expect(linkFrom({ platform: "telegram", handle: "alpha_chat" })).toEqual({ label: "Telegram", url: "https://t.me/alpha_chat" });
  });

  it("drops non-https, script and malformed links", () => {
    expect(linkFrom({ type: "website", url: "http://alpha.example" })).toBeNull();
    expect(linkFrom({ type: "website", url: "javascript:alert(1)" })).toBeNull();
    expect(linkFrom({ platform: "twitter", handle: "bad handle!" })).toBeNull();
    expect(linkFrom(null)).toBeNull();
  });

  it("labels links by their real host, never by upstream text", () => {
    expect(linkFrom({ type: "twitter", url: "https://www.twitter.com/alpha" })?.label).toBe("X / Twitter");
    expect(linkFrom({ label: "X (Twitter)", url: "https://alpha.example/x" })?.label).toBe("Website");
    expect(linkFrom({ label: "CoinGecko verified", url: "https://alpha.example" })?.label).toBe("Website");
    expect(linkFrom({ type: "website", url: "https://t.me/alpha" })?.label).toBe("Telegram");
  });

  it("drops social links that point somewhere else, including credential tricks", () => {
    expect(linkFrom({ type: "twitter", url: "https://x.com.wallet-verify.example/connect" })).toBeNull();
    expect(linkFrom({ type: "twitter", url: "https://x.com@evil.example/" })).toBeNull();
    expect(linkFrom({ type: "telegram", url: "https://evil.example/t.me/alpha" })).toBeNull();
    expect(linkFrom({ type: "website", url: "https://user:pass@alpha.example/" })).toBeNull();
  });

  it("never returns a non-string label for prototype names", () => {
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      for (const raw of [{ label: name, url: "https://a.example" }, { type: name, url: "https://a.example" }]) {
        const link = linkFrom(raw);
        expect(typeof link?.label).toBe("string");
        expect(link?.label).toBe("Website");
      }
    }
  });

  it("dedupeLinks removes repeats and caps the list", () => {
    const link = { label: "Website", url: "https://a.example/" };
    expect(dedupeLinks([link, link, null], 6)).toEqual([link]);
    expect(dedupeLinks(Array.from({ length: 10 }, (_, i) => ({ label: "W", url: `https://a${i}.example/` })), 3)).toHaveLength(3);
  });
});

describe("dexProfilesFrom", () => {
  it("keeps valid Solana entries and sanitises their content", () => {
    const profiles = dexProfilesFrom(
      [
        { chainId: "solana", tokenAddress: MINT_A, icon: "https://cdn.dexscreener.com/a.png", description: "<b>Alpha</b>   coin", links: [{ type: "twitter", url: "https://x.com/alpha" }], totalAmount: 500 },
        { chainId: "ethereum", tokenAddress: "0xabc" },
        { chainId: "solana", tokenAddress: "not-a-mint" },
        { chainId: "solana", tokenAddress: MINT_B, icon: "https://evil.example/x.png" },
      ],
      "boosted",
    );
    expect(profiles).toHaveLength(2);
    expect(profiles[0]).toMatchObject({ address: MINT_A, source: "boosted", description: "Alpha coin", boostAmount: 500 });
    expect(profiles[0].icon).toBe("https://cdn.dexscreener.com/a.png");
    expect(profiles[1].icon).toBeNull();
    expect(dexProfilesFrom({ not: "a list" }, "profile")).toEqual([]);
  });

  it("only records a boost amount for boosted entries", () => {
    expect(dexProfilesFrom([{ chainId: "solana", tokenAddress: MINT_A, totalAmount: 50 }], "profile")[0].boostAmount).toBeNull();
  });
});

describe("dexPairsByToken", () => {
  it("keeps the most liquid Solana pair per token and parses its numbers", () => {
    const pairs = dexPairsByToken([pair(MINT_A, 1000), pair(MINT_A, 9000), pair(MINT_B, null), { ...pair(MINT_C, 5), chainId: "base" }]);
    expect([...pairs.keys()].sort()).toEqual([MINT_A, MINT_B].sort());
    const alpha = pairs.get(MINT_A);
    expect(alpha).toMatchObject({
      liquidityUsd: 9000,
      priceUsd: 0.00042,
      change5m: 1.5,
      change1h: 12,
      volume1h: 5000,
      buys1h: 40,
      sells1h: 22,
      marketCap: 400000,
      createdAt: "2026-12-07T11:30:00.000Z",
      url: "https://dexscreener.com/solana/pair9000",
    });
    expect(alpha?.links.map((link) => link.label)).toEqual(["Website", "X / Twitter"]); // http telegram dropped
    expect(pairs.get(MINT_B)?.liquidityUsd).toBeNull();
  });

  it("rejects pair URLs that are not on dexscreener.com", () => {
    const pairs = dexPairsByToken([pair(MINT_A, 10, { url: "https://evil.example/solana/x" })]);
    expect(pairs.get(MINT_A)?.url).toBeNull();
  });

  it("treats impossible creation times as unknown instead of throwing", () => {
    for (const pairCreatedAt of [1e20, -5, 0, "soon", Number.NaN]) {
      const pairs = dexPairsByToken([pair(MINT_A, 10, { pairCreatedAt })]);
      expect(pairs.get(MINT_A)?.createdAt).toBeNull();
    }
  });
});

describe("snapshotFromDexPair", () => {
  it("keeps market figures and leaves holders, age and every security check unknown", () => {
    const dexPair = dexPairsByToken([pair(MINT_A, 9000)]).get(MINT_A);
    expect(dexPair).toBeDefined();
    const snapshot = snapshotFromDexPair(dexPair!, AS_OF);
    expect(snapshot).toMatchObject({
      address: MINT_A,
      symbol: "alpha",
      profile: { coingeckoId: null },
      topPool: { name: "ALPHA / SOL", dex: "pumpswap", createdAt: "2026-12-07T11:30:00.000Z" },
      metrics: { price: 0.00042, liquidity: 9000, marketCap: 400000, holders: null, ageDays: null, change7d: null },
      risk: { mintAuthority: "unknown", freezeAuthority: "unknown", honeypot: "unknown" },
      asOf: AS_OF,
    });
  });
});

describe("buildListings", () => {
  const newPools = normalizePoolList(
    {
      data: [
        {
          id: "solana_POOL1",
          type: "pool",
          attributes: { address: "POOL1", name: "BETA / SOL", base_token_price_usd: "0.1", reserve_in_usd: "800", pool_created_at: "2026-12-07T11:59:00Z", price_change_percentage: { h1: "5", h24: "5" }, volume_usd: { h24: "300" } },
          relationships: { base_token: { data: { id: `solana_${MINT_B}` } }, dex: { data: { id: "pump-fun" } } },
        },
      ],
      included: [{ id: `solana_${MINT_B}`, type: "token", attributes: { address: MINT_B, name: "Beta", symbol: "BETA" } }],
    },
    AS_OF,
  );

  it("merges every source, newest first, without duplicates", () => {
    const listings = buildListings({
      newPools,
      profiles: [
        ...dexProfilesFrom([{ chainId: "solana", tokenAddress: MINT_A, description: "Alpha" }], "profile"),
        ...dexProfilesFrom([{ chainId: "solana", tokenAddress: MINT_A, totalAmount: 100 }], "boosted"),
      ],
      pairs: dexPairsByToken([pair(MINT_A, 9000)]),
      fetchedAt: AS_OF,
    });
    expect(listings.map((listing) => listing.address)).toEqual([MINT_B, MINT_A]);
    const alpha = listings[1];
    expect(alpha.sources.sort()).toEqual(["boosted", "profile"]);
    expect(alpha).toMatchObject({ symbol: "ALPHA", boostAmount: 100, description: "Alpha", liquidity: 9000, dataAsOf: AS_OF });
    expect(alpha.links.at(-1)).toEqual({ label: "Solscan", url: `https://solscan.io/token/${MINT_A}` });
    expect(alpha.score.scoredAt).toBe(AS_OF);
  });

  it("does not give a coin already on CoinGecko the age of its newest pool", () => {
    const established = newPools.map((snapshot) => ({ ...snapshot, profile: { ...snapshot.profile, coingeckoId: "beta" } }));
    const [beta] = buildListings({ newPools: established, profiles: [], pairs: new Map(), fetchedAt: AS_OF });
    expect(beta.createdAt).toBeNull();
  });

  it("keeps a token's most liquid new pool when it appears on several pages", () => {
    const [pool] = newPools;
    const thin = { ...pool, metrics: { ...pool.metrics, liquidity: 50, price: 0.2 } };
    const [beta] = buildListings({ newPools: [pool, thin], profiles: [], pairs: new Map(), fetchedAt: AS_OF });
    expect(beta.liquidity).toBe(800);
    expect(beta.price).toBe(0.1);
  });

  it("falls back to the CoinGecko pool and keeps missing values null", () => {
    const [beta] = buildListings({ newPools, profiles: [], pairs: new Map(), fetchedAt: AS_OF });
    expect(beta).toMatchObject({
      symbol: "BETA",
      dex: "pump-fun",
      price: 0.1,
      liquidity: 800,
      change5m: null,
      volume1h: null,
      buys1h: null,
      marketCap: null,
      sources: ["new_pool"],
      boostAmount: null,
      pairUrl: `https://dexscreener.com/solana/${MINT_B}`,
      createdAt: "2026-12-07T11:59:00Z",
    });
  });
});

describe("listing scores in the browser", () => {
  const listings = buildListings({
    newPools: [],
    profiles: dexProfilesFrom([{ chainId: "solana", tokenAddress: MINT_A }], "profile"),
    pairs: dexPairsByToken([pair(MINT_A, 9000)]),
    fetchedAt: AS_OF,
  });

  it("reproduces the server score exactly from a slimmed listing with default weights", () => {
    const [slim] = forListings(listings);
    expect(slim.score.factors).toEqual([]);
    expect(slim.links).toEqual([]);
    const rescored = rescoreListing(slim, DEFAULT_WEIGHTS);
    expect(rescored.score.total).toBe(listings[0].score.total);
    expect(rescored.score.factors).toHaveLength(listings[0].score.factors.length);
  });

  it("follows custom weights", () => {
    const momentumOnly = { volume: 0, momentum: 100, liquidity: 0, dataQuality: 0, marketCap: 0 };
    const rescored = rescoreListing(listings[0], momentumOnly);
    expect(rescored.score.weights).toEqual(momentumOnly);
    expect(rescored.score.total).not.toBe(listings[0].score.total);
  });
});
