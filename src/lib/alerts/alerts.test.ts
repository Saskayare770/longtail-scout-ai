import { createECDH, createHash, randomBytes } from "node:crypto";
import { createClient, type Client } from "@libsql/client";
import type { PushSubscription, RequestOptions } from "web-push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The worker's own database is never opened here: every run gets `client` explicitly, and the
// in-process timer's cleanup must not create a local database file.
vi.mock("@/lib/db/client", () => ({
  db: async () => {
    throw new Error("no app database in this test");
  },
}));

import { getVapidKeys, newPushRun, projectUrl, pushFailureKind, pushManyToUser, pushToUser, vapidKeysFromEnv, vapidSubject, type PushSender } from "@/lib/alerts/push";
import { migrateAlerts } from "@/lib/alerts/schema";
import {
  acquireRunLease,
  countUnread,
  deleteSubscription,
  listAlertEvents,
  listSubscriptions,
  loadAlertUsers,
  markAlertsRead,
  MAX_EVENTS_PER_USER,
  MAX_PUSH_FAILURES,
  saveEvaluation,
  saveSubscription,
  subscriptionId,
} from "@/lib/alerts/store";
import {
  ACCOUNT_START_CUTOFF_MS,
  alertCoinGecko,
  alertIntervalMs,
  CRON_BUDGET_MS,
  inProcessWorkerAllowed,
  leaseSpacingMs,
  MAX_IDS_PER_USER,
  runAlertCheck,
  selectTokens,
  startAlertWorker,
  type AlertRunDeps,
} from "@/lib/alerts/worker";
import { planQuotes } from "@/lib/alerts/prices";
import type { AlertTarget, FiredAlert } from "@/lib/alerts/rules";
import { sha256Hex } from "@/lib/auth/crypto";
import { createSession, deleteAllSessions, deleteOtherSessions, deleteSession, deleteUser, putUserData, SESSION_TTL_MS, signInWith, userForSession } from "@/lib/auth/store";
import { CoinGeckoError, type CoinGeckoClient, type QueryValue, type RequestOptions as CoinGeckoRequestOptions } from "@/lib/data/coingecko/client";
import type { DexScreenerClient } from "@/lib/data/dexscreener/client";
import { runCleanup } from "@/lib/db/cleanup";
import { migrate } from "@/lib/db/schema";

const NOW = Date.UTC(2026, 11, 8, 12);
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const NO_ENV: Record<string, string | undefined> = {};
const ALL_KNOWN = () => true;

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

/** Signs in on a new "browser" (a session) and returns its token and stored session id. */
async function session(userId: string, at = NOW) {
  const { token } = await createSession(client, userId, at);
  return { token, sessionId: sha256Hex(token) };
}

/** Registers a device through a session (a new one unless given), with the server key in use. */
async function register(userId: string, row = device(), label: string | null = null, at = NOW, sessionId?: string, vapidKey?: string) {
  const id = sessionId ?? (await session(userId, at)).sessionId;
  const key = vapidKey ?? (await getVapidKeys(client, NO_ENV)).publicKey;
  return saveSubscription(client, { userId, sessionId: id, vapidKey: key }, row, label, at);
}

interface Sent {
  subscription: PushSubscription;
  payload: unknown;
  options: RequestOptions;
}

function recordingSender(fail: (endpoint: string) => number | Error | null = () => null) {
  const sent: Sent[] = [];
  const attempts: string[] = [];
  const send: PushSender = async (subscription, payload, options) => {
    attempts.push(subscription.endpoint);
    const outcome = fail(subscription.endpoint);
    if (outcome instanceof Error) throw outcome;
    if (outcome !== null) throw Object.assign(new Error("push failed"), { statusCode: outcome });
    sent.push({ subscription, payload: JSON.parse(payload), options });
    return { statusCode: 201 };
  };
  return { sent, send, attempts };
}

function alert(partial: Partial<FiredAlert> = {}): FiredAlert {
  return {
    tokenId: "bonk",
    kind: "price_above",
    title: "BONK is above $1.00",
    body: "b",
    url: "/token/bonk",
    price: 1.1,
    threshold: 1,
    direction: "up",
    tag: "price_above:bonk",
    ...partial,
  };
}

