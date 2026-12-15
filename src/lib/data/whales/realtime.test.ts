import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DexScreenerClient } from "@/lib/data/dexscreener/client";
import { HeliusError, type HeliusClient, type HeliusWebhook, type WebhookConfig } from "@/lib/data/helius/client";
import {
  deliverySecret,
  EVENTS_KIND,
  processRealtimeDelivery,
  realtimeConfig,
  realtimeEventsToday,
  resetRealtimeMemo,
  runRealtimeSync,
} from "@/lib/data/whales/realtime";
import { readWhaleFeed, saveWhaleTrades } from "@/lib/data/whales/store";
import { readWalletBoard, readWalletProfile } from "@/lib/data/whales/wallets";
import { budgetDay } from "@/lib/data/whales/budget";
import { migrate } from "@/lib/db/schema";
import {
  REALTIME_EDIT_SPACING_MS,
  REALTIME_EDITS_PER_DAY,
  REALTIME_FALLBACK_TYPES,
  REALTIME_SITE_DAY_EVENTS,
  REALTIME_TYPES,
  REALTIME_WALLET_DAY_EVENTS,
} from "@/lib/whale-realtime";
import { WHALE_MIN_USD } from "@/lib/whales";

/** In-memory database, fake Helius and DexScreener clients; never a real call. */

const NOW = Date.UTC(2026, 11, 16, 12);
const MINUTE = 60_000;
const ENV = { HELIUS_API_KEY: "test-key-123456", SITE_URL: "https://scout.example", VERCEL_ENV: "production" };
const URL_ = "https://scout.example/api/webhooks/helius";
const WALLET = "9PCDsj7fVSF2Q8GEuDzfEqGRCUZqB5DpbDQ2VS9XnyG4";
const OTHER = "HKkLx3p4w4i6hTcF1W6v8nWmZo8r4eW2u4PqJ1yybR6R";
const THIRD = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const WSOL = "So11111111111111111111111111111111111111112";
const TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SIG = `4${"5".repeat(87)}`;

let db: Client;

beforeEach(async () => {
  db = createClient({ url: ":memory:" });
  await migrate(db);
  resetRealtimeMemo();
});

afterEach(() => db.close());

interface FakeHelius extends HeliusClient {
  calls: Array<{ op: string; id?: string; config?: WebhookConfig }>;
  existing: HeliusWebhook[];
  fail: HeliusError | null;
}

function fakeHelius(): FakeHelius {
  const fake: FakeHelius = {
    calls: [],
    existing: [],
    fail: null,
    async list() {
      fake.calls.push({ op: "list" });
      if (fake.fail) throw fake.fail;
      return fake.existing;
    },
    async create(config) {
      fake.calls.push({ op: "create", config });
      if (fake.fail) throw fake.fail;
      return { webhookID: "hook-1", webhookURL: config.webhookURL, accountAddresses: config.accountAddresses };
    },
    async update(id, config) {
      fake.calls.push({ op: "update", id, config });
      if (fake.fail) throw fake.fail;
      return { webhookID: id, webhookURL: config.webhookURL, accountAddresses: config.accountAddresses };
    },
    async remove(id) {
      fake.calls.push({ op: "delete", id });
      if (fake.fail) throw fake.fail;
    },
  };
  return fake;
}

function sync(helius: FakeHelius, follows: string[][], now = NOW, env: Record<string, string> = ENV) {
  return runRealtimeSync(db, now, { helius, follows: async () => follows, env });
}

describe("realtimeConfig", () => {
  it("is on only with a key, the site address and the production deploy (or HELIUS_WEBHOOKS=on)", () => {
    expect(realtimeConfig(ENV)).toEqual({ apiKey: ENV.HELIUS_API_KEY, url: URL_ });
    expect(realtimeConfig({ ...ENV, HELIUS_API_KEY: "" })).toBeNull();
    expect(realtimeConfig({ ...ENV, HELIUS_API_KEY: "bad key with spaces" })).toBeNull();
    expect(realtimeConfig({ ...ENV, SITE_URL: "" })).toBeNull();
    expect(realtimeConfig({ ...ENV, VERCEL_ENV: "preview" })).toBeNull();
    expect(realtimeConfig({ ...ENV, VERCEL_ENV: "", HELIUS_WEBHOOKS: "on" })).not.toBeNull();
  });
});

