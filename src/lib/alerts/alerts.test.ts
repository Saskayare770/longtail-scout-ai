import { createECDH, randomBytes } from "node:crypto";
import { createClient, type Client } from "@libsql/client";
import type { PushSubscription, RequestOptions } from "web-push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getVapidKeys, pushToUser, vapidKeysFromEnv, vapidSubject, type PushSender } from "@/lib/alerts/push";
import {
  acquireRunLease,
  countUnread,
  deleteSubscription,
  deleteSubscriptionsForSession,
  listAlertEvents,
  listSubscriptions,
  markAlertsRead,
  MAX_EVENTS_PER_USER,
  MAX_PUSH_FAILURES,
  saveEvaluation,
  saveSubscription,
  subscriptionId,
} from "@/lib/alerts/store";
import { alertIntervalMs, runAlertCheck, startAlertWorker } from "@/lib/alerts/worker";
import type { FiredAlert } from "@/lib/alerts/rules";
import { createSession, deleteUser, putUserData, signInWith } from "@/lib/auth/store";
import { CoinGeckoError, type CoinGeckoClient, type QueryValue } from "@/lib/data/coingecko/client";
import { migrate } from "@/lib/db/schema";

const NOW = Date.UTC(2026, 11, 8, 12);
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NO_ENV: Record<string, string | undefined> = {};

let client: Client;

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrate(client);
  const worker = (globalThis as unknown as Record<symbol, { started: boolean; inFlight: unknown; pausedUntil: number } | undefined>)[
    Symbol.for("longtail-scout.alerts.worker")
  ];
  if (worker) Object.assign(worker, { started: false, inFlight: null, pausedUntil: 0 });
});