async function count(table: string): Promise<number> {
  const result = await client.execute(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number((result.rows[0] as unknown as { n: number }).n);
}

describe("push subscriptions", () => {
  it("registers a device once, moves it to whoever registers it last, and keeps 10 per user", async () => {
    const alice = await newUser("alice@example.com");
    const bob = await newUser("bob@example.com");
    const phone = device("phone");
    const aliceSession = await session(alice);
    expect(await register(alice, phone, "Phone", NOW, aliceSession.sessionId)).toBe(true);
    await register(alice, phone, null, NOW + 1, aliceSession.sessionId);
    expect(await listSubscriptions(client, alice)).toMatchObject([
      { id: subscriptionId(phone.endpoint), label: "Phone", createdAt: NOW, sessionId: aliceSession.sessionId },
    ]);

    await register(bob, phone, "Shared phone", NOW + 2);
    expect(await listSubscriptions(client, alice)).toEqual([]);
    expect(await listSubscriptions(client, bob)).toMatchObject([{ label: "Shared phone", createdAt: NOW + 2, lastOkAt: null }]);

    for (let index = 0; index < 12; index += 1) await register(alice, device(`d${index}`), null, NOW + 10 + index, aliceSession.sessionId);
    const kept = await listSubscriptions(client, alice);
    expect(kept).toHaveLength(10);
    expect(kept.map((row) => row.endpoint)).not.toContain(device("d0").endpoint);
    expect(kept.at(-1)?.endpoint).toBe(device("d11").endpoint);
  });

  it("keeps the failure count when a device re-registers, and resets it only when its keys change", async () => {
    const alice = await newUser("alice@example.com");
    const { sessionId } = await session(alice);
    const phone = device("phone");
    await register(alice, phone, null, NOW, sessionId);
    await client.execute({ sql: "UPDATE push_subscriptions SET failures = 3 WHERE id = ?", args: [subscriptionId(phone.endpoint)] });
    await register(alice, phone, null, NOW + 1, sessionId);
    expect((await listSubscriptions(client, alice))[0].failures).toBe(3);
    const newKeys = { ...device("phone"), endpoint: phone.endpoint };
    await register(alice, newKeys, null, NOW + 2, sessionId);
    expect((await listSubscriptions(client, alice))[0]).toMatchObject({ failures: 0, p256dh: newKeys.p256dh });
  });

  it("stores nothing for a session that has ended or belongs to someone else", async () => {
    const alice = await newUser("alice@example.com");
    const bob = await newUser("bob@example.com");
    const ended = await session(alice);
    await deleteSession(client, ended.token);
    expect(await register(alice, device(), null, NOW, ended.sessionId)).toBe(false);
    const bobs = await session(bob);
    expect(await register(alice, device(), null, NOW, bobs.sessionId)).toBe(false);
    const expired = await session(alice, NOW - SESSION_TTL_MS - 1);
    expect(await register(alice, device(), null, NOW, expired.sessionId)).toBe(false);
    expect(await count("push_subscriptions")).toBe(0);
  });

  it("removes a session's devices with it: sign-out, other sessions, everywhere, expiry and account deletion", async () => {
    const alice = await newUser("alice@example.com");
    const bob = await newUser("bob@example.com");
    const laptop = await session(alice);
    const phone = await session(alice);
    const tablet = await session(alice);
    await register(alice, device("laptop"), null, NOW, laptop.sessionId);
    await register(alice, device("phone"), null, NOW, phone.sessionId);
    await register(alice, device("tablet"), null, NOW, tablet.sessionId);
    await register(bob, device("bob"));
    const endpoints = async (userId: string) => (await listSubscriptions(client, userId)).map((row) => row.endpoint).sort();

    // Plain sign-out on the laptop: only the laptop stops.
    await deleteSession(client, laptop.token);
    expect(await endpoints(alice)).toEqual([device("phone").endpoint, device("tablet").endpoint].sort());
    // Removing a sign-in method from the phone ends the tablet's session and its device.
    await deleteOtherSessions(client, alice, phone.token);
    expect(await endpoints(alice)).toEqual([device("phone").endpoint]);
    // An expired session found at lookup goes with its device.
    const stale = await session(alice, NOW - SESSION_TTL_MS + 1_000);
    await register(alice, device("stale"), null, NOW - SESSION_TTL_MS + 2_000, stale.sessionId);
    expect(await userForSession(client, stale.token, NOW + 1_000)).toBeNull();
    expect(await endpoints(alice)).toEqual([device("phone").endpoint]);
    // Sign out everywhere: every device of the account, nobody else's.
    await deleteAllSessions(client, phone.token);
    expect(await endpoints(alice)).toEqual([]);
    expect(await endpoints(bob)).toHaveLength(1);
    await deleteUser(client, bob);
    expect(await count("push_subscriptions")).toBe(0);
  });

  it("only deletes the caller's own device", async () => {
    const alice = await newUser("alice@example.com");
    const bob = await newUser("bob@example.com");
    const laptop = device("laptop");
    await register(alice, laptop);
    expect(await deleteSubscription(client, bob, laptop.endpoint)).toBe(false);
    expect(await listSubscriptions(client, alice)).toHaveLength(1);
    expect(await deleteSubscription(client, alice, laptop.endpoint)).toBe(true);
  });

  it("deleting the account removes its devices, alerts and state", async () => {
    const alice = await newUser("alice@example.com");
    await register(alice);
    await saveEvaluation(client, alice, { fired: [alert()], changes: [{ tokenId: "bonk", kind: "price_above", state: { armed: false, lastFiredAt: NOW, threshold: 1 } }] }, [], NOW);
    await deleteUser(client, alice);
    for (const table of ["push_subscriptions", "alert_events", "alert_state", "sessions"]) expect(await count(table), table).toBe(0);
  });
});

describe("schema migration", () => {
  it("adds the session, key and direction columns once; the scheduled cleanup drops devices not bound to a session", async () => {
    const old = createClient({ url: ":memory:" });
    await old.execute("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, wallet TEXT UNIQUE, name TEXT, avatar BLOB, avatar_type TEXT, avatar_updated_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
    await old.execute(`CREATE TABLE push_subscriptions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      label TEXT, created_at INTEGER NOT NULL, last_ok_at INTEGER, failures INTEGER NOT NULL DEFAULT 0)`);
    await old.execute(`CREATE TABLE alert_events (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      url TEXT NOT NULL, price REAL, threshold REAL, created_at INTEGER NOT NULL, read_at INTEGER)`);
    await old.execute("INSERT INTO users (id, created_at, updated_at) VALUES ('u1', 1, 1)");
    await old.execute("INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES ('s1', 'u1', 'https://fcm.googleapis.com/fcm/send/x', 'k', 'a', 1)");
    await old.execute(
      "INSERT INTO alert_events (id, user_id, token_id, kind, title, body, url, created_at) VALUES ('e1', 'u1', 'bonk', 'move_24h', 'BONK moved −12.0% in 24h', 'b', '/token/bonk', 1)",
    );

    expect(await migrate(old)).toBe(true);
    await migrateAlerts(old);
    expect(await migrate(old)).toBe(false);
    const columns = async (table: string) => (await old.execute(`PRAGMA table_info(${table})`)).rows.map((row) => String(row.name));
    expect(await columns("push_subscriptions")).toEqual(expect.arrayContaining(["session_id", "vapid_key"]));
    expect(await columns("alert_events")).toContain("direction");
    // Opening no longer scans for unbound devices; the cleanup does, bounded.
    expect((await old.execute("SELECT COUNT(*) AS n FROM push_subscriptions")).rows[0].n).toBe(1);
    expect((await runCleanup(old, NOW)).devices).toBe(1);
    expect((await old.execute("SELECT COUNT(*) AS n FROM push_subscriptions")).rows[0].n).toBe(0);
    // Old rows keep working; the direction is derived from the stored kind and title.
    expect((await listAlertEvents(old, "u1", 10)).map((event) => event.direction)).toEqual(["down"]);
    old.close();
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
    expect(events[0]).toMatchObject({ title: `alert ${MAX_EVENTS_PER_USER + 4}`, read: false, kind: "price_above", price: 1.1, threshold: 1, direction: "up" });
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

  it("stores the direction of each alert, and derives it for rows written before the column", async () => {
    const alice = await newUser("alice@example.com");
    await saveEvaluation(
      client,
      alice,
      {
        fired: [
          alert({ kind: "price_below", direction: "down", title: "below" }),
          alert({ kind: "move_24h", direction: "down", title: "BONK moved −16.0% in 24h" }),
          alert({ kind: "move_24h", direction: "up", title: "BONK moved +16.0% in 24h" }),
        ],
        changes: [],
      },
      [],
      NOW,
    );
    expect((await listAlertEvents(client, alice, 10)).map((event) => [event.kind, event.direction]).sort()).toEqual([
      ["move_24h", "down"],
      ["move_24h", "up"],
      ["price_below", "down"],
    ]);
    await client.execute("UPDATE alert_events SET direction = NULL");
    expect((await listAlertEvents(client, alice, 10)).map((event) => [event.title, event.direction]).sort()).toEqual([
      ["BONK moved +16.0% in 24h", "up"],
      ["BONK moved −16.0% in 24h", "down"],
      ["below", "down"],
    ]);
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

  it("picks the VAPID subject without ever using the sign-in mailbox", () => {
    expect(vapidSubject({ VAPID_SUBJECT: "mailto:ops@example.com" })).toBe("mailto:ops@example.com");
    expect(vapidSubject({ VAPID_SUBJECT: "https://example.com/contact" })).toBe("https://example.com/contact");
    expect(vapidSubject({ SITE_URL: "https://longtail.example/path" })).toBe("https://longtail.example");
    const project = projectUrl();
    expect(project).toMatch(/^https:\/\/[^#\s]+$/);
    for (const env of [{ VAPID_SUBJECT: "http://insecure.example", SMTP_USER: "app@example.com" }, { SITE_URL: "http://localhost:3000", SMTP_USER: "app@example.com" }, {}]) {
      expect(vapidSubject(env)).toBe(project);
    }
    expect(vapidSubject({}, null)).toBe("mailto:alerts@localhost.invalid");
    expect(projectUrl({ repository: { url: "git+https://example.com/owner/repo.git" } })).toBe("https://example.com/owner/repo");
    expect(projectUrl({ homepage: "http://example.com", repository: "ssh://git@example.com/x" })).toBeNull();
  });

  it("classifies push-service answers: gone, refused (counted) or transient (never counted)", () => {
    const status = (statusCode: number) => Object.assign(new Error("x"), { statusCode });
    expect([404, 410].map((code) => pushFailureKind(status(code)))).toEqual(["gone", "gone"]);
    expect([400, 401, 403, 413].map((code) => pushFailureKind(status(code)))).toEqual(["refused", "refused", "refused", "refused"]);
    expect([429, 500, 503].map((code) => pushFailureKind(status(code)))).toEqual(["transient", "transient", "transient"]);
    expect(pushFailureKind(new Error("ECONNRESET"))).toBe("transient");
  });

  it("sends with TTL, urgency and a keyed topic; drops gone devices and counts only permanent refusals", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    const rows = { ok: device("ok"), gone: device("gone"), refused: device("refused"), down: device("down"), busy: device("busy"), offline: device("offline") };
    const { sessionId } = await session(alice);
    for (const row of Object.values(rows)) await register(alice, row, null, NOW, sessionId);
    // A row that predates the allow-list (written directly) is removed, never contacted.
    const keys = await getVapidKeys(client, NO_ENV);
    await client.execute({
      sql: "INSERT INTO push_subscriptions (id, user_id, session_id, vapid_key, endpoint, p256dh, auth, label, created_at, failures) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, 0)",
      args: ["legacy", alice, sessionId, keys.publicKey, "https://internal.example/hook", rows.ok.p256dh, rows.ok.auth, NOW],
    });
    const outcome: Record<string, number | Error> = {
      [rows.gone.endpoint]: 410,
      [rows.refused.endpoint]: 403,
      [rows.down.endpoint]: 503,
      [rows.busy.endpoint]: 429,
      [rows.offline.endpoint]: new Error("getaddrinfo ENOTFOUND"),
    };
    const { sent, send } = recordingSender((endpoint) => outcome[endpoint] ?? null);

    const result = await pushToUser(client, alice, { title: "BONK is above $1.00", body: "Body", url: "/token/bonk", tag: "price_above:bonk" }, { now: NOW, send, env: NO_ENV });
    expect(result).toEqual({ sent: 1, failed: 6 });
    expect(sent).toHaveLength(1);
    expect(sent[0].subscription).toEqual({ endpoint: rows.ok.endpoint, keys: { p256dh: rows.ok.p256dh, auth: rows.ok.auth } });
    expect(sent[0].payload).toEqual({ title: "BONK is above $1.00", body: "Body", url: "/token/bonk", tag: "price_above:bonk" });
    expect(sent[0].options).toMatchObject({ TTL: 3600, urgency: "normal" });
    expect(sent[0].options.vapidDetails?.subject).toBe(projectUrl());
    // The topic is a keyed hash: not the plain hash anyone could compute from the tag.
    const topic = sent[0].options.topic;
    expect(topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(topic).not.toBe(createHash("sha256").update("price_above:bonk").digest("base64url").slice(0, 32));

    const failures = async () => Object.fromEntries((await listSubscriptions(client, alice)).map((row) => [row.endpoint, row.failures]));
    expect(await failures()).toEqual({
      [rows.ok.endpoint]: 0,
      [rows.refused.endpoint]: 1,
      [rows.down.endpoint]: 0,
      [rows.busy.endpoint]: 0,
      [rows.offline.endpoint]: 0,
    });
    for (let attempt = 1; attempt < MAX_PUSH_FAILURES; attempt += 1) {
      await pushToUser(client, alice, { title: "t", body: "b", url: "/", tag: "t" }, { now: NOW, send, env: NO_ENV });
    }
    expect(Object.keys(await failures()).sort()).toEqual([rows.ok.endpoint, rows.down.endpoint, rows.busy.endpoint, rows.offline.endpoint].sort());
  });

  it("tries and counts a failing device at most once per run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    const ok = device("ok");
    const refused = device("refused");
    const { sessionId } = await session(alice);
    await register(alice, ok, null, NOW, sessionId);
    await register(alice, refused, null, NOW, sessionId);
    const { send, attempts } = recordingSender((endpoint) => (endpoint === refused.endpoint ? 400 : null));
    const run = newPushRun();
    for (const tag of ["a", "b", "c"]) await pushToUser(client, alice, { title: "t", body: "b", url: "/", tag }, { now: NOW, send, env: NO_ENV, run });
    expect(attempts.filter((endpoint) => endpoint === refused.endpoint)).toHaveLength(1);
    expect(attempts.filter((endpoint) => endpoint === ok.endpoint)).toHaveLength(3);
    expect((await listSubscriptions(client, alice)).find((row) => row.endpoint === refused.endpoint)?.failures).toBe(1);
  });

  it("never sends to devices of an ended or expired session or subscribed with another server key", async () => {
    const alice = await newUser("alice@example.com");
    const current = device("current");
    const oldKey = device("old-key");
    const orphan = device("orphan");
    const live = await session(alice);
    await register(alice, current, null, NOW, live.sessionId);
    await register(alice, oldKey, null, NOW, live.sessionId, await otherServerKey());
    // A row whose session vanished without the cleanup (e.g. written by an older version).
    await client.execute({
      sql: "INSERT INTO push_subscriptions (id, user_id, session_id, vapid_key, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      args: ["orphan", alice, "gone-session", (await getVapidKeys(client, NO_ENV)).publicKey, orphan.endpoint, orphan.p256dh, orphan.auth, NOW],
    });
    const { sent, send } = recordingSender();
    await pushToUser(client, alice, { title: "t", body: "b", url: "/", tag: "x" }, { now: NOW, send, env: NO_ENV });
    expect(sent.map((item) => item.subscription.endpoint)).toEqual([current.endpoint]);
    expect((await listSubscriptions(client, alice)).map((row) => row.endpoint)).toEqual([current.endpoint]);

    // Once the session expires, its device gets nothing more and is removed.
    await pushToUser(client, alice, { title: "t", body: "b", url: "/", tag: "x" }, { now: NOW + SESSION_TTL_MS + 1, send, env: NO_ENV });
    expect(sent).toHaveLength(1);
    expect(await listSubscriptions(client, alice)).toEqual([]);
  });

  it("keeps topics stable per alert and secret per server", async () => {
    const alice = await newUser("alice@example.com");
    await register(alice);
    const { sent, send } = recordingSender();
    for (const tag of ["price_above:bonk", "price_above:bonk", "price_below:bonk"]) {
      await pushToUser(client, alice, { title: "t", body: "b", url: "/", tag }, { now: NOW, send, env: NO_ENV });
    }
    const topics = sent.map((item) => item.options.topic);
    expect(topics[0]).toBe(topics[1]);
    expect(topics[2]).not.toBe(topics[0]);
    expect((await client.execute("SELECT value FROM app_secrets WHERE name = 'push_topic_key'")).rows).toHaveLength(1);
  });

  it("never sends an off-site url in a payload", async () => {
    const alice = await newUser("alice@example.com");
    await register(alice);
    const { sent, send } = recordingSender();
    await pushToUser(client, alice, { title: "t", body: "b", url: "https://evil.example/", tag: "x" }, { now: NOW, send, env: NO_ENV });
    await pushToUser(client, alice, { title: "t", body: "b", url: "//evil.example/", tag: "x" }, { now: NOW, send, env: NO_ENV });
    expect(sent.map((item) => (item.payload as { url: string }).url)).toEqual(["/", "/"]);
  });

  it("keeps tags within the service worker's 64 characters without merging tokens", async () => {
    const alice = await newUser("alice@example.com");
    await register(alice);
    const { sent, send } = recordingSender();
    for (const id of [`${"a".repeat(90)}-1`, `${"a".repeat(90)}-2`]) {
      await pushToUser(client, alice, { title: "t", body: "b", url: "/", tag: `move_24h:${id}` }, { now: NOW, send, env: NO_ENV });
    }
    const tags = sent.map((item) => (item.payload as { tag: string }).tag);
    expect(tags.every((tag) => tag.length <= 64)).toBe(true);
    expect(new Set(tags).size).toBe(2);
  });
});

/** The public key another server (a second, empty database) generates: never the one in use here. */
async function otherServerKey(): Promise<string> {
  const extra = createClient({ url: ":memory:" });
  try {
    await migrate(extra);
    return (await getVapidKeys(extra, NO_ENV)).publicKey;
  } finally {
    extra.close();
  }
}

// ---------------------------------------------------------------- the alert check

function fakeCoinGecko(
  prices: Record<string, { usd: number; change?: number }>,
  options: { fail?: Error; failPath?: (path: string) => Error | null; at?: () => number } = {},
) {
  const calls: Array<{ path: string; query?: Record<string, QueryValue> }> = [];
  const coingecko: CoinGeckoClient = {
    async get<T>(path: string, query?: Record<string, QueryValue>) {
      calls.push({ path, query });
      if (options.fail) throw options.fail;
      const pathError = options.failPath?.(path);
      if (pathError) throw pathError;
      const fetchedAt = new Date(options.at?.() ?? NOW).toISOString();
      if (path === "/simple/price") {
        const ids = String(query?.ids ?? "").split(",");
        const data: Record<string, unknown> = {};
        for (const id of ids) if (prices[id]) data[id] = { usd: prices[id].usd, usd_24h_change: prices[id].change };
        return { data: data as T, fetchedAt };
      }
      const addresses = path.split("/").at(-1)?.split(",") ?? [];
      const tokenPrices: Record<string, string> = {};
      const changes: Record<string, string> = {};
      for (const address of addresses) {
        if (!prices[address]) continue;
        tokenPrices[address] = String(prices[address].usd);
        if (prices[address].change !== undefined) changes[address] = String(prices[address].change);
      }
      return { data: { data: { attributes: { token_prices: tokenPrices, h24_price_change_percentage: changes } } } as T, fetchedAt };
    },
  };
  return { coingecko, calls };
}

async function watch(userId: string, items: unknown[], preferences?: unknown) {
  await putUserData(client, userId, "watchlist", JSON.stringify(items), NOW);
  if (preferences !== undefined) await putUserData(client, userId, "preferences", JSON.stringify(preferences), NOW);
}

function deps(extra: AlertRunDeps): AlertRunDeps {
  // No DexScreener unless a test passes a fake one: unit tests never call a real API.
  return { client, knownIds: ALL_KNOWN, send: recordingSender().send, env: NO_ENV, dexscreener: null, ...extra };
}

/** A DexScreener client answering /tokens/v1/solana/<mints> with one Solana pair per priced mint. */
function fakeDexScreener(prices: Record<string, { usd: number; change?: number }>, options: { fail?: Error } = {}) {
  const calls: string[] = [];
  const dexscreener: DexScreenerClient = {
    async get<T>(path: string) {
      calls.push(path);
      if (options.fail) throw options.fail;
      const mints = path.split("/").at(-1)?.split(",") ?? [];
      const pairs = mints
        .filter((mint) => prices[mint])
        .map((mint) => ({
          chainId: "solana",
          baseToken: { address: mint, symbol: "NEW", name: "New token" },
          quoteToken: { symbol: "SOL" },
          priceUsd: String(prices[mint].usd),
          priceChange: { h24: prices[mint].change ?? 0 },
          liquidity: { usd: 25_000 },
        }));
      return { data: pairs as T, fetchedAt: new Date(NOW).toISOString() };
    },
  };
  return { dexscreener, calls };
}

const IDLE = { users: 0, tokens: 0, fired: 0, pushed: 0, unconfirmed: 0, capped: 0, failedBatches: 0, deferred: 0 };

/** A run clock that reads `start` once (when the run sets its deadline) and `then` afterwards. */
function steppedClock(start: number, then: number): () => number {
  let calls = 0;
  return () => (calls++ === 0 ? start : then);
}

describe("runAlertCheck", () => {
  it("does nothing without live data (simulated data never alerts)", async () => {
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.00001 }]);
    expect(await runAlertCheck(NOW, { client, coingecko: null })).toEqual({ ...IDLE, skipped: "not_live" });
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
    await register(alice, device("alice-phone"));
    const { coingecko, calls } = fakeCoinGecko({
      bonk: { usd: 0.0000312, change: 4 },
      [MINT]: { usd: 1.5, change: 30 },
      quiet: { usd: 1, change: 1 },
      dogwifcoin: { usd: 2 },
    });
    const { sent, send } = recordingSender();

    const summary = await runAlertCheck(NOW, deps({ coingecko, send }));
    expect(summary).toEqual({ ...IDLE, users: 2, tokens: 4, fired: 3, pushed: 3, skipped: null });
    // Only validated ids went upstream; bob's tokens were not needed (alerts off), "Bad Id!" never left.
    expect(calls.map((call) => call.path)).toEqual(["/simple/price", `/onchain/simple/networks/solana/token_price/${MINT}`]);
    expect(String(calls[0].query?.ids).split(",").sort()).toEqual(["bonk", "dogwifcoin", "quiet"]);

    const events = await listAlertEvents(client, alice, 50);
    expect(events.map((event) => [event.title, event.direction]).sort()).toEqual([
      ["BONK is above $0.00003", "up"],
      ["MINTY is below $2.00", "down"],
      ["MINTY moved +30.0% in 24h", "up"],
    ]);
    expect(sent.map((item) => (item.payload as { title: string }).title).sort()).toEqual(events.map((event) => event.title).sort());
    expect(await countUnread(client, bob)).toBe(0);
    expect(await countUnread(client, carol)).toBe(0);

    // Same prices five minutes later: nothing new.
    const again = await runAlertCheck(NOW + 5 * 60_000, deps({ coingecko, send }));
    expect(again).toMatchObject({ fired: 0, pushed: 0, skipped: null });
    expect(await countUnread(client, alice)).toBe(3);
  });

  it("prices only ids the live data tracks; simulated ids are never priced as real coins", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    // `w`, `io` and `jup` are ids of the simulated dataset.
    await watch(alice, ["bonk", "w", "io", "jup", MINT, MINT_B].map((tokenId) => ({ tokenId, alertAbove: 0.000001 })), { alerts: { enabled: true, priceMovePct: 0 } });
    const known = new Set(["bonk", MINT]);
    const { coingecko, calls } = fakeCoinGecko({ bonk: { usd: 1 }, w: { usd: 1 }, jup: { usd: 1 }, [MINT]: { usd: 1 }, [MINT_B]: { usd: 1 } });
    const summary = await runAlertCheck(NOW, deps({ coingecko, knownIds: (id) => known.has(id) }));
    expect(summary).toMatchObject({ tokens: 2, fired: 2, unconfirmed: 4, skipped: null });
    expect(calls.map((call) => call.query?.ids ?? call.path)).toEqual(["bonk", `/onchain/simple/networks/solana/token_price/${MINT}`]);

    // Nothing loaded yet: nothing can be confirmed and nothing goes upstream.
    const cold = fakeCoinGecko({ bonk: { usd: 1 } });
    expect(await runAlertCheck(NOW + 5 * 60_000, deps({ coingecko: cold.coingecko, knownIds: null }))).toMatchObject({ tokens: 0, unconfirmed: 6 });
    expect(cold.calls).toEqual([]);
  });

  it("prices watched mints the live data does not track from DexScreener, without CoinGecko credits", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    await watch(
      alice,
      [
        { tokenId: "bonk", alertAbove: 0.000001 },
        { tokenId: MINT_B, alertAbove: 2, symbol: "NEWB" },
        { tokenId: "w", alertAbove: 0.000001 },
      ],
      { alerts: { enabled: true, priceMovePct: 0 } },
    );
    const { coingecko, calls } = fakeCoinGecko({ bonk: { usd: 1 }, [MINT_B]: { usd: 99 } });
    const dex = fakeDexScreener({ [MINT_B]: { usd: 2.5, change: 12 } });
    const summary = await runAlertCheck(NOW, deps({ coingecko, knownIds: (id) => id === "bonk", dexscreener: dex.dexscreener }));
    // bonk from CoinGecko, the untracked mint from DexScreener; the simulated id "w" stays unchecked.
    expect(summary).toMatchObject({ tokens: 2, fired: 2, unconfirmed: 1, skipped: null });
    expect(calls.map((call) => call.query?.ids ?? call.path)).toEqual(["bonk"]);
    expect(dex.calls).toEqual([`/tokens/v1/solana/${MINT_B}`]);
    const titles = (await listAlertEvents(client, alice, 10)).map((event) => event.title);
    expect(titles).toContain("NEWB is above $2.00");
  });

  it("keeps the CoinGecko alerts when DexScreener fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.000001 }, { tokenId: MINT_B, alertAbove: 2 }], { alerts: { enabled: true, priceMovePct: 0 } });
    const { coingecko } = fakeCoinGecko({ bonk: { usd: 1 } });
    const dex = fakeDexScreener({}, { fail: new Error("DexScreener is down") });
    const summary = await runAlertCheck(NOW, deps({ coingecko, knownIds: (id) => id === "bonk", dexscreener: dex.dexscreener }));
    expect(summary).toMatchObject({ tokens: 1, fired: 1, unconfirmed: 1, failedBatches: 1, skipped: null });
  });

  it("caps each account's ids and interleaves accounts round-robin, each in its own order", () => {
    const targets = (ids: string[]): AlertTarget[] => ids.map((tokenId) => ({ tokenId, alertAbove: 1, alertBelow: null }));
    const heavy = targets(Array.from({ length: 150 }, (_, index) => `heavy-${String(index).padStart(3, "0")}`));
    const plans = [{ active: heavy }, { active: targets(["shared", "solo"]) }, { active: targets(["shared", "third"]) }];
    const selection = selectTokens(plans, ALL_KNOWN);
    // Turn 1: each account's first id ("shared" once; the third account then takes its next one).
    expect(selection.ranked.slice(0, 5)).toEqual(["heavy-000", "shared", "third", "heavy-001", "solo"]);
    expect(selection.ranked).toHaveLength(MAX_IDS_PER_USER + 3);
    expect(selection.ranked).not.toContain("heavy-100");
    expect(selection.confirmed).toBe(153);
    expect(selectTokens(plans, (id) => id !== "solo")).toMatchObject({ unconfirmed: 1 });
    expect(selectTokens([{ active: targets(["x", "y", "z"]) }, { active: targets(["p", "q"]) }], ALL_KNOWN).ranked).toEqual(["x", "p", "y", "q", "z"]);
  });

  it("never lets many accounts with long lists crowd out another account's first tokens", () => {
    const targets = (ids: string[]): AlertTarget[] => ids.map((tokenId) => ({ tokenId, alertAbove: 1, alertBelow: null }));
    // 12 accounts × 100 junk ids (sorted before the real ones, and more than the 1,000-per-run cap) …
    const fakes = Array.from({ length: 12 }, (_, account) => ({
      active: targets(Array.from({ length: 100 }, (_, index) => `aaa-fake-${account}-${String(index).padStart(3, "0")}`)),
    }));
    // … and one real account, last in line.
    const selection = selectTokens([...fakes, { active: targets(["bonk", "dogwifcoin"]) }], ALL_KNOWN);
    const plan = planQuotes(selection.ranked);
    expect(plan.coinIds).toHaveLength(1_000);
    expect(plan.coinIds).toEqual(expect.arrayContaining(["bonk", "dogwifcoin"]));
  });

  it("keeps going when one price call fails, and stops only on credential or rate-limit errors", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 1 }, { tokenId: MINT, alertAbove: 1, symbol: "MINTY" }], { alerts: { enabled: true, priceMovePct: 0 } });
    const { coingecko } = fakeCoinGecko(
      { bonk: { usd: 2 }, [MINT]: { usd: 2 } },
      { failPath: (path) => (path === "/simple/price" ? new CoinGeckoError("bad_request", "invalid ids") : null) },
    );
    const summary = await runAlertCheck(NOW, deps({ coingecko }));
    expect(summary).toMatchObject({ tokens: 1, fired: 1, failedBatches: 1, skipped: null });
    expect((await listAlertEvents(client, alice, 10)).map((event) => event.title)).toEqual(["MINTY is above $1.00"]);

    const limited = fakeCoinGecko({}, { failPath: () => new CoinGeckoError("rate_limited", "slow down") });
    expect((await runAlertCheck(NOW + 5 * 60_000, deps({ coingecko: limited.coingecko }))).skipped).toBe("upstream_error");
  });

  it("skips the whole run on an auth error, and pauses afterwards", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.00001 }]);
    const failing = fakeCoinGecko({}, { fail: new CoinGeckoError("unauthorized", "CoinGecko rejected the API key (/simple/price)") });
    expect(await runAlertCheck(NOW, deps({ coingecko: failing.coingecko }))).toEqual({ ...IDLE, users: 1, skipped: "upstream_error" });
    expect(await countUnread(client, alice)).toBe(0);
    const healthy = fakeCoinGecko({ bonk: { usd: 1 } });
    expect((await runAlertCheck(NOW + 2 * 60_000, deps({ coingecko: healthy.coingecko }))).skipped).toBe("paused");
    expect(healthy.calls).toEqual([]);
  });

  it("drops arming state for tokens that left the watchlist", async () => {
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.00001 }], { alerts: { enabled: true, priceMovePct: 0 } });
    const { coingecko } = fakeCoinGecko({ bonk: { usd: 0.00002 } });
    await runAlertCheck(NOW, deps({ coingecko }));
    expect(await count("alert_state")).toBe(1);
    await watch(alice, [{ tokenId: "dogwifcoin", alertAbove: 5 }]);
    await runAlertCheck(NOW + 5 * 60_000, deps({ coingecko }));
    expect(await count("alert_state")).toBe(0);
  });

  it("forgets the arming of accounts with alerts off or nothing to check, so switching back on fires again", async () => {
    const alice = await newUser("alice@example.com");
    const on = { alerts: { enabled: true, priceMovePct: 0 } };
    await watch(alice, [{ tokenId: "bonk", alertAbove: 1 }], on);
    let at = NOW;
    const { coingecko } = fakeCoinGecko({ bonk: { usd: 2 } }, { at: () => at });
    const runAt = (minutes: number) => {
      at = NOW + minutes * 60_000;
      return runAlertCheck(at, deps({ coingecko }));
    };
    expect((await runAt(0)).fired).toBe(1);
    await watch(alice, [{ tokenId: "bonk", alertAbove: 1 }], { alerts: { enabled: false, priceMovePct: 0 } });
    await runAt(5);
    expect(await count("alert_state")).toBe(0);
    await watch(alice, [{ tokenId: "bonk", alertAbove: 1 }], on);
    expect((await runAt(10)).fired).toBe(1);

    // Nothing left to check (level cleared, moves off): same.
    await watch(alice, [{ tokenId: "bonk", alertAbove: null }], on);
    await runAt(15);
    expect(await count("alert_state")).toBe(0);
    await watch(alice, [{ tokenId: "bonk", alertAbove: 1 }], on);
    expect((await runAt(20)).fired).toBe(1);
  });

  it("keeps other processes out until a full interval (minus slack) after a run started", async () => {
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 0.00001 }]);
    expect(await acquireRunLease(client, NOW, 60_000)).toBe(true);
    const { coingecko, calls } = fakeCoinGecko({ bonk: { usd: 1 } });
    expect((await runAlertCheck(NOW + 1_000, deps({ coingecko }))).skipped).toBe("busy");
    expect(calls).toEqual([]);
    const started = NOW + 61_000;
    expect((await runAlertCheck(started, deps({ coingecko }))).skipped).toBeNull();
    expect(leaseSpacingMs(NO_ENV)).toBe(5 * 60_000 - 30_000);
    expect((await runAlertCheck(started + 2 * 60_000, deps({ coingecko }))).skipped).toBe("busy");
    expect((await runAlertCheck(started + leaseSpacingMs(NO_ENV), deps({ coingecko }))).skipped).toBeNull();
  });

  it("stops at the time budget, frees the lease, and starts with the deferred accounts next time", async () => {
    const users = [await newUser("a@example.com"), await newUser("b@example.com"), await newUser("c@example.com")].sort();
    const owner = new Map<string, string>();
    for (const userId of users) {
      await watch(userId, [{ tokenId: "bonk", alertAbove: 1 }], { alerts: { enabled: true, priceMovePct: 0 } });
      const row = device(userId);
      owner.set(row.endpoint, userId);
      await register(userId, row);
    }
    let clock = 0;
    const order: string[] = [];
    // Every delivered push takes 20 s of wall time; the budget is 45 s, so no account starts after 33 s.
    const send: PushSender = async (subscription) => {
      order.push(owner.get(subscription.endpoint) ?? "?");
      clock += 20_000;
      return { statusCode: 201 };
    };
    const { coingecko } = fakeCoinGecko({ bonk: { usd: 2 } });
    const first = await runAlertCheck(NOW, deps({ coingecko, send, budgetMs: 45_000, clock: () => clock }));
    expect(first).toMatchObject({ fired: 2, pushed: 2, deferred: 1, skipped: null });
    expect(order).toEqual(users.slice(0, 2));

    // The lease was freed (after the spacing), and the deferred account goes first.
    clock = 0;
    const second = await runAlertCheck(NOW + leaseSpacingMs(NO_ENV), deps({ coingecko, send, budgetMs: 45_000, clock: () => clock }));
    expect(second).toMatchObject({ fired: 1, deferred: 0, skipped: null });
    expect(order).toEqual([...users.slice(0, 2), users[2]]);
  });

  it("starts no account in the last 12 s, ends price calls before that, and holds the cron lease for 75 s only", async () => {
    expect(CRON_BUDGET_MS).toBe(30_000);
    expect(ACCOUNT_START_CUTOFF_MS).toBe(12_000);
    const users = [await newUser("a@example.com"), await newUser("b@example.com")].sort();
    for (const userId of users) await watch(userId, [{ tokenId: "bonk", alertAbove: 1 }], { alerts: { enabled: true, priceMovePct: 0 } });
    let clock = 0;
    const timeouts: Array<number | undefined> = [];
    const base = fakeCoinGecko({ bonk: { usd: 2 } });
    const coingecko: CoinGeckoClient = {
      get<T>(path: string, query?: Record<string, QueryValue>, options?: CoinGeckoRequestOptions) {
        timeouts.push(options?.timeoutMs);
        // The price call itself takes until 17 s: past the price deadline (12 s), before the account cutoff (18 s).
        clock = 17_000;
        return base.coingecko.get<T>(path, query, options);
      },
    };
    const leaseUntil = async () => Number((await client.execute("SELECT value FROM app_secrets WHERE name = 'alerts_run_lease'")).rows[0]?.value);
    let leaseDuringRun = 0;
    const send: PushSender = async () => {
      leaseDuringRun = await leaseUntil();
      clock += 2_000; // the first account's push ends at 19 s: the second one may not start
      return { statusCode: 201 };
    };
    for (const userId of users) await register(userId);
    const summary = await runAlertCheck(NOW, deps({ coingecko, send, budgetMs: CRON_BUDGET_MS, clock: () => clock }));
    expect(summary).toMatchObject({ fired: 1, pushed: 1, deferred: 1, skipped: null });
    // The one price call's timeout was bounded by the time left before the price deadline (30 − 12 − 6 = 12 s).
    expect(timeouts).toEqual([10_000]);
    expect(leaseDuringRun).toBe(NOW + CRON_BUDGET_MS + 45_000);
    // Released afterwards to the usual spacing.
    expect(await leaseUntil()).toBe(NOW + leaseSpacingMs(NO_ENV));

    // With less than a second left before the price deadline, no price call starts; the run still completes.
    const late = fakeCoinGecko({ bonk: { usd: 2 } });
    const startLate = await runAlertCheck(
      NOW + leaseSpacingMs(NO_ENV),
      deps({ coingecko: late.coingecko, budgetMs: CRON_BUDGET_MS, clock: steppedClock(0, 11_500) }),
    );
    expect(late.calls).toEqual([]);
    expect(startLate).toMatchObject({ tokens: 0, skipped: null });
  });

  it("bounds each price call's timeout by the time left", async () => {
    const alice = await newUser("alice@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 1 }], { alerts: { enabled: true, priceMovePct: 0 } });
    const timeouts: Array<number | undefined> = [];
    const base = fakeCoinGecko({ bonk: { usd: 2 } });
    const coingecko: CoinGeckoClient = {
      get<T>(path: string, query?: Record<string, QueryValue>, options?: CoinGeckoRequestOptions) {
        timeouts.push(options?.timeoutMs);
        return base.coingecko.get<T>(path, query, options);
      },
    };
    // 30 s budget: prices must be done by 12 s; the call starts at 9.5 s, so its timeout is 2.5 s.
    await runAlertCheck(NOW, deps({ coingecko, budgetMs: CRON_BUDGET_MS, clock: steppedClock(0, 9_500) }));
    expect(timeouts).toEqual([2_500]);
  });

  it("uses a CoinGecko client without retries for alert runs", async () => {
    expect(alertCoinGecko({})).toBeNull();
    const calls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      calls.push(String(input));
      return new Response("busy", { status: 503 });
    });
    const coingecko = alertCoinGecko({ COINGECKO_API_KEY: "test-key-not-real" });
    expect(coingecko).not.toBeNull();
    await expect(coingecko?.get("/simple/price", { ids: "bonk", vs_currencies: "usd" })).rejects.toMatchObject({ kind: "upstream" });
    // One attempt: no retry with backoff that could outlive the run.
    expect(calls).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("sends one account's notifications in parallel", async () => {
    const alice = await newUser("alice@example.com");
    await watch(alice, ["aaa", "bbb", "ccc"].map((tokenId) => ({ tokenId, alertAbove: 1, symbol: tokenId.toUpperCase() })), { alerts: { enabled: true, priceMovePct: 0 } });
    await register(alice);
    let inFlight = 0;
    let most = 0;
    const send: PushSender = async () => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return { statusCode: 201 };
    };
    const { coingecko } = fakeCoinGecko({ aaa: { usd: 2 }, bbb: { usd: 2 }, ccc: { usd: 2 } });
    expect(await runAlertCheck(NOW, deps({ coingecko, send }))).toMatchObject({ fired: 3, pushed: 3 });
    expect(most).toBe(3);
  });

  it("counts a device refused by several parallel sends once, and never marks it delivered", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const alice = await newUser("alice@example.com");
    const refused = device("refused");
    await register(alice, refused);
    let call = 0;
    const send: PushSender = async () => {
      call += 1;
      if (call === 1) return { statusCode: 201 };
      throw Object.assign(new Error("bad"), { statusCode: 400 });
    };
    const payloads = ["a", "b", "c"].map((tag) => ({ title: "t", body: "b", url: "/", tag }));
    expect(await pushManyToUser(client, alice, payloads, { now: NOW, send, env: NO_ENV })).toEqual({ sent: 1, failed: 2 });
    expect((await listSubscriptions(client, alice))[0]).toMatchObject({ failures: 1, lastOkAt: null });
  });

  it("never checks alerts for data left behind by a deleted account", async () => {
    const alice = await newUser("alice@example.com");
    const ghost = await newUser("ghost@example.com");
    await watch(alice, [{ tokenId: "bonk", alertAbove: 1 }], { alerts: { enabled: true, priceMovePct: 0 } });
    await watch(ghost, [{ tokenId: "bonk", alertAbove: 1 }], { alerts: { enabled: true, priceMovePct: 0 } });
    // The account row is gone but its synced data stayed (no cascade on a remote database).
    await client.execute("PRAGMA foreign_keys = OFF");
    await client.execute({ sql: "DELETE FROM users WHERE id = ?", args: [ghost] });
    expect((await loadAlertUsers(client)).map((row) => row.userId)).toEqual([alice]);
    const { coingecko } = fakeCoinGecko({ bonk: { usd: 2 } });
    expect(await runAlertCheck(NOW, deps({ coingecko }))).toMatchObject({ users: 1, fired: 1 });
    expect(await count("alert_events")).toBe(1);
  });

  it("rotates the first account between complete runs", async () => {
    const users = [await newUser("a@example.com"), await newUser("b@example.com"), await newUser("c@example.com")].sort();
    for (const userId of users) await watch(userId, [{ tokenId: "bonk", alertAbove: 1 }], { alerts: { enabled: true, priceMovePct: 0 } });
    const { coingecko } = fakeCoinGecko({ bonk: { usd: 0.5 } });
    const cursor = async () => (await client.execute("SELECT value FROM app_secrets WHERE name = 'alerts_run_cursor'")).rows[0]?.value;
    await runAlertCheck(NOW, deps({ coingecko }));
    expect(await cursor()).toBe(users[1]);
    await runAlertCheck(NOW + leaseSpacingMs(NO_ENV), deps({ coingecko }));
    expect(await cursor()).toBe(users[2]);
    await runAlertCheck(NOW + 2 * leaseSpacingMs(NO_ENV), deps({ coingecko }));
    expect(await cursor()).toBe(users[0]);
  });

  it("sums up many alerts for one user in a single notification", async () => {
    const alice = await newUser("alice@example.com");
    const ids = ["aaa", "bbb", "ccc", "ddd", "eee"];
    await watch(alice, ids.map((tokenId) => ({ tokenId, alertAbove: 1, symbol: tokenId.toUpperCase() })), { alerts: { enabled: true, priceMovePct: 0 } });
    await register(alice);
    const { coingecko } = fakeCoinGecko(Object.fromEntries(ids.map((id) => [id, { usd: 2 }])));
    const { sent, send } = recordingSender();
    const summary = await runAlertCheck(NOW, deps({ coingecko, send }));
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
    expect(leaseSpacingMs({ ALERT_INTERVAL_MINUTES: "1" })).toBe(30_000);
  });

  it("stays off when ALERTS_WORKER=off or on a serverless host", () => {
    expect(inProcessWorkerAllowed({})).toBe(true);
    for (const env of [{ ALERTS_WORKER: "off" }, { VERCEL: "1" }, { AWS_LAMBDA_FUNCTION_NAME: "fn" }, { NETLIFY: "true" }]) {
      expect(inProcessWorkerAllowed(env), JSON.stringify(env)).toBe(false);
    }
    vi.useFakeTimers();
    vi.stubEnv("ALERTS_WORKER", "off");
    startAlertWorker();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts once per process, first run after 30 s", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined); // the cleanup after the run finds no database here
    vi.useFakeTimers();
    for (const name of ["ALERTS_WORKER", "VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "NETLIFY", "COINGECKO_API_KEY"]) vi.stubEnv(name, "");
    startAlertWorker();
    startAlertWorker();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    // The run found no live data and scheduled the next one.
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
  });
});