describe("runRealtimeSync", () => {
  it("does nothing while off", async () => {
    const helius = fakeHelius();
    expect((await sync(helius, [[WALLET]], NOW, { ...ENV, HELIUS_API_KEY: "" })).skipped).toBe("off");
    expect(helius.calls).toEqual([]);
  });

  it("creates one webhook for the followed wallets and calls again only when the list changes", async () => {
    const helius = fakeHelius();
    const first = await sync(helius, [[WALLET, OTHER], [OTHER]]);
    expect(first).toMatchObject({ wallets: 2, action: "created", error: null });
    expect(helius.calls.map((call) => call.op)).toEqual(["list", "create"]);
    const config = helius.calls[1].config!;
    expect(config.webhookURL).toBe(URL_);
    expect(config.webhookType).toBe("enhanced");
    expect(config.transactionTypes).toEqual([...REALTIME_TYPES]);
    expect(config.accountAddresses).toEqual([OTHER, WALLET].sort());
    expect(config.authHeader.length).toBeGreaterThanOrEqual(32);
    expect(await deliverySecret(db, NOW)).toBe(config.authHeader);
    const rows = await db.execute("SELECT wallet, users FROM whale_realtime ORDER BY users DESC");
    expect(rows.rows.map((row) => [row.wallet, row.users])).toEqual([
      [OTHER, 2],
      [WALLET, 1],
    ]);

    // Same list: no call.
    expect((await sync(helius, [[OTHER, WALLET]], NOW + REALTIME_EDIT_SPACING_MS)).action).toBe("none");
    expect(helius.calls).toHaveLength(2);

    // A new wallet within the spacing waits, then updates the same webhook with the whole list.
    expect((await sync(helius, [[WALLET, OTHER, THIRD]], NOW + MINUTE)).action).toBe("waiting");
    const later = await sync(helius, [[WALLET, OTHER, THIRD]], NOW + REALTIME_EDIT_SPACING_MS);
    expect(later.action).toBe("updated");
    expect(helius.calls[2]).toMatchObject({ op: "update", id: "hook-1" });
    expect(helius.calls[2].config?.accountAddresses).toEqual([OTHER, THIRD, WALLET].sort());
    expect(helius.calls[2].config?.authHeader).toBe(config.authHeader);

    // Nobody follows anything any more: the webhook goes.
    const gone = await sync(helius, [], NOW + 2 * REALTIME_EDIT_SPACING_MS);
    expect(gone.action).toBe("deleted");
    expect(helius.calls[3]).toEqual({ op: "delete", id: "hook-1" });
    expect((await db.execute("SELECT COUNT(*) AS n FROM whale_realtime")).rows[0].n).toBe(0);
  });

  it("adopts a webhook it made before instead of adding a second", async () => {
    const helius = fakeHelius();
    helius.existing = [
      { webhookID: "someone-else", webhookURL: "https://other.example/hook", accountAddresses: [] },
      { webhookID: "old-hook", webhookURL: URL_, accountAddresses: [] },
    ];
    expect((await sync(helius, [[WALLET]])).action).toBe("updated");
    expect(helius.calls.map((call) => [call.op, call.id])).toEqual([
      ["list", undefined],
      ["update", "old-hook"],
    ]);
  });

  it("switches to the smaller type list after Helius refuses one, and makes a new webhook after it vanished", async () => {
    const helius = fakeHelius();
    helius.fail = new HeliusError("bad_request", "refused", 400);
    expect((await sync(helius, [[WALLET]])).error).toBe("bad_request");
    helius.fail = null;
    await sync(helius, [[WALLET]], NOW + REALTIME_EDIT_SPACING_MS);
    expect(helius.calls.at(-1)).toMatchObject({ op: "create" });
    expect(helius.calls.at(-1)?.config?.transactionTypes).toEqual([...REALTIME_FALLBACK_TYPES]);

    helius.fail = new HeliusError("not_found", "gone", 404);
    expect((await sync(helius, [[WALLET, OTHER]], NOW + 2 * REALTIME_EDIT_SPACING_MS)).error).toBe("not_found");
    helius.fail = null;
    expect((await sync(helius, [[WALLET, OTHER]], NOW + 3 * REALTIME_EDIT_SPACING_MS)).action).toBe("created");
  });

  it("calls Helius at most the daily number of times", async () => {
    const helius = fakeHelius();
    let at = NOW - 11 * 60 * MINUTE; // early in the UTC day
    for (let index = 0; index < REALTIME_EDITS_PER_DAY + 3; index += 1) {
      await sync(helius, [[index % 2 === 0 ? WALLET : OTHER]], at);
      at += REALTIME_EDIT_SPACING_MS;
    }
    expect(helius.calls.filter((call) => call.op !== "list")).toHaveLength(REALTIME_EDITS_PER_DAY);
  });

  it("leaves out a wallet with too many deliveries today, and removes the webhook past the site's daily limit", async () => {
    const helius = fakeHelius();
    await sync(helius, [[WALLET, OTHER]]);
    await db.execute({ sql: "UPDATE whale_realtime SET events_day = ?, events = ? WHERE wallet = ?", args: [budgetDay(NOW), REALTIME_WALLET_DAY_EVENTS + 1, WALLET] });
    const muted = await sync(helius, [[WALLET, OTHER]], NOW + REALTIME_EDIT_SPACING_MS);
    expect(muted).toMatchObject({ wallets: 1, muted: 1, action: "updated" });
    expect(helius.calls.at(-1)?.config?.accountAddresses).toEqual([OTHER]);
    // The muted wallet stays in the table (still followed), so deliveries still count for it.
    const row = (await db.execute({ sql: "SELECT users, muted_until FROM whale_realtime WHERE wallet = ?", args: [WALLET] })).rows[0];
    expect(Number(row.users)).toBe(1);
    expect(Number(row.muted_until)).toBeGreaterThan(NOW);

    await db.execute({ sql: "INSERT INTO whale_budget (day, kind, used, last_grant) VALUES (?, ?, ?, 0)", args: [budgetDay(NOW), EVENTS_KIND, REALTIME_SITE_DAY_EVENTS] });
    const paused = await sync(helius, [[WALLET, OTHER]], NOW + 2 * REALTIME_EDIT_SPACING_MS);
    expect(paused).toMatchObject({ paused: true, wallets: 0, action: "deleted" });
  });

  it("lets one sync run at a time", async () => {
    await db.execute({ sql: "INSERT INTO app_secrets (name, value) VALUES ('helius_sync_lease', ?)", args: [String(NOW + MINUTE)] });
    expect((await sync(fakeHelius(), [[WALLET]])).skipped).toBe("busy");
  });
});

