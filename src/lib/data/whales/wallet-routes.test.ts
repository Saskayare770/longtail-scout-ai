import { createClient, type Client } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoinGeckoError, type CoinGeckoClient, type QueryValue } from "@/lib/data/coingecko/client";

/** Invented fixtures and fake clients only; never a real API call. */

const state = vi.hoisted(() => ({
  client: null as unknown,
  dbFails: false,
  active: "coingecko" as "coingecko" | "mock",
  coingecko: null as unknown,
}));

vi.mock("@/lib/db/client", () => ({
  db: async () => {
    if (state.dbFails) throw new Error("database down");
    return state.client;
  },
}));

vi.mock("@/lib/data/resolve", () => ({
  getDataSource: async () => ({ provider: {}, info: { active: state.active, liveAvailable: true, error: null } }),
}));

vi.mock("@/lib/data/whales/refresh", () => ({ whaleCoinGecko: () => state.coingecko }));

import { GET as getToken } from "@/app/api/whales/token/[mint]/route";
import { GET as getWallet, LOOKUPS_PER_HOUR, POST as postWallet } from "@/app/api/whales/wallet/[address]/route";
import { GET as getBoard } from "@/app/api/whales/wallets/route";
import type { TokenWhaleAnswer, WalletBoardAnswer, WalletLookupAnswer, WalletProfileAnswer } from "@/lib/data/whales/answers";
import { takeWhaleCredits, whaleCreditsUsed } from "@/lib/data/whales/budget";
import { runWalletLookup } from "@/lib/data/whales/lookup";
import { saveWhaleTrades, syncWhaleTokens } from "@/lib/data/whales/store";
import { saveTopHolders, saveTopTraders } from "@/lib/data/whales/wallets";
import { migrate } from "@/lib/db/schema";
import type { WhalePick, WhaleTrade } from "@/lib/whales";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WALLET = "9".repeat(44);
const OTHER = "8".repeat(44);

const client = () => state.client as Client;

let ipCounter = 0;
function nextIp() {
  ipCounter += 1;
  return `198.51.100.${ipCounter % 250}`;
}

function get(path: string, ip = nextIp()) {
  return new NextRequest(`http://localhost:3000${path}`, { headers: { "x-forwarded-for": ip } });
}

function post(path: string, body: unknown, ip = nextIp(), headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      host: "localhost:3000",
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(text)),
      "x-forwarded-for": ip,
      ...headers,
    },
    body: text,
  });
}

const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });

function fakeCoinGecko(answer: (path: string) => unknown): { client: CoinGeckoClient; calls: Array<{ path: string; query?: Record<string, QueryValue> }> } {
  const calls: Array<{ path: string; query?: Record<string, QueryValue> }> = [];
  return {
    calls,
    client: {
      async get<T>(path: string, query?: Record<string, QueryValue>) {
        calls.push({ path, query });
        const data = answer(path);
        if (data instanceof Error) throw data;
        return { data: data as T, fetchedAt: new Date().toISOString() };
      },
    },
  };
}

const PNL = { data: { attributes: { total_realized_pnl_usd: "25000", total_unrealized_pnl_usd: "10", total_tokens: 3, token_stats: [] } } };
const BALANCES = { data: { attributes: { total_value_usd: "5000", balances: [] } } };
const TRADES = { data: [] };

function lookupAnswers(path: string): unknown {
  if (path.endsWith("/pnl")) return PNL;
  if (path.endsWith("/balances")) return BALANCES;
  return TRADES;
}

function whaleTrade(id: string, wallet: string, volumeUsd: number, at: number): WhaleTrade {
  return { id: `${MINT}:${id}`, txHash: id.repeat(88).slice(0, 88), wallet, side: "buy", volumeUsd, tokenAmount: null, priceUsd: null, poolAddress: null, dex: null, at };
}

async function seed(now: number) {
  const token: WhalePick = { mint: MINT, slug: "bonk", symbol: "BONK", name: "Bonk", image: null, volume24h: 1e8 };
  await syncWhaleTokens(client(), [token], now);
  await saveWhaleTrades(client(), MINT, [whaleTrade("A", WALLET, 150_000, now - 60_000), whaleTrade("B", OTHER, 20_000, now - 120_000)], now);
  await saveTopTraders(
    client(),
    MINT,
    [{ wallet: WALLET, realizedPnl: 120_000, unrealizedPnl: 5_000, buyUsd: 300_000, sellUsd: 420_000, buys: 12, sells: 9, name: null, label: null, type: null }],
    now,
  );
  await saveTopHolders(client(), MINT, [{ wallet: OTHER, rank: 1, percentage: 3.5, valueUsd: 900_000, label: null }], now);
}

