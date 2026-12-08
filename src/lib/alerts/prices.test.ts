import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  callsFor,
  coinBatches,
  fetchQuotes,
  MAX_IDS_PER_RUN,
  MAX_MINTS_PER_RUN,
  MIN_CALL_MS,
  parseOnchainPrice,
  parseSimplePrice,
  planQuotes,
  QUOTE_MAX_AGE_MS,
  TIMEOUT_MS,
} from "@/lib/alerts/prices";
import { isSolanaMint } from "@/lib/alerts/rules";
import { CoinGeckoError, type CoinGeckoClient, type QueryValue } from "@/lib/data/coingecko/client";

const NOW = Date.UTC(2026, 11, 8, 12);
const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Base58 without BigInt (repeated division of a little-endian digit array). */
function base58(bytes: Uint8Array): string {
  const digits = [0];
  for (const byte of bytes) {
    let carry = byte;
    for (let index = 0; index < digits.length; index += 1) {
      carry += digits[index] * 256;
      digits[index] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = "";
  for (const byte of bytes) {
    if (byte !== 0) break;
    out += "1";
  }
  for (let index = digits.length - 1; index >= 0; index -= 1) out += BASE58[digits[index]];
  return out;
}

/** Deterministic, unique fake mint: 32 bytes, base58. */
function fakeMint(index: number): string {
  return base58(new Uint8Array(createHash("sha256").update(`mint-${index}`).digest()));
}

interface Call {
  path: string;
  query: Record<string, QueryValue> | undefined;
  revalidateSeconds: number | undefined;
}

function fakeClient(respond: (path: string, query: Record<string, QueryValue> | undefined) => unknown, fetchedAt: string = new Date(NOW).toISOString()) {
  const calls: Call[] = [];
  const client: CoinGeckoClient = {
    async get<T>(path: string, query?: Record<string, QueryValue>, options?: { revalidateSeconds?: number }) {
      calls.push({ path, query, revalidateSeconds: options?.revalidateSeconds });
      return { data: respond(path, query) as T, fetchedAt };
    },
  };
  return { client, calls };
}

describe("planQuotes", () => {
  it("splits coin ids and mints, drops anything that is not a valid id", () => {
    const plan = planQuotes(["bonk", MINT_A, "Bad Id!", "../etc/passwd", "bonk", "dogwifcoin", "", "a/b"]);
    expect(plan).toEqual({ coinIds: ["bonk", "dogwifcoin"], mints: [MINT_A], overCap: [] });
  });

  it("accepts only mints that decode to exactly 32 bytes", () => {
    // Base58 text of the right length that is not a 32-byte key.
    const tooLong = `So${"z".repeat(42)}`;
    // 32 characters but only 23 bytes ("1" × 32 would be 32 zero bytes: the System Program, a real key).
    const tooShort = `2${"1".repeat(31)}`;
    expect(isSolanaMint(MINT_A)).toBe(true);
    expect(isSolanaMint(fakeMint(1))).toBe(true);
    expect(isSolanaMint(tooLong)).toBe(false);
    expect(isSolanaMint(tooShort)).toBe(false);
    expect(planQuotes([tooLong, tooShort, MINT_B])).toEqual({ coinIds: [], mints: [MINT_B], overCap: [] });
  });

  it("caps a run at MAX_IDS_PER_RUN tokens and MAX_MINTS_PER_RUN mints, keeping the first (most watched)", () => {
    const coins = Array.from({ length: MAX_IDS_PER_RUN + 50 }, (_, index) => `coin-${index}`);
    const plan = planQuotes(coins);
    expect(plan.coinIds).toHaveLength(MAX_IDS_PER_RUN);
    expect(plan.overCap).toEqual(coins.slice(MAX_IDS_PER_RUN));

    const mints = Array.from({ length: MAX_MINTS_PER_RUN + 5 }, (_, index) => fakeMint(index));
    expect(new Set(mints).size).toBe(mints.length);
    const mixed = planQuotes([...mints, "bonk"]);
    expect(mixed.mints).toHaveLength(MAX_MINTS_PER_RUN);
    expect(mixed.coinIds).toEqual(["bonk"]);
    expect(mixed.overCap).toHaveLength(5);
  });

  it("batches coin ids by count and by URL length", () => {
    const short = Array.from({ length: 600 }, (_, index) => `c${index}`);
    expect(coinBatches(short).map((batch) => batch.length)).toEqual([250, 250, 100]);
    const long = Array.from({ length: 100 }, (_, index) => `${"x".repeat(90)}-${index}`);
    const batches = coinBatches(long);
    expect(batches.every((batch) => batch.join(",").length <= 4_000)).toBe(true);
    expect(batches.flat()).toEqual(long);
    expect(callsFor({ coinIds: short, mints: Array.from({ length: 31 }, (_, index) => fakeMint(index)), overCap: [] })).toBe(5);
  });
});

describe("parsers", () => {
  it("reads /simple/price for the requested ids only, never inventing a price", () => {
    const quotes = parseSimplePrice(
      {
        bonk: { usd: 0.0000312, usd_24h_change: 18.2 },
        dogwifcoin: { usd: 0 },
        jito: { usd: "n/a" },
        raydium: { usd: 2.5 },
        unrequested: { usd: 1 },
        __proto__: { usd: 1 },
      },
      ["bonk", "dogwifcoin", "jito", "raydium", "missing"],
    );
    expect([...quotes.entries()]).toEqual([
      ["bonk", { price: 0.0000312, change24h: 18.2 }],
      ["raydium", { price: 2.5, change24h: null }],
    ]);
  });

  it("reads the on-chain token price endpoint, matching addresses exactly first", () => {
    const quotes = parseOnchainPrice(
      {
        data: {
          id: "x",
          type: "simple_token_price",
          attributes: {
            token_prices: { [MINT_A]: "0.0000311", [MINT_B.toLowerCase()]: "1.5" },
            h24_price_change_percentage: { [MINT_A]: "-3.5" },
          },
        },
      },
      [MINT_A, MINT_B],
    );
    expect(quotes.get(MINT_A)).toEqual({ price: 0.0000311, change24h: -3.5 });
    expect(quotes.get(MINT_B)).toEqual({ price: 1.5, change24h: null });
    expect(parseOnchainPrice({ data: null }, [MINT_A]).size).toBe(0);
  });
});

describe("fetchQuotes", () => {
  it("sends only validated ids upstream, in the documented shape", async () => {
    const { client, calls } = fakeClient((path) =>
      path === "/simple/price"
        ? { bonk: { usd: 0.00003, usd_24h_change: 2 } }
        : { data: { attributes: { token_prices: { [MINT_A]: "0.5" }, h24_price_change_percentage: { [MINT_A]: "20" } } } },
    );
    // A plan built by hand with junk in it: fetchQuotes re-validates.
    const { quotes, failedBatches, skippedBatches } = await fetchQuotes(
      client,
      { coinIds: ["bonk", "Bad Id!"], mints: [MINT_A, "not-a-mint/../x", `So${"z".repeat(42)}`], overCap: [] },
      NOW,
    );
    expect(calls).toEqual([
      { path: "/simple/price", query: { ids: "bonk", vs_currencies: "usd", include_24hr_change: true }, revalidateSeconds: 60 },
      { path: `/onchain/simple/networks/solana/token_price/${MINT_A}`, query: { include_24hr_price_change: true }, revalidateSeconds: 60 },
    ]);
    expect(quotes.get("bonk")).toEqual({ price: 0.00003, change24h: 2 });
    expect(quotes.get(MINT_A)).toEqual({ price: 0.5, change24h: 20 });
    expect(quotes.size).toBe(2);
    expect([failedBatches, skippedBatches]).toEqual([0, 0]);
  });

  it("makes no call for an empty plan", async () => {
    const { client, calls } = fakeClient(() => ({}));
    expect((await fetchQuotes(client, { coinIds: [], mints: [], overCap: [] }, NOW)).quotes.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it("treats quotes from an old response as unknown", async () => {
    const old = new Date(NOW - QUOTE_MAX_AGE_MS - 1_000).toISOString();
    const { client } = fakeClient(() => ({ bonk: { usd: 1 } }), old);
    expect((await fetchQuotes(client, { coinIds: ["bonk"], mints: [], overCap: [] }, NOW)).quotes.size).toBe(0);
  });

  it("loses only the failed batch on a bad request, not-found, outage or timeout", async () => {
    for (const error of [
      new CoinGeckoError("bad_request", "invalid ids"),
      new CoinGeckoError("not_found", "no such token"),
      new CoinGeckoError("upstream", "502"),
      new CoinGeckoError("timeout", "slow"),
      new Error("unexpected"),
    ]) {
      const { client } = fakeClient((path) => {
        if (path !== "/simple/price") throw error;
        return { bonk: { usd: 1 } };
      });
      const result = await fetchQuotes(client, { coinIds: ["bonk"], mints: [MINT_A], overCap: [] }, NOW);
      expect([...result.quotes.keys()], error.message).toEqual(["bonk"]);
      expect(result.failedBatches).toBe(1);
      expect(result.firstError).toBe(error);
    }
  });

  it("stops the whole fetch on credential or rate-limit errors, starting no further calls", async () => {
    for (const kind of ["unauthorized", "forbidden", "rate_limited"] as const) {
      const { client, calls } = fakeClient(() => {
        throw new CoinGeckoError(kind, `${kind} error`);
      });
      const mints = Array.from({ length: 30 * 8 }, (_, index) => fakeMint(index));
      await expect(fetchQuotes(client, { coinIds: ["bonk"], mints, overCap: [] }, NOW)).rejects.toMatchObject({ kind });
      // At most one call per concurrent worker started before the stop was seen.
      expect(calls.length).toBeLessThanOrEqual(4);
    }
  });

  it("starts no call after the deadline", async () => {
    let clock = 0;
    const { client, calls } = fakeClient(() => {
      clock += 5_000;
      return {};
    });
    const mints = Array.from({ length: 30 * 6 }, (_, index) => fakeMint(index));
    const result = await fetchQuotes(client, { coinIds: [], mints, overCap: [] }, NOW, { deadline: 4_000, clock: () => clock });
    // The first call starts at t=0 and takes 5 s; by then the deadline has passed, so the other five never start.
    expect(calls).toHaveLength(1);
    expect(result.skippedBatches).toBe(5);
  });

  it("bounds every call's timeout by the time left, and starts none with less than a second left", async () => {
    let clock = 0;
    const timeouts: Array<number | undefined> = [];
    const client: CoinGeckoClient = {
      async get<T>(_path: string, _query?: Record<string, QueryValue>, options?: { timeoutMs?: number }) {
        timeouts.push(options?.timeoutMs);
        clock += 3_000;
        return { data: {} as T, fetchedAt: new Date(NOW).toISOString() };
      },
    };
    const mints = Array.from({ length: 30 * 6 }, (_, index) => fakeMint(index));
    // Four calls start back to back (each moves the clock 3 s): 10 s (capped), then the time left before 12.5 s;
    // at 12 s less than a second is left, so the last two never start.
    const result = await fetchQuotes(client, { coinIds: [], mints, overCap: [] }, NOW, { deadline: 12_500, clock: () => clock });
    expect(timeouts).toEqual([TIMEOUT_MS, 9_500, 6_500, 3_500]);
    expect(timeouts.every((timeout) => (timeout ?? 0) >= MIN_CALL_MS)).toBe(true);
    expect(result.skippedBatches).toBe(2);
    // Without a deadline, the default timeout.
    timeouts.length = 0;
    await fetchQuotes(client, { coinIds: ["bonk"], mints: [], overCap: [] }, NOW);
    expect(timeouts).toEqual([TIMEOUT_MS]);
  });
});