function dexAnswer(prices: Record<string, { price: number; symbol: string; liquidity: number }>): { client: DexScreenerClient; paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    client: {
      async get<T>(path: string) {
        paths.push(path);
        const data = Object.entries(prices).map(([mint, info]) => ({
          chainId: "solana",
          dexId: "raydium",
          baseToken: { address: mint, symbol: info.symbol, name: `${info.symbol} Token` },
          quoteToken: { symbol: "USDC" },
          priceUsd: String(info.price),
          liquidity: { usd: info.liquidity },
        }));
        return { data: data as T, fetchedAt: new Date(NOW).toISOString() };
      },
    },
  };
}

/** WALLET pays 100 SOL (plus the fee) for 1,000,000 TOKEN. */
function buyDelivery(signature = SIG) {
  return [
    {
      signature,
      timestamp: Math.floor((NOW - MINUTE) / 1_000),
      fee: 5_000,
      feePayer: WALLET,
      source: "JUPITER",
      type: "SWAP",
      accountData: [
        {
          account: WALLET,
          nativeBalanceChange: -100_000_005_000,
          tokenBalanceChanges: [{ userAccount: WALLET, tokenAccount: OTHER, mint: TOKEN, rawTokenAmount: { tokenAmount: "1000000000000", decimals: 6 } }],
        },
      ],
    },
  ];
}

