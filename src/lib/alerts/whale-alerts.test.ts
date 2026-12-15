import { createECDH, randomBytes } from "node:crypto";
import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every run gets `client` explicitly; no app database is opened here.
vi.mock("@/lib/db/client", () => ({
  db: async () => {
    throw new Error("no app database in this test");
  },
}));

import { getVapidKeys, type PushSender } from "@/lib/alerts/push";
import { listAlertEvents, saveSubscription } from "@/lib/alerts/store";
import { loadWhaleAlertUsers, runWhaleAlerts } from "@/lib/alerts/whale-alerts";
import { ACCUMULATION_EVERY_MS } from "@/lib/alerts/whale-rules";
import { sha256Hex } from "@/lib/auth/crypto";
import { createSession, deleteUser, putUserData, signInWith } from "@/lib/auth/store";
import { runCleanup } from "@/lib/db/cleanup";
import { migrate } from "@/lib/db/schema";

/** In-memory database, invented trades and a recording push sender; never a real push service. */

const NOW = Date.UTC(2026, 11, 15, 12);
const MINUTE = 60_000;
const NO_ENV: Record<string, string | undefined> = {};
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const W1 = "9PCDdqnKsWzHvbbYgRjnyR9Jj1iE5pS9xh7LpRHnXnyG";
const W2 = "HKkLxw2aTnpQ8sUwD3fnBv6VYGqJxMcJ3K7dMeWbR6R";
const W3 = "3Bp9hYz4kSxQwTnVfGd8RcMjL2aEuN7tPqHvXyZ5mWk";

let client: Client;

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrate(client);
  await client.execute({
    sql: "INSERT INTO whale_tokens (mint, slug, symbol, name, image, volume_24h, picked_at) VALUES (?, 'bonk', 'BONK', 'Bonk', NULL, 1e7, ?), (?, ?, 'BEE', 'Bee', NULL, 1e6, ?)",
    args: [MINT, NOW, MINT_B, MINT_B, NOW],
  });
});

afterEach(() => {
  client.close();
  vi.restoreAllMocks();
});

async function newUser(email: string, preferences: unknown, watchlist: unknown = []): Promise<string> {
  const result = await signInWith(client, { email }, null);
  if (!result.ok) throw new Error("sign-in failed");
  const id = result.user.id;
  await putUserData(client, id, "preferences", JSON.stringify(preferences), NOW);
  await putUserData(client, id, "watchlist", JSON.stringify(watchlist), NOW);
  return id;
}

function prefs(whales: Record<string, unknown>, enabled = true) {
  return { alerts: { enabled, priceMovePct: 15, whales: { enabled: true, minUsd: 50_000, watchlist: true, accumulation: false, wallets: [], tokens: [], ...whales } } };
}

