import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CoinGeckoError, type CoinGeckoClient, type QueryValue, type RequestOptions } from "@/lib/data/coingecko/client";
import { CONCURRENCY, HOLDERS_PER_RUN, LISTINGS_PER_RUN, runTokenFactsRefresh, SYNC_EVERY_MS } from "@/lib/data/facts/refresh";
import { readTokenFacts, syncTokenFacts } from "@/lib/data/facts/store";
import { migrate } from "@/lib/db/schema";

/** Fake CoinGecko client and invented answers only; never a real API call. */

const NOW = Date.UTC(2026, 11, 12, 12);
const LISTED = Date.UTC(2023, 4, 1);
const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

interface Call {
  path: string;
  query?: Record<string, QueryValue>;
  options?: RequestOptions;
}

function fakeCoinGecko(answer: (path: string) => unknown): { client: CoinGeckoClient; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      async get<T>(path: string, query?: Record<string, QueryValue>, options?: RequestOptions) {
        calls.push({ path, query, options });
        const data = answer(path);
        if (data instanceof Error) throw data;
        return { data: data as T, fetchedAt: new Date(NOW).toISOString() };
      },
    },
  };
}

const chart = { prices: [[LISTED, 0.5], [LISTED + 86_400_000, 0.6]] };
const info = (count: number) => ({ data: { attributes: { holders: { count, last_updated: new Date(NOW - 3_600_000).toISOString() } } } });

let db: Client;

beforeEach(async () => {
  db = createClient({ url: ":memory:" });
  await migrate(db);
});

afterEach(() => db.close());