describe("processRealtimeDelivery", () => {
  async function follow(wallet: string) {
    await db.execute({ sql: "INSERT INTO whale_realtime (wallet, users, synced_at) VALUES (?, 1, ?)", args: [wallet, NOW] });
  }

  it("counts the delivery, stores a followed wallet's whale trade once, names its token and runs the alerts", async () => {
    await follow(WALLET);
    const dex = dexAnswer({ [WSOL]: { price: 150, symbol: "SOL", liquidity: 5e7 }, [TOKEN]: { price: 0.0151, symbol: "BONK", liquidity: 2e6 } });
    let alertRuns = 0;
    const alerts = async () => {
      alertRuns += 1;
      return 2;
    };
    const summary = await processRealtimeDelivery(db, buyDelivery(), NOW, { dex: dex.client, alerts });
    expect(summary).toEqual({ txs: 1, matched: 1, trades: 1, saved: 1, alerts: 2 });
    expect(dex.paths).toEqual([`/tokens/v1/solana/${[TOKEN, WSOL].sort().join(",")}`]);
    const trade = (await db.execute("SELECT id, mint, wallet, side, volume_usd, dex, saved_at FROM whale_trades")).rows[0];
    expect(trade).toMatchObject({ id: `${TOKEN}:rt:${SIG}`, mint: TOKEN, wallet: WALLET, side: "buy", dex: "jupiter", saved_at: NOW });
    expect(Number(trade.volume_usd)).toBe(15_000);
    const token = (await db.execute({ sql: "SELECT slug, symbol, name, picked_at FROM whale_tokens WHERE mint = ?", args: [TOKEN] })).rows[0];
    expect(token).toMatchObject({ slug: TOKEN, symbol: "BONK", name: "BONK Token", picked_at: 0 });

    // Helius may deliver twice: counted again, stored and alerted once.
    expect(await processRealtimeDelivery(db, buyDelivery(), NOW + 1_000, { dex: dex.client, alerts })).toMatchObject({ saved: 0, alerts: 0 });
    expect(alertRuns).toBe(1);
    expect(await realtimeEventsToday(db, NOW)).toBe(2);
    const counted = (await db.execute({ sql: "SELECT events, events_day FROM whale_realtime WHERE wallet = ?", args: [WALLET] })).rows[0];
    expect(counted).toMatchObject({ events: 2, events_day: budgetDay(NOW) });
  });

  it("skips a trade the regular reads stored already, and wallets nobody follows", async () => {
    await follow(WALLET);
    const dex = dexAnswer({ [WSOL]: { price: 150, symbol: "SOL", liquidity: 5e7 } });
    await saveWhaleTrades(
      db,
      TOKEN,
      [{ id: `${TOKEN}:cg-1`, txHash: SIG, wallet: WALLET, side: "buy", volumeUsd: 15_100, tokenAmount: 1e6, priceUsd: 0.0151, poolAddress: null, dex: "raydium", at: NOW - MINUTE }],
      NOW - 30_000,
    );
    expect(await processRealtimeDelivery(db, buyDelivery(), NOW, { dex: dex.client })).toMatchObject({ trades: 1, saved: 0 });

    await db.execute("DELETE FROM whale_realtime");
    expect(await processRealtimeDelivery(db, buyDelivery(`3${"5".repeat(87)}`), NOW, { dex: dex.client })).toMatchObject({ txs: 1, matched: 0, saved: 0 });
    expect(await realtimeEventsToday(db, NOW)).toBe(2);
  });

  it("does not use a price from a thin pair", async () => {
    await follow(WALLET);
    const dex = dexAnswer({ [WSOL]: { price: 150, symbol: "SOL", liquidity: 1_000 } });
    expect(await processRealtimeDelivery(db, buyDelivery(), NOW, { dex: dex.client })).toMatchObject({ matched: 1, trades: 0 });
  });
});

describe("real-time rows in the store", () => {
  async function storeRealtimeTrade() {
    await db.execute({ sql: "INSERT INTO whale_realtime (wallet, users, synced_at) VALUES (?, 1, ?)", args: [WALLET, NOW] });
    const dex = dexAnswer({ [WSOL]: { price: 150, symbol: "SOL", liquidity: 5e7 } });
    await processRealtimeDelivery(db, buyDelivery(), NOW - 10 * MINUTE, { dex: dex.client });
  }

  it("are replaced by the regular read of the same trade, keeping when they were stored", async () => {
    await storeRealtimeTrade();
    const written = await saveWhaleTrades(
      db,
      TOKEN,
      [{ id: `${TOKEN}:cg-1`, txHash: SIG, wallet: WALLET, side: "buy", volumeUsd: 15_100, tokenAmount: 1e6, priceUsd: 0.0151, poolAddress: null, dex: "raydium", at: NOW - MINUTE }],
      NOW,
    );
    expect(written).toBe(1);
    const rows = (await db.execute("SELECT id, saved_at FROM whale_trades")).rows;
    expect(rows.map((row) => [row.id, Number(row.saved_at)])).toEqual([[`${TOKEN}:cg-1`, NOW - 10 * MINUTE]]);
  });

  it("stay out of the public feed and the leaderboards but show on the wallet's page", async () => {
    await storeRealtimeTrade();
    const feed = await readWhaleFeed(db, { min: WHALE_MIN_USD, side: "all", mint: null, limit: 100, smart: false }, NOW);
    expect(feed.trades).toEqual([]);
    expect(feed.flows).toEqual([]);
    expect((await readWalletBoard(db, NOW, 50)).active).toEqual([]);
    const profile = await readWalletProfile(db, WALLET, NOW);
    expect(profile.trades.map((trade) => trade.id)).toEqual([`${TOKEN}:rt:${SIG}`]);
    expect(profile.tokens.find((token) => token.mint === TOKEN)?.symbol).toBe(TOKEN.slice(0, 4));
  });
});