async function addDevice(userId: string) {
  const { token } = await createSession(client, userId, NOW);
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const row = { endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(8).toString("hex")}`, p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
  const key = (await getVapidKeys(client, NO_ENV)).publicKey;
  await saveSubscription(client, { userId, sessionId: sha256Hex(token), vapidKey: key }, row, null, NOW);
}

function recorder() {
  const sent: Array<{ endpoint: string; payload: { title: string; body: string; url: string; tag: string } }> = [];
  const send: PushSender = async (subscription, payload) => {
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
    return { statusCode: 201 };
  };
  return { sent, send };
}

let seq = 0;
async function saveTrade(mint: string, wallet: string | null, side: "buy" | "sell", volumeUsd: number, at: number, savedAt: number) {
  seq += 1;
  await client.execute({
    sql: `INSERT INTO whale_trades (id, mint, tx_hash, wallet, side, volume_usd, token_amount, price_usd, pool_address, dex, at, saved_at)
          VALUES (?, ?, ?, ?, ?, ?, NULL, 2, NULL, NULL, ?, ?)`,
    args: [`${mint}:tx${seq}`, mint, `tx${seq}`, wallet, side, volumeUsd, at, savedAt],
  });
}

describe("loadWhaleAlertUsers", () => {
  it("returns only existing accounts with whale alerts on, validated, with their watchlists", async () => {
    const alice = await newUser("alice@example.com", prefs({ wallets: [W1] }), [{ tokenId: "bonk" }]);
    await newUser("bob@example.com", prefs({ enabled: false, wallets: [W1] }));
    await newUser("carol@example.com", prefs({ wallets: [W1] }, false));
    const dave = await newUser("dave@example.com", prefs({ wallets: [W1] }));
    await client.execute({ sql: "UPDATE user_data SET json = '{not json' WHERE user_id = ? AND kind = 'preferences'", args: [dave] });
    const users = await loadWhaleAlertUsers(client);
    expect(users.map((user) => user.userId)).toEqual([alice]);
    expect([...users[0].watchIds]).toEqual(["bonk"]);
    expect([...users[0].settings.wallets]).toEqual([W1]);
  });
});

describe("runWhaleAlerts", () => {
  it("stores and pushes this run's matching trades once, starting from this run on first use", async () => {
    const alice = await newUser("alice@example.com", prefs({ wallets: [W1] }), [{ tokenId: "bonk" }]);
    const bob = await newUser("bob@example.com", prefs({ enabled: false }), [{ tokenId: "bonk" }]);
    await addDevice(alice);
    await addDevice(bob);
    // Saved by an earlier run, before whale alerts ran for the first time: never alerted.
    await saveTrade(MINT, W2, "buy", 90_000, NOW - 20 * MINUTE, NOW - 10 * MINUTE);
    await saveTrade(MINT, W2, "buy", 75_000, NOW - 5 * MINUTE, NOW); // watchlist token, over the minimum
    await saveTrade(MINT_B, W1, "sell", 12_000, NOW - 3 * MINUTE, NOW); // followed wallet
    await saveTrade(MINT_B, W2, "buy", 900_000, NOW - 3 * MINUTE, NOW); // not watched
    await saveTrade(MINT, W3, "buy", 20_000, NOW - 2 * MINUTE, NOW); // under the minimum

    const { sent, send } = recorder();
    expect(await runWhaleAlerts(client, NOW, { send, env: NO_ENV })).toEqual({ users: 1, trades: 4, fired: 2, pushed: 2 });
    const events = await listAlertEvents(client, alice, 10);
    expect(events.map((event) => [event.kind, event.title, event.url, event.direction])).toEqual(
      expect.arrayContaining([
        ["whale_wallet", "Followed wallet sold BEE · $12K", `/whales/wallet/${W1}`, "down"],
        ["whale_token", "Whale buy · $75K of BONK", "/token/bonk", "up"],
      ]),
    );
    expect(await listAlertEvents(client, bob, 10)).toEqual([]);
    expect(sent.map((item) => item.payload.tag).sort()).toEqual([`whale-wallet:${W1}`, `whale:${MINT}`]);

    // The next run sees only trades saved after this one.
    expect(await runWhaleAlerts(client, NOW + 5 * MINUTE, { send, env: NO_ENV })).toMatchObject({ trades: 0, fired: 0 });
    await saveTrade(MINT, W2, "sell", 60_000, NOW + 4 * MINUTE, NOW + 10 * MINUTE);
    expect(await runWhaleAlerts(client, NOW + 10 * MINUTE, { send, env: NO_ENV })).toMatchObject({ trades: 1, fired: 1, pushed: 1 });
    expect(sent).toHaveLength(3);
  });

  it("sums more than three alerts into one notification; every alert is in the list", async () => {
    const alice = await newUser("alice@example.com", prefs({ minUsd: 10_000 }), [{ tokenId: "bonk" }]);
    await addDevice(alice);
    for (let index = 0; index < 5; index += 1) await saveTrade(MINT, W2, "buy", 20_000 + index * 1_000, NOW - index * MINUTE, NOW);
    const { sent, send } = recorder();
    expect(await runWhaleAlerts(client, NOW, { send, env: NO_ENV })).toMatchObject({ fired: 5, pushed: 1 });
    expect(sent[0].payload).toMatchObject({ title: "5 whale alerts", url: "/alerts", tag: "whale:summary" });
    expect(await listAlertEvents(client, alice, 10)).toHaveLength(5);
  });

  it("fires accumulation once per token per 6 hours, and the state goes with the account", async () => {
    const alice = await newUser("alice@example.com", prefs({ accumulation: true, watchlist: false }));
    await saveTrade(MINT_B, W1, "buy", 60_000, NOW - 40 * MINUTE, NOW - 30 * MINUTE);
    await saveTrade(MINT_B, W2, "buy", 70_000, NOW - 20 * MINUTE, NOW - 15 * MINUTE);
    await runWhaleAlerts(client, NOW - MINUTE); // first use: sets the cursor
    await saveTrade(MINT_B, W3, "buy", 80_000, NOW - 5 * MINUTE, NOW);
    expect(await runWhaleAlerts(client, NOW, { env: NO_ENV })).toMatchObject({ fired: 1 });
    const [event] = await listAlertEvents(client, alice, 10);
    expect(event).toMatchObject({ kind: "whale_accumulation", title: "BEE: 3 wallets bought $50K+ within an hour", tokenId: MINT_B });

    await saveTrade(MINT_B, W1, "buy", 90_000, NOW + MINUTE, NOW + 5 * MINUTE);
    expect(await runWhaleAlerts(client, NOW + 5 * MINUTE, { env: NO_ENV })).toMatchObject({ fired: 0 });
    expect((await client.execute("SELECT COUNT(*) AS n FROM whale_alert_state")).rows[0].n).toBe(1);
    // Kept 7 days by the cleanup, and deleted with the account.
    expect((await runCleanup(client, NOW + ACCUMULATION_EVERY_MS)).whaleAlertState).toBe(0);
    await deleteUser(client, alice);
    expect((await client.execute("SELECT COUNT(*) AS n FROM whale_alert_state")).rows[0].n).toBe(0);
  });

  it("does nothing without accounts that want whale alerts, but still moves the cursor", async () => {
    await newUser("alice@example.com", prefs({ enabled: false }));
    await saveTrade(MINT, W2, "buy", 75_000, NOW - 5 * MINUTE, NOW);
    expect(await runWhaleAlerts(client, NOW)).toEqual({ users: 0, trades: 0, fired: 0, pushed: 0 });
    const cursor = await client.execute("SELECT value FROM app_secrets WHERE name = 'whale_alert_cursor'");
    expect(cursor.rows[0].value).toBe(String(NOW));
  });
});

describe("alert_events migration (schema version 6)", () => {
  it("rebuilds a table with the old kind check, keeping its rows and order, so whale alerts can be stored", async () => {
    const old = createClient({ url: ":memory:" });
    await old.execute("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, wallet TEXT UNIQUE, name TEXT, avatar BLOB, avatar_type TEXT, avatar_updated_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
    await old.execute(`CREATE TABLE alert_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('price_above', 'price_below', 'move_24h')),
      title TEXT NOT NULL, body TEXT NOT NULL, url TEXT NOT NULL, price REAL, threshold REAL,
      created_at INTEGER NOT NULL, read_at INTEGER, direction TEXT)`);
    await old.execute("CREATE INDEX alert_events_user ON alert_events(user_id, created_at)");
    await old.execute("INSERT INTO users (id, created_at, updated_at) VALUES ('u1', 1, 1)");
    for (const [id, kind] of [["e1", "price_above"], ["e2", "move_24h"], ["e3", "price_below"]]) {
      await old.execute({
        sql: "INSERT INTO alert_events (id, user_id, token_id, kind, title, body, url, created_at, read_at, direction) VALUES (?, 'u1', 'bonk', ?, ?, 'b', '/token/bonk', 5, NULL, 'up')",
        args: [id, kind, `title ${id}`],
      });
    }
    await expect(
      old.execute("INSERT INTO alert_events (id, user_id, token_id, kind, title, body, url, created_at) VALUES ('w0', 'u1', 'bonk', 'whale_token', 't', 'b', '/', 6)"),
    ).rejects.toThrow();

    expect(await migrate(old)).toBe(true);
    // Same rows, same order (newest rowid first among equal times).
    expect((await listAlertEvents(old, "u1", 10)).map((event) => event.id)).toEqual(["e3", "e2", "e1"]);
    await old.execute("INSERT INTO alert_events (id, user_id, token_id, kind, title, body, url, created_at, direction) VALUES ('w1', 'u1', 'bonk', 'whale_token', 't', 'b', '/', 6, 'up')");
    await expect(old.execute("INSERT INTO alert_events (id, user_id, token_id, kind, title, body, url, created_at) VALUES ('x1', 'u1', 'bonk', 'nonsense', 't', 'b', '/', 7)")).rejects.toThrow();
    const indexes = await old.execute("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'alert_events'");
    expect(indexes.rows.map((row) => row.name)).toContain("alert_events_user");
    // Current now: opening again costs one read and rebuilds nothing.
    expect(await migrate(old)).toBe(false);
    old.close();
  });
});
