import { createClient, type Client } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown, dbFails: false, active: "coingecko" as "coingecko" | "mock" }));

vi.mock("@/lib/db/client", () => ({
  db: async () => {
    if (state.dbFails) throw new Error("database down");
    return state.client;
  },
}));

vi.mock("@/lib/data/resolve", () => ({
  getDataSource: async () => ({ provider: {}, info: { active: state.active, liveAvailable: true, error: null } }),
}));

import { GET as getWhales } from "@/app/api/whales/route";
import { saveWhaleTrades, syncWhaleTokens } from "@/lib/data/whales/store";
import { migrate } from "@/lib/db/schema";
import type { WhaleFeed, WhalePick } from "@/lib/whales";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

let ipCounter = 0;
function get(query: string) {
  ipCounter += 1;
  return new NextRequest(`http://localhost:3000/api/whales?${query}`, { headers: { "x-forwarded-for": `198.51.100.${ipCounter % 250}` } });
}

beforeEach(async () => {
  const fresh = createClient({ url: ":memory:" });
  await migrate(fresh);
  state.client = fresh;
  state.dbFails = false;
  state.active = "coingecko";
});

afterEach(() => (state.client as Client).close());

describe("GET /api/whales", () => {
  it("serves the stored feed with a shared cache", async () => {
    const now = Date.now();
    const token: WhalePick = { mint: MINT, slug: "bonk", symbol: "BONK", name: "Bonk", image: null, volume24h: 1e8 };
    await syncWhaleTokens(state.client as Client, [token], now);
    await saveWhaleTrades(
      state.client as Client,
      MINT,
      [{ id: `${MINT}:1`, txHash: "A".repeat(88), wallet: null, side: "buy", volumeUsd: 75_000, tokenAmount: null, priceUsd: null, poolAddress: null, dex: null, at: now - 60_000 }],
      now,
    );
    const response = await getWhales(get("source=coingecko"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("s-maxage=60");
    const feed = (await response.json()) as WhaleFeed;
    expect(feed.liveOnly).toBe(false);
    expect(feed.trades.map((trade) => trade.id)).toEqual([`${MINT}:1`]);
    expect(feed.tokens.map((item) => item.symbol)).toEqual(["BONK"]);
    // Below the minimum: not listed.
    expect(((await (await getWhales(get("source=coingecko&min=100000"))).json()) as WhaleFeed).trades).toEqual([]);
  });

  it("refuses unknown sources and filters, and a source the cookie does not match", async () => {
    expect((await getWhales(get("source=other"))).status).toBe(400);
    expect((await getWhales(get("source=coingecko&min=1"))).status).toBe(400);
    expect((await getWhales(get("source=coingecko&mint=../x"))).status).toBe(400);
    expect((await getWhales(get("source=coingecko&cache=bust"))).status).toBe(400);
    expect((await getWhales(get("source=mock"))).status).toBe(409);
  });

  it("serves nothing simulated on the simulated dataset", async () => {
    state.active = "mock";
    const response = await getWhales(get("source=mock"));
    expect(await response.json()).toEqual({ liveOnly: true, trades: [], tokens: [], flows: [], labels: {}, updatedAt: null });
  });

  it("answers 503 when the database is unavailable", async () => {
    state.dbFails = true;
    const response = await getWhales(get("source=coingecko"));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