describe("runTokenFactsRefresh", () => {
  it("is skipped without live data", async () => {
    expect(await runTokenFactsRefresh(NOW, { client: db, coingecko: null })).toMatchObject({ skipped: "not_live" });
  });

  it("syncs the tracked list, then fills listing dates and holder counts", async () => {
    const { client, calls } = fakeCoinGecko((path) => (path.endsWith("/market_chart") ? chart : info(1234)));
    const universe = async () => [
      { id: "alpha", mint: MINT_A },
      { id: "beta", mint: null },
      { id: "Bad Id", mint: MINT_B }, // never sent upstream
    ];
    const summary = await runTokenFactsRefresh(NOW, { client: db, coingecko: client, universe });
    expect(summary).toEqual({ synced: 2, listed: 2, holders: 1, failed: 0, skipped: null });
    const facts = await readTokenFacts(db, NOW);
    expect(facts.get("alpha")).toEqual({ listedAt: LISTED, holders: 1234 });
    expect(facts.get("beta")).toEqual({ listedAt: LISTED, holders: null });
    expect(calls.map((call) => call.path).sort()).toEqual([
      "/coins/alpha/market_chart",
      "/coins/beta/market_chart",
      `/onchain/networks/solana/tokens/${MINT_A}/info`,
    ]);
    const listing = calls.find((call) => call.path.endsWith("/market_chart"));
    expect(listing?.query).toEqual({ vs_currency: "usd", days: "max", interval: "daily" });
    // Uncached, no retry, bounded by the run.
    expect(listing?.options).toMatchObject({ revalidateSeconds: 0, maxRetries: 0 });
    expect(listing?.options?.deadline).toBeGreaterThan(0);
  });

  it("asks only for what is due, a few coins per run", async () => {
    // Enough coins that two runs never run out: 3 × listings, holders for 3 × the per-run count.
    const coins = Array.from({ length: 3 * LISTINGS_PER_RUN }, (_, index) => ({ id: `coin-${index}`, mint: index < 3 * HOLDERS_PER_RUN ? MINT_A : null }));
    await syncTokenFacts(db, coins, NOW);
    await db.execute({ sql: "INSERT INTO app_secrets (name, value) VALUES ('token_facts_synced_at', ?)", args: [String(NOW)] });
    const { client, calls } = fakeCoinGecko((path) => (path.endsWith("/market_chart") ? chart : info(5)));
    let listRead = false;
    const summary = await runTokenFactsRefresh(NOW, {
      client: db,
      coingecko: client,
      universe: async () => {
        listRead = true;
        return coins;
      },
    });
    expect(listRead).toBe(false); // synced less than SYNC_EVERY_MS ago
    expect(summary.listed).toBe(LISTINGS_PER_RUN);
    expect(summary.holders).toBe(HOLDERS_PER_RUN);
    expect(calls).toHaveLength(LISTINGS_PER_RUN + HOLDERS_PER_RUN);
    // The next run (after the spacing) continues with other coins.
    const later = NOW + 5 * 60_000;
    await runTokenFactsRefresh(later, { client: db, coingecko: client });
    const listings = calls.filter((call) => call.path.endsWith("/market_chart")).map((call) => call.path);
    expect(new Set(listings).size).toBe(2 * LISTINGS_PER_RUN);
    expect(calls).toHaveLength(2 * (LISTINGS_PER_RUN + HOLDERS_PER_RUN));
  });

  it("does not mark coins as gone when the list is unavailable", async () => {
    await syncTokenFacts(db, [{ id: "alpha", mint: null }], NOW - SYNC_EVERY_MS);
    const { client } = fakeCoinGecko(() => chart);
    const summary = await runTokenFactsRefresh(NOW, { client: db, coingecko: client, universe: async () => null });
    expect(summary.synced).toBe(0);
    const synced = await db.execute("SELECT value FROM app_secrets WHERE name = 'token_facts_synced_at'");
    expect(synced.rows).toHaveLength(0); // tried again next run
  });

  it("stores 'not found' as checked, retries other failures, and stops on a rate limit", async () => {
    await syncTokenFacts(db, [{ id: "gone", mint: null }, { id: "flaky", mint: null }], NOW);
    const answers: Record<string, unknown> = {
      "/coins/gone/market_chart": new CoinGeckoError("not_found", "no such coin"),
      "/coins/flaky/market_chart": new CoinGeckoError("timeout", "slow"),
    };
    const { client } = fakeCoinGecko((path) => answers[path]);
    const first = await runTokenFactsRefresh(NOW, { client: db, coingecko: client });
    expect(first).toMatchObject({ listed: 0, failed: 1, skipped: null });
    const due = await db.execute("SELECT id FROM token_facts WHERE listed_checked_at IS NULL");
    expect(due.rows.map((row) => String(row.id))).toEqual(["flaky"]);

    const limited = fakeCoinGecko(() => new CoinGeckoError("rate_limited", "slow down"));
    await syncTokenFacts(db, Array.from({ length: 9 }, (_, index) => ({ id: `more-${index}`, mint: null })), NOW);
    const second = await runTokenFactsRefresh(NOW + 5 * 60_000, { client: db, coingecko: limited.client });
    // Each lane starts one call, then every lane stops.
    expect(limited.calls.length).toBeLessThanOrEqual(CONCURRENCY);
    expect(second.failed).toBe(limited.calls.length);
  });

  it("runs once at a time across instances and spaces extra callers", async () => {
    const { client, calls } = fakeCoinGecko(() => chart);
    await syncTokenFacts(db, [{ id: "alpha", mint: null }], NOW);
    expect((await runTokenFactsRefresh(NOW, { client: db, coingecko: client })).skipped).toBeNull();
    // A second caller of the same schedule a minute later skips.
    expect((await runTokenFactsRefresh(NOW + 60_000, { client: db, coingecko: client })).skipped).toBe("busy");
    expect(calls).toHaveLength(1);
  });

  it("never throws when the database is unavailable", async () => {
    const broken = { execute: async () => Promise.reject(new Error("offline")) } as unknown as Client;
    const { client } = fakeCoinGecko(() => chart);
    expect(await runTokenFactsRefresh(NOW, { client: broken, coingecko: client })).toMatchObject({ skipped: "database_error" });
  });
});