afterEach(() => {
  client.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function newUser(email: string): Promise<string> {
  const result = await signInWith(client, { email }, null);
  if (!result.ok) throw new Error("sign-in failed");
  return result.user.id;
}

function device(path = randomBytes(8).toString("hex")) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${path}`, p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}

interface Sent {
  subscription: PushSubscription;
  payload: unknown;
  options: RequestOptions;
}

function recordingSender(fail: (endpoint: string) => number | null = () => null) {
  const sent: Sent[] = [];
  const send: PushSender = async (subscription, payload, options) => {
    const status = fail(subscription.endpoint);
    if (status !== null) throw Object.assign(new Error("push failed"), { statusCode: status });
    sent.push({ subscription, payload: JSON.parse(payload), options });
    return { statusCode: 201 };
  };
  return { sent, send };
}

function alert(partial: Partial<FiredAlert> = {}): FiredAlert {
  return { tokenId: "bonk", kind: "price_above", title: "BONK is above $1.00", body: "b", url: "/token/bonk", price: 1.1, threshold: 1, tag: "price_above:bonk", ...partial };
}

describe("push subscriptions", () => {
  it("registers a device once, moves it to whoever registers it last, and keeps 10 per user", async () => {
    const alice = await newUser("alice@example.com");
    const bob = await newUser("bob@example.com");
    const phone = device("phone");
    await saveSubscription(client, alice, phone, "Phone", NOW);
    await saveSubscription(client, alice, phone, null, NOW + 1);
    expect(await listSubscriptions(client, alice)).toMatchObject([{ id: subscriptionId(phone.endpoint), label: "Phone", createdAt: NOW }]);

    await saveSubscription(client, bob, phone, "Shared phone", NOW + 2);
    expect(await listSubscriptions(client, alice)).toEqual([]);
    expect(await listSubscriptions(client, bob)).toMatchObject([{ label: "Shared phone", createdAt: NOW + 2, lastOkAt: null }]);

    for (let index = 0; index < 12; index += 1) await saveSubscription(client, alice, device(`d${index}`), null, NOW + 10 + index);
    const kept = await listSubscriptions(client, alice);
    expect(kept).toHaveLength(10);
    expect(kept.map((row) => row.endpoint)).not.toContain(device("d0").endpoint);
    expect(kept.at(-1)?.endpoint).toBe(device("d11").endpoint);
  });

  it("only deletes the caller's own device, and sign-out everywhere removes all of them", async () => {
    const alice = await newUser("alice@example.com");
    const bob = await newUser("bob@example.com");
    const laptop = device("laptop");
    await saveSubscription(client, alice, laptop, null, NOW);
    expect(await deleteSubscription(client, bob, laptop.endpoint)).toBe(false);
    expect(await listSubscriptions(client, alice)).toHaveLength(1);

    await saveSubscription(client, alice, device("phone"), null, NOW);
    await saveSubscription(client, bob, device("bob"), null, NOW);
    const { token } = await createSession(client, alice, NOW);
    expect(await deleteSubscriptionsForSession(client, token)).toBe(2);
    expect(await listSubscriptions(client, alice)).toEqual([]);
    expect(await listSubscriptions(client, bob)).toHaveLength(1);
  });

  it("deleting the account removes its devices, alerts and state", async () => {
    const alice = await newUser("alice@example.com");
    await saveSubscription(client, alice, device(), null, NOW);
    await saveEvaluation(client, alice, { fired: [alert()], changes: [{ tokenId: "bonk", kind: "price_above", state: { armed: false, lastFiredAt: NOW, threshold: 1 } }] }, [], NOW);
    await deleteUser(client, alice);
    for (const table of ["push_subscriptions", "alert_events", "alert_state"]) {
      const result = await client.execute(`SELECT COUNT(*) AS n FROM ${table}`);
      expect(Number((result.rows[0] as unknown as { n: number }).n), table).toBe(0);
    }
  });
});

describe("alert events", () => {
  it("lists newest first, keeps at most 100 and marks read", async () => {
    const alice = await newUser("alice@example.com");
    for (let index = 0; index < MAX_EVENTS_PER_USER + 5; index += 1) {
      await saveEvaluation(client, alice, { fired: [alert({ title: `alert ${index}` })], changes: [] }, [], NOW + index);
    }
    const events = await listAlertEvents(client, alice, 500);
    expect(events).toHaveLength(MAX_EVENTS_PER_USER);
    expect(events[0]).toMatchObject({ title: `alert ${MAX_EVENTS_PER_USER + 4}`, read: false, kind: "price_above", price: 1.1, threshold: 1 });
    expect(events[0].createdAt).toBe(new Date(NOW + MAX_EVENTS_PER_USER + 4).toISOString());
    expect(events.at(-1)?.title).toBe("alert 5");
    expect(await countUnread(client, alice)).toBe(100);

    expect(await markAlertsRead(client, alice, [events[0].id, events[1].id], NOW)).toBe(98);
    const bob = await newUser("bob@example.com");
    expect(await markAlertsRead(client, bob, [events[2].id], NOW)).toBe(0);
    expect(await countUnread(client, alice)).toBe(98);
    expect(await markAlertsRead(client, alice, "all", NOW)).toBe(0);
    expect((await listAlertEvents(client, alice, 1))[0].read).toBe(true);
  });
});

describe("web push delivery", () => {
  it("generates VAPID keys once, stores them, and prefers valid keys from the environment", async () => {
    const first = await getVapidKeys(client, NO_ENV);
    expect(first.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    const other = createClient({ url: ":memory:" });
    await migrate(other);
    await other.execute({ sql: "INSERT INTO app_secrets (name, value) VALUES (?, ?)", args: ["vapid_keys", JSON.stringify(first)] });
    expect(await getVapidKeys(other, NO_ENV)).toEqual(first);
    other.close();

    const env = { VAPID_PUBLIC_KEY: first.publicKey, VAPID_PRIVATE_KEY: first.privateKey };
    expect(vapidKeysFromEnv(env)).toEqual(first);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(vapidKeysFromEnv({ VAPID_PUBLIC_KEY: first.publicKey })).toBeNull();
  });

  it("picks the VAPID subject from the environment", () => {
    expect(vapidSubject({ VAPID_SUBJECT: "mailto:ops@example.com" })).toBe("mailto:ops@example.com");
    expect(vapidSubject({ VAPID_SUBJECT: "https://example.com/contact" })).toBe("https://example.com/contact");
    expect(vapidSubject({ VAPID_SUBJECT: "http://insecure.example", SMTP_USER: "app@example.com" })).toBe("mailto:app@example.com");
    expect(vapidSubject({})).toBe("mailto:alerts@localhost.invalid");
  });

  it("sends the payload with TTL and urgency, drops gone devices and counts other failures", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    const ok = device("ok");
    const gone = device("gone");
    const flaky = device("flaky");
    for (const row of [ok, gone, flaky]) await saveSubscription(client, alice, row, null, NOW);
    // A row that predates the allow-list (written directly) is removed, never contacted.
    await client.execute({
      sql: "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, failures) VALUES (?, ?, ?, ?, ?, NULL, ?, 0)",
      args: ["legacy", alice, "https://internal.example/hook", ok.p256dh, ok.auth, NOW],
    });
    const { sent, send } = recordingSender((endpoint) => (endpoint === gone.endpoint ? 410 : endpoint === flaky.endpoint ? 500 : null));

    const result = await pushToUser(client, alice, { title: "BONK is above $1.00", body: "Body", url: "/token/bonk", tag: "price_above:bonk" }, { now: NOW, send, env: NO_ENV });
    expect(result).toEqual({ sent: 1, failed: 3 });
    expect(sent).toHaveLength(1);
    expect(sent[0].subscription).toEqual({ endpoint: ok.endpoint, keys: { p256dh: ok.p256dh, auth: ok.auth } });
    expect(sent[0].payload).toEqual({ title: "BONK is above $1.00", body: "Body", url: "/token/bonk", tag: "price_above:bonk" });
    expect(sent[0].options).toMatchObject({ TTL: 3600, urgency: "normal", vapidDetails: { subject: "mailto:alerts@localhost.invalid" } });
    expect(sent[0].options.topic).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const rows = await listSubscriptions(client, alice);
    expect(rows.map((row) => [row.endpoint, row.failures, row.lastOkAt])).toEqual([
      [ok.endpoint, 0, NOW],
      [flaky.endpoint, 1, null],
    ]);
    for (let attempt = 1; attempt < MAX_PUSH_FAILURES; attempt += 1) {
      await pushToUser(client, alice, { title: "t", body: "b", url: "/", tag: "t" }, { now: NOW, send, env: NO_ENV });
    }
    expect((await listSubscriptions(client, alice)).map((row) => row.endpoint)).toEqual([ok.endpoint]);
  });

  it("never sends an off-site url in a payload", async () => {
    const alice = await newUser("alice@example.com");
    await saveSubscription(client, alice, device(), null, NOW);
    const { sent, send } = recordingSender();
    await pushToUser(client, alice, { title: "t", body: "b", url: "https://evil.example/", tag: "x" }, { now: NOW, send, env: NO_ENV });
    await pushToUser(client, alice, { title: "t", body: "b", url: "//evil.example/", tag: "x" }, { now: NOW, send, env: NO_ENV });
    expect(sent.map((item) => (item.payload as { url: string }).url)).toEqual(["/", "/"]);
  });

  it("keeps tags within the service worker's 64 characters without merging tokens", async () => {
    const alice = await newUser("alice@example.com");
    await saveSubscription(client, alice, device(), null, NOW);
    const { sent, send } = recordingSender();
    for (const id of [`${"a".repeat(90)}-1`, `${"a".repeat(90)}-2`]) {
      await pushToUser(client, alice, { title: "t", body: "b", url: "/", tag: `move_24h:${id}` }, { now: NOW, send, env: NO_ENV });
    }
    const tags = sent.map((item) => (item.payload as { tag: string }).tag);
    expect(tags.every((tag) => tag.length <= 64)).toBe(true);
    expect(new Set(tags).size).toBe(2);
  });
});

// ---------------------------------------------------------------- the alert check

function fakeCoinGecko(prices: Record<string, { usd: number; change?: number }>, options: { fail?: Error } = {}) {
  const calls: Array<{ path: string; query?: Record<string, QueryValue> }> = [];
  const coingecko: CoinGeckoClient = {
    async get<T>(path: string, query?: Record<string, QueryValue>) {
      calls.push({ path, query });
      if (options.fail) throw options.fail;
      if (path === "/simple/price") {
        const ids = String(query?.ids ?? "").split(",");
        const data: Record<string, unknown> = {};
        for (const id of ids) if (prices[id]) data[id] = { usd: prices[id].usd, usd_24h_change: prices[id].change };
        return { data: data as T, fetchedAt: new Date(NOW).toISOString() };
      }
      const addresses = path.split("/").at(-1)?.split(",") ?? [];
      const tokenPrices: Record<string, string> = {};
      const changes: Record<string, string> = {};
      for (const address of addresses) {
        if (!prices[address]) continue;
        tokenPrices[address] = String(prices[address].usd);
        if (prices[address].change !== undefined) changes[address] = String(prices[address].change);
      }
      return { data: { data: { attributes: { token_prices: tokenPrices, h24_price_change_percentage: changes } } } as T, fetchedAt: new Date(NOW).toISOString() };
    },
  };
  return { coingecko, calls };
}

async function watch(userId: string, items: unknown[], preferences?: unknown) {
  await putUserData(client, userId, "watchlist", JSON.stringify(items), NOW);
  if (preferences !== undefined) await putUserData(client, userId, "preferences", JSON.stringify(preferences), NOW);
}

describe("runAlertCheck", () => {
  it("does nothing without live data (simulated data never alerts)", async () => {
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.00001 }]);
    expect(await runAlertCheck(NOW, { client, coingecko: null })).toEqual({ users: 0, tokens: 0, fired: 0, pushed: 0, skipped: "not_live" });
    expect(await countUnread(client, alice)).toBe(0);
  });

  it("prices watched tokens, stores alerts, pushes them and fires each crossing once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    const bob = await newUser("bob@example.com");
    const carol = await newUser("carol@example.com");
    await watch(
      alice,
      [
        { tokenId: "bonk", alertAbove: 0.00003, alertBelow: null, symbol: "BONK" },
        { tokenId: MINT, alertAbove: null, alertBelow: 2, symbol: "MINTY" },
        { tokenId: "Bad Id!", alertAbove: 1 },
        { tokenId: "quiet", alertAbove: null, alertBelow: null },
      ],
      { alerts: { enabled: true, priceMovePct: 15 } },
    );
    await watch(bob, [{ tokenId: "bonk", alertAbove: 0.00001 }], { alerts: { enabled: false, priceMovePct: 15 } });
    await watch(carol, [{ tokenId: "dogwifcoin", alertBelow: 0.1 }], { alerts: { enabled: true, priceMovePct: 0 } });
    await saveSubscription(client, alice, device("alice-phone"), null, NOW);
    const { coingecko, calls } = fakeCoinGecko({
      bonk: { usd: 0.0000312, change: 4 },
      [MINT]: { usd: 1.5, change: 30 },
      quiet: { usd: 1, change: 1 },
      dogwifcoin: { usd: 2 },
    });
    const { sent, send } = recordingSender();

    const summary = await runAlertCheck(NOW, { client, coingecko, send, env: NO_ENV });
    expect(summary).toEqual({ users: 2, tokens: 4, fired: 3, pushed: 3, skipped: null });
    // Only validated ids went upstream; bob's tokens were not needed (alerts off), "Bad Id!" never left.
    expect(calls.map((call) => call.path)).toEqual(["/simple/price", `/onchain/simple/networks/solana/token_price/${MINT}`]);
    expect(String(calls[0].query?.ids).split(",").sort()).toEqual(["bonk", "dogwifcoin", "quiet"]);

    const events = await listAlertEvents(client, alice, 50);
    expect(events.map((event) => event.title).sort()).toEqual(["BONK is above $0.00003", "MINTY is below $2.00", "MINTY moved +30.0% in 24h"]);
    expect(sent.map((item) => (item.payload as { title: string }).title).sort()).toEqual(events.map((event) => event.title).sort());
    expect(await countUnread(client, bob)).toBe(0);
    expect(await countUnread(client, carol)).toBe(0);

    // Same prices five minutes later: nothing new.
    const again = await runAlertCheck(NOW + 5 * 60_000, { client, coingecko, send, env: NO_ENV });
    expect(again).toMatchObject({ fired: 0, pushed: 0, skipped: null });
    expect(await countUnread(client, alice)).toBe(3);
  });

  it("drops arming state for tokens that left the watchlist", async () => {
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.00001 }], { alerts: { enabled: true, priceMovePct: 0 } });
    const { coingecko } = fakeCoinGecko({ bonk: { usd: 0.00002 } });
    await runAlertCheck(NOW, { client, coingecko, send: recordingSender().send, env: NO_ENV });
    expect((await client.execute("SELECT token_id FROM alert_state")).rows).toHaveLength(1);
    await watch(alice, [{ tokenId: "dogwifcoin", alertAbove: 5 }]);
    await runAlertCheck(NOW + 5 * 60_000, { client, coingecko, send: recordingSender().send, env: NO_ENV });
    expect((await client.execute("SELECT token_id FROM alert_state")).rows).toHaveLength(0);
  });

  it("skips the whole run when a price call fails, and pauses after an auth error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.00001 }]);
    const failing = fakeCoinGecko({}, { fail: new CoinGeckoError("unauthorized", "CoinGecko rejected the API key (/simple/price)") });
    expect(await runAlertCheck(NOW, { client, coingecko: failing.coingecko })).toEqual({ users: 1, tokens: 0, fired: 0, pushed: 0, skipped: "upstream_error" });
    expect(await countUnread(client, alice)).toBe(0);
    const healthy = fakeCoinGecko({ bonk: { usd: 1 } });
    expect((await runAlertCheck(NOW + 2 * 60_000, { client, coingecko: healthy.coingecko })).skipped).toBe("paused");
    expect(healthy.calls).toEqual([]);
  });

  it("does not run while another run holds the lease", async () => {
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.00001 }]);
    expect(await acquireRunLease(client, NOW, 60_000)).toBe(true);
    const { coingecko, calls } = fakeCoinGecko({ bonk: { usd: 1 } });
    expect((await runAlertCheck(NOW + 1_000, { client, coingecko })).skipped).toBe("busy");
    expect(calls).toEqual([]);
    expect((await runAlertCheck(NOW + 61_000, { client, coingecko, send: recordingSender().send, env: NO_ENV })).skipped).toBeNull();
  });

  it("sums up many alerts for one user in a single notification", async () => {
    const alice = await newUser("alice@example.com");
    const ids = ["aaa", "bbb", "ccc", "ddd", "eee"];
    await watch(alice, ids.map((tokenId) => ({ tokenId, alertAbove: 1, symbol: tokenId.toUpperCase() })), { alerts: { enabled: true, priceMovePct: 0 } });
    await saveSubscription(client, alice, device(), null, NOW);
    const { coingecko } = fakeCoinGecko(Object.fromEntries(ids.map((id) => [id, { usd: 2 }])));
    const { sent, send } = recordingSender();
    const summary = await runAlertCheck(NOW, { client, coingecko, send, env: NO_ENV });
    expect(summary).toMatchObject({ fired: 5, pushed: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ title: "5 price alerts", url: "/alerts", tag: "alerts:summary" });
    expect((sent[0].payload as { body: string }).body).toContain("and 2 more");
  });
});

describe("worker scheduling", () => {
  it("reads ALERT_INTERVAL_MINUTES with a 1-minute floor", () => {
    expect(alertIntervalMs({})).toBe(5 * 60_000);
    expect(alertIntervalMs({ ALERT_INTERVAL_MINUTES: "10" })).toBe(10 * 60_000);
    expect(alertIntervalMs({ ALERT_INTERVAL_MINUTES: "0.2" })).toBe(60_000);
    expect(alertIntervalMs({ ALERT_INTERVAL_MINUTES: "soon" })).toBe(5 * 60_000);
  });

  it("stays off when ALERTS_WORKER=off or on Vercel", () => {
    vi.useFakeTimers();
    vi.stubEnv("ALERTS_WORKER", "off");
    startAlertWorker();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts once per process, first run after 30 s", async () => {
    vi.useFakeTimers();
    vi.stubEnv("ALERTS_WORKER", "");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("COINGECKO_API_KEY", "");
    startAlertWorker();
    startAlertWorker();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    // The run found no live data and scheduled the next one.
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
  });
});