beforeEach(async () => {
  const fresh = createClient({ url: ":memory:" });
  await migrate(fresh);
  state.client = fresh;
  state.dbFails = false;
  state.active = "coingecko";
  state.coingecko = null;
});

afterEach(() => client().close());

describe("GET /api/whales/wallets", () => {
  it("ranks wallets by whale trading and by profit, with labels and token names", async () => {
    await seed(Date.now());
    const response = await getBoard(get("/api/whales/wallets?source=coingecko"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("s-maxage=60");
    const board = (await response.json()) as WalletBoardAnswer;
    expect(board.liveOnly).toBe(false);
    expect(board.active.map((row) => row.wallet)).toEqual([WALLET, OTHER]);
    expect(board.smart.map((row) => [row.wallet, row.realizedPnl, row.profitMints])).toEqual([[WALLET, 120_000, [MINT]]]);
    expect(board.labels[WALLET]?.map((label) => label.kind)).toContain("smart");
    expect(board.tokens.map((token) => token.symbol)).toEqual(["BONK"]);
  });

  it("refuses unknown parameters and a source the cookie does not match, and serves nothing simulated", async () => {
    expect((await getBoard(get("/api/whales/wallets?source=coingecko&x=1"))).status).toBe(400);
    expect((await getBoard(get("/api/whales/wallets?source=mock"))).status).toBe(409);
    state.active = "mock";
    expect(await (await getBoard(get("/api/whales/wallets?source=mock"))).json()).toEqual({ liveOnly: true, active: [], smart: [], labels: {}, tokens: [] });
  });

  it("answers 503 when the database is unavailable", async () => {
    state.dbFails = true;
    expect((await getBoard(get("/api/whales/wallets?source=coingecko"))).status).toBe(503);
  });
});

describe("GET /api/whales/token/{mint}", () => {
  it("gives a followed token's lists and the labels of its whale wallets", async () => {
    await seed(Date.now());
    const response = await getToken(get(`/api/whales/token/${MINT}?source=coingecko`), params({ mint: MINT }));
    expect(response.status).toBe(200);
    const answer = (await response.json()) as TokenWhaleAnswer;
    expect(answer.followed).toBe(true);
    expect(answer.traders.map((row) => row.wallet)).toEqual([WALLET]);
    expect(answer.holders.map((row) => [row.wallet, row.percentage])).toEqual([[OTHER, 3.5]]);
    expect(Object.keys(answer.labels).sort()).toEqual([OTHER, WALLET].sort());
  });

  it("answers an unfollowed token without lists, and refuses what is not a mint", async () => {
    const answer = (await (await getToken(get(`/api/whales/token/${MINT}?source=coingecko`), params({ mint: MINT }))).json()) as TokenWhaleAnswer;
    expect(answer).toEqual({ liveOnly: false, followed: false, traders: [], holders: [], labels: {} });
    expect((await getToken(get("/api/whales/token/bonk?source=coingecko"), params({ mint: "bonk" }))).status).toBe(400);
  });
});

describe("GET /api/whales/wallet/{address}", () => {
  it("gives the stored profile without any upstream call", async () => {
    await seed(Date.now());
    const fake = fakeCoinGecko(lookupAnswers);
    state.coingecko = fake.client;
    const response = await getWallet(get(`/api/whales/wallet/${WALLET}?source=coingecko`), params({ address: WALLET }));
    expect(response.status).toBe(200);
    const answer = (await response.json()) as WalletProfileAnswer;
    expect(answer.profile?.trades.map((trade) => trade.volumeUsd)).toEqual([150_000]);
    expect(answer.profile?.traders.map((row) => row.realizedPnl)).toEqual([120_000]);
    expect(answer.lookup).toBeNull();
    expect(fake.calls).toEqual([]);
  });

  it("refuses what is not an address and unknown parameters", async () => {
    expect((await getWallet(get("/api/whales/wallet/abc?source=coingecko"), params({ address: "abc" }))).status).toBe(400);
    expect((await getWallet(get(`/api/whales/wallet/${WALLET}?source=coingecko&full=1`), params({ address: WALLET }))).status).toBe(400);
  });
});

describe("POST /api/whales/wallet/{address}", () => {
  it("looks a wallet up once, then reuses the stored lookup without new calls", async () => {
    const fake = fakeCoinGecko(lookupAnswers);
    state.coingecko = fake.client;
    const first = await postWallet(post(`/api/whales/wallet/${WALLET}`, { source: "coingecko" }), params({ address: WALLET }));
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const answer = (await first.json()) as WalletLookupAnswer;
    expect(answer).toMatchObject({ reused: false, missing: [], lookup: { realizedPnl: 25_000, totalValueUsd: 5_000 } });
    expect(fake.calls.map((call) => call.path)).toEqual([
      `/onchain/wallets/${WALLET}/pnl`,
      `/onchain/wallets/${WALLET}/balances`,
      `/onchain/networks/solana/wallets/${WALLET}/trades`,
    ]);
    expect(fake.calls[0].query).toMatchObject({ networks: "solana" });
    expect(await whaleCreditsUsed(client(), Date.now())).toMatchObject({ wallet: 3 });

    const again = (await (await postWallet(post(`/api/whales/wallet/${WALLET}`, { source: "coingecko" }), params({ address: WALLET }))).json()) as WalletLookupAnswer;
    expect(again.reused).toBe(true);
    expect(fake.calls).toHaveLength(3);
    // The page's GET now carries it too.
    const profile = (await (await getWallet(get(`/api/whales/wallet/${WALLET}?source=coingecko`), params({ address: WALLET }))).json()) as WalletProfileAnswer;
    expect(profile.lookup?.realizedPnl).toBe(25_000);
  });

  it("refuses other origins, simulated data, a changed source and a missing key", async () => {
    state.coingecko = fakeCoinGecko(lookupAnswers).client;
    const crossSite = await postWallet(post(`/api/whales/wallet/${WALLET}`, { source: "coingecko" }, nextIp(), { origin: "https://evil.example" }), params({ address: WALLET }));
    expect(crossSite.status).toBe(403);
    expect((await postWallet(post(`/api/whales/wallet/${WALLET}`, { source: "other" }), params({ address: WALLET }))).status).toBe(400);
    expect((await postWallet(post(`/api/whales/wallet/${WALLET}`, { source: "mock" }), params({ address: WALLET }))).status).toBe(409);
    state.active = "mock";
    expect((await postWallet(post(`/api/whales/wallet/${WALLET}`, { source: "mock" }), params({ address: WALLET }))).status).toBe(400);
    state.active = "coingecko";
    state.coingecko = null;
    expect((await postWallet(post(`/api/whales/wallet/${WALLET}`, { source: "coingecko" }), params({ address: WALLET }))).status).toBe(503);
  });

  it(`allows ${LOOKUPS_PER_HOUR} new lookups an hour per network`, async () => {
    state.coingecko = fakeCoinGecko(lookupAnswers).client;
    const ip = "203.0.113.77";
    const wallet = (index: number) => `${"ABCDEFGHJKLMN"[index]}${"9".repeat(43)}`;
    for (let index = 0; index < LOOKUPS_PER_HOUR; index += 1) {
      const response = await postWallet(post(`/api/whales/wallet/${wallet(index)}`, { source: "coingecko" }, ip), params({ address: wallet(index) }));
      expect(response.status, String(index)).toBe(200);
    }
    const blocked = await postWallet(post(`/api/whales/wallet/${wallet(LOOKUPS_PER_HOUR)}`, { source: "coingecko" }, ip), params({ address: wallet(LOOKUPS_PER_HOUR) }));
    expect(blocked.status).toBe(429);
    // A stored lookup is still served: it costs nothing.
    expect((await postWallet(post(`/api/whales/wallet/${wallet(0)}`, { source: "coingecko" }, ip), params({ address: wallet(0) }))).status).toBe(200);
  });
});

describe("runWalletLookup", () => {
  it("stops at the daily cap and gives the credits it could not use back", async () => {
    const now = Date.now();
    await takeWhaleCredits(client(), "wallet", 449, now);
    const fake = fakeCoinGecko(lookupAnswers);
    const outcome = await runWalletLookup(client(), fake.client, WALLET, now);
    expect(outcome).toMatchObject({ ok: false, status: 429 });
    expect(fake.calls).toEqual([]);
    expect(await whaleCreditsUsed(client(), now)).toMatchObject({ wallet: 449 });
  });

  it("shows a partial lookup once without storing it, and fails when nothing came back", async () => {
    const now = Date.now();
    const partial = fakeCoinGecko((path) => (path.endsWith("/balances") ? new CoinGeckoError("timeout", "slow") : lookupAnswers(path)));
    const outcome = await runWalletLookup(client(), partial.client, WALLET, now);
    expect(outcome).toMatchObject({ ok: true, answer: { missing: ["balances"], reused: false, lookup: { realizedPnl: 25_000, totalValueUsd: null } } });
    // Not stored: the next lookup asks again.
    const again = fakeCoinGecko(lookupAnswers);
    expect(await runWalletLookup(client(), again.client, WALLET, now)).toMatchObject({ ok: true, answer: { missing: [], reused: false } });
    expect(again.calls).toHaveLength(3);

    const refused = fakeCoinGecko(() => new CoinGeckoError("plan_restricted", "no"));
    expect(await runWalletLookup(client(), refused.client, OTHER, now)).toEqual({ ok: false, status: 503, error: "Wallet lookups are not available right now." });
  });
});
