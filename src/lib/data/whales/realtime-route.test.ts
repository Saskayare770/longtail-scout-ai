import { createClient, type Client } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown, dexCalls: 0 }));

vi.mock("@/lib/db/client", () => ({ db: async () => state.client }));

// No real DexScreener call: SOL is $150 on a deep pair.
vi.mock("@/lib/data/dexscreener/client", () => ({
  createDexScreenerClient: () => ({
    async get() {
      state.dexCalls += 1;
      return {
        data: [
          {
            chainId: "solana",
            baseToken: { address: "So11111111111111111111111111111111111111112", symbol: "SOL", name: "Wrapped SOL" },
            priceUsd: "150",
            liquidity: { usd: 5e7 },
          },
        ],
        fetchedAt: new Date().toISOString(),
      };
    },
  }),
}));

import { POST } from "@/app/api/webhooks/helius/route";
import { resetRealtimeMemo } from "@/lib/data/whales/realtime";
import { migrate } from "@/lib/db/schema";

/** In-memory database and invented deliveries; never a real Helius or DexScreener call. */

const SECRET = "s".repeat(43);
const WALLET = "9PCDsj7fVSF2Q8GEuDzfEqGRCUZqB5DpbDQ2VS9XnyG4";
const TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function delivery() {
  return [
    {
      signature: `4${"5".repeat(87)}`,
      timestamp: Math.floor(Date.now() / 1_000) - 30,
      fee: 5_000,
      feePayer: WALLET,
      source: "JUPITER",
      accountData: [
        {
          account: WALLET,
          nativeBalanceChange: -100_000_005_000,
          tokenBalanceChanges: [{ userAccount: WALLET, mint: TOKEN, rawTokenAmount: { tokenAmount: "1000000000000", decimals: 6 } }],
        },
      ],
    },
  ];
}

function post(body: string, headers: Record<string, string> = {}) {
  return new NextRequest("https://scout.example/api/webhooks/helius", {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), ...headers },
  });
}

async function settle(): Promise<void> {
  for (let index = 0; index < 50; index += 1) await new Promise((resolve) => setTimeout(resolve, 10));
}

beforeEach(async () => {
  const fresh = createClient({ url: ":memory:" });
  await migrate(fresh);
  await fresh.execute({ sql: "INSERT INTO app_secrets (name, value) VALUES ('helius_webhook_auth', ?)", args: [SECRET] });
  await fresh.execute({ sql: "INSERT INTO whale_realtime (wallet, users, synced_at) VALUES (?, 1, 0)", args: [WALLET] });
  state.client = fresh;
  state.dexCalls = 0;
  resetRealtimeMemo();
  vi.stubEnv("HELIUS_API_KEY", "test-key-123456");
  vi.stubEnv("SITE_URL", "https://scout.example");
  vi.stubEnv("HELIUS_WEBHOOKS", "on");
});

afterEach(() => {
  vi.unstubAllEnvs();
  (state.client as Client).close();
});

describe("POST /api/webhooks/helius", () => {
  it("is hidden while real-time trades are off", async () => {
    vi.stubEnv("HELIUS_API_KEY", "");
    expect((await POST(post("[]", { authorization: SECRET }))).status).toBe(404);
  });

  it("refuses a delivery without the secret (403: Helius does not retry it) and an oversized one", async () => {
    expect((await POST(post("[]"))).status).toBe(403);
    expect((await POST(post("[]", { authorization: "wrong" }))).status).toBe(403);
    expect((await POST(post("[]", { authorization: SECRET, "content-length": "999999999" }))).status).toBe(413);
  });

  it("answers at once and stores the followed wallet's trade after the answer", async () => {
    const response = await POST(post(JSON.stringify(delivery()), { authorization: SECRET }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    await settle();
    const client = state.client as Client;
    const trades = (await client.execute("SELECT id, side, volume_usd FROM whale_trades")).rows;
    expect(trades.map((row) => [row.id, row.side, Number(row.volume_usd)])).toEqual([[`${TOKEN}:rt:4${"5".repeat(87)}`, "buy", 15_000]]);
    expect(state.dexCalls).toBe(1);
    const events = (await client.execute("SELECT used FROM whale_budget WHERE kind = 'helius_events'")).rows[0];
    expect(Number(events.used)).toBe(1);
  });

  it("accepts a body that is not JSON without a retry", async () => {
    expect((await POST(post("{not json", { authorization: SECRET }))).status).toBe(200);
  });
});
