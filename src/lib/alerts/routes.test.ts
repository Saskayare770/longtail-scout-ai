import { createECDH, randomBytes } from "node:crypto";
import { createClient, type Client } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown, cookie: null as string | null }));
const sendNotification = vi.hoisted(() => vi.fn(async () => ({ statusCode: 201, body: "", headers: {} })));

vi.mock("@/lib/db/client", () => ({ db: async () => state.client }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "ltsai_session" && state.cookie ? { name, value: state.cookie } : undefined),
  }),
}));
// Never reach a real push service from tests.
vi.mock("web-push", async (importOriginal) => ({ ...(await importOriginal<typeof import("web-push")>()), sendNotification }));

import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as cronAlerts } from "@/app/api/cron/alerts/route";
import { GET as listAlerts } from "@/app/api/me/alerts/route";
import { POST as readAlerts } from "@/app/api/me/alerts/read/route";
import { DELETE as unsubscribe, POST as subscribe } from "@/app/api/me/push/route";
import { POST as testPush } from "@/app/api/me/push/test/route";
import { GET as pushKey } from "@/app/api/push/key/route";
import { listSubscriptions, saveEvaluation } from "@/lib/alerts/store";
import { sha256Hex } from "@/lib/auth/crypto";
import { createSession, signInWith } from "@/lib/auth/store";
import { migrate } from "@/lib/db/schema";

const client = () => state.client as Client;

function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: {
      origin: "http://localhost:3000",
      host: "localhost:3000",
      ...(text === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) }),
      ...headers,
    },
    body: text,
  });
}

function subscription(path = randomBytes(6).toString("hex")) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${path}`,
    expirationTime: null,
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
  };
}

async function signIn(email: string): Promise<string> {
  const result = await signInWith(client(), { email }, null);
  if (!result.ok) throw new Error("sign-in failed");
  state.cookie = (await createSession(client(), result.user.id)).token;
  return result.user.id;
}

beforeEach(async () => {
  const fresh = createClient({ url: ":memory:" });
  await migrate(fresh);
  state.client = fresh;
  state.cookie = null;
  sendNotification.mockClear();
  vi.stubEnv("VAPID_PUBLIC_KEY", "");
  vi.stubEnv("VAPID_PRIVATE_KEY", "");
  vi.stubEnv("SITE_URL", "");
});

afterEach(() => {
  client().close();
  vi.unstubAllEnvs();
});

describe("GET /api/push/key", () => {
  it("returns a stable base64url public key", async () => {
    const first = await pushKey();
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const { publicKey } = (await first.json()) as { publicKey: string };
    expect(publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(((await (await pushKey()).json()) as { publicKey: string }).publicKey).toBe(publicKey);
  });
});

describe("/api/me/push", () => {
  it("needs a session and a same-origin JSON request", async () => {
    expect((await subscribe(request("POST", "/api/me/push", { subscription: subscription() }))).status).toBe(401);
    await signIn("alice@example.com");
    const crossSite = request("POST", "/api/me/push", { subscription: subscription() }, { origin: "https://evil.example" });
    expect((await subscribe(crossSite)).status).toBe(403);
  });

  it("refuses endpoints outside the push services and malformed keys", async () => {
    await signIn("alice@example.com");
    const internal = { ...subscription(), endpoint: "https://169.254.169.254/latest/meta-data" };
    const refused = await subscribe(request("POST", "/api/me/push", { subscription: internal }));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "This browser's push service is not supported." });
    const badKeys = { ...subscription(), keys: { p256dh: "abc", auth: "def" } };
    expect(await (await subscribe(request("POST", "/api/me/push", { subscription: badKeys }))).json()).toEqual({ error: "The push subscription keys are not valid." });
    expect(await (await subscribe(request("POST", "/api/me/push", { nope: true }))).json()).toEqual({ error: "Send a push subscription." });
  });

  it("registers, moves to the account that registers last, and deletes only the caller's own", async () => {
    const alice = await signIn("alice@example.com");
    const device = subscription("shared");
    const ok = await subscribe(request("POST", "/api/me/push", { subscription: device, label: "Laptop" }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    const { publicKey } = (await (await pushKey()).json()) as { publicKey: string };
    // Bound to the session that registered it and to the server key in use.
    expect(await listSubscriptions(client(), alice)).toMatchObject([
      { endpoint: device.endpoint, label: "Laptop", sessionId: sha256Hex(state.cookie ?? ""), vapidKey: publicKey },
    ]);

    const bob = await signIn("bob@example.com");
    expect((await unsubscribe(request("DELETE", "/api/me/push", { endpoint: device.endpoint }))).status).toBe(200);
    expect(await listSubscriptions(client(), alice)).toHaveLength(1);
    await subscribe(request("POST", "/api/me/push", { subscription: device }));
    expect(await listSubscriptions(client(), alice)).toHaveLength(0);
    expect(await listSubscriptions(client(), bob)).toHaveLength(1);
    expect((await unsubscribe(request("DELETE", "/api/me/push", { endpoint: device.endpoint }))).status).toBe(200);
    expect(await listSubscriptions(client(), bob)).toHaveLength(0);
    expect((await unsubscribe(request("DELETE", "/api/me/push", {}))).status).toBe(400);
  });

  it("sends a test notification to the caller's devices, 5 an hour", async () => {
    await signIn("alice@example.com");
    // No device yet: nothing sent, and not counted against the limit.
    expect(await (await testPush(request("POST", "/api/me/push/test", {}))).json()).toEqual({ sent: 0, failed: 0 });
    await subscribe(request("POST", "/api/me/push", { subscription: subscription() }));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await testPush(request("POST", "/api/me/push/test", {}));
      expect(await response.json()).toEqual({ sent: 1, failed: 0 });
    }
    const sixth = await testPush(request("POST", "/api/me/push/test", {}));
    expect(sixth.status).toBe(429);
    expect(sendNotification).toHaveBeenCalledTimes(5);
    const [, payload, options] = sendNotification.mock.calls[0] as unknown as [unknown, string, Record<string, unknown>];
    expect(JSON.parse(payload)).toEqual({ title: "Test notification", body: "Price alerts will appear on this device like this.", url: "/alerts", tag: "test" });
    expect(options).toMatchObject({ TTL: 3600, urgency: "normal" });
  });

  it("refuses a device that subscribed with an old server key, so the browser subscribes again", async () => {
    const alice = await signIn("alice@example.com");
    const { publicKey } = (await (await pushKey()).json()) as { publicKey: string };
    const stale = createECDH("prime256v1");
    stale.generateKeys();
    const refused = await subscribe(request("POST", "/api/me/push", { subscription: subscription(), applicationServerKey: stale.getPublicKey().toString("base64url") }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "This device subscribed with an old server key. Turn notifications on again.", code: "stale_key" });
    expect(await listSubscriptions(client(), alice)).toHaveLength(0);
    expect((await subscribe(request("POST", "/api/me/push", { subscription: subscription(), applicationServerKey: publicKey }))).status).toBe(200);
    expect(await listSubscriptions(client(), alice)).toHaveLength(1);
  });

  it("a sign-out stops this device's notifications only; signing out everywhere stops them on every device", async () => {
    const alice = await signIn("alice@example.com");
    const laptopCookie = state.cookie;
    await subscribe(request("POST", "/api/me/push", { subscription: subscription("laptop") }));
    state.cookie = (await createSession(client(), alice)).token;
    await subscribe(request("POST", "/api/me/push", { subscription: subscription("phone") }));
    state.cookie = (await createSession(client(), alice)).token;
    await subscribe(request("POST", "/api/me/push", { subscription: subscription("tablet") }));
    const endpoints = async () => (await listSubscriptions(client(), alice)).map((row) => row.endpoint.split("/").at(-1)).sort();
    expect(await endpoints()).toEqual(["laptop", "phone", "tablet"]);

    // Sign out on the laptop: its device goes, the others keep theirs.
    state.cookie = laptopCookie;
    expect((await logout(request("POST", "/api/auth/logout", {}))).status).toBe(200);
    expect(await endpoints()).toEqual(["phone", "tablet"]);

    state.cookie = (await createSession(client(), alice)).token;
    expect((await logout(request("POST", "/api/auth/logout", { everywhere: true }))).status).toBe(200);
    expect(await endpoints()).toEqual([]);
  });
});

describe("/api/me/alerts", () => {
  it("lists the caller's alerts and marks them read", async () => {
    expect((await listAlerts(request("GET", "/api/me/alerts"))).status).toBe(401);
    const alice = await signIn("alice@example.com");
    const now = Date.UTC(2026, 11, 8, 12);
    for (const [index, title] of ["first", "second", "third"].entries()) {
      await saveEvaluation(
        client(),
        alice,
        { fired: [{ tokenId: "bonk", kind: "price_above", title, body: "b", url: "/token/bonk", price: 2, threshold: 1, direction: "up", tag: "t" }], changes: [] },
        [],
        now + index,
      );
    }
    const listed = await listAlerts(request("GET", "/api/me/alerts?limit=2"));
    expect(listed.headers.get("cache-control")).toBe("no-store");
    const body = (await listed.json()) as { events: Array<Record<string, unknown>>; unread: number };
    expect(body.unread).toBe(3);
    expect(body.events).toHaveLength(2);
    expect(body.events[0]).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      tokenId: "bonk",
      kind: "price_above",
      title: "third",
      body: "b",
      url: "/token/bonk",
      price: 2,
      threshold: 1,
      direction: "up",
      createdAt: new Date(now + 2).toISOString(),
      read: false,
    });

    const marked = await readAlerts(request("POST", "/api/me/alerts/read", { ids: [body.events[0].id] }));
    expect(await marked.json()).toEqual({ unread: 2 });
    expect(await (await readAlerts(request("POST", "/api/me/alerts/read", { all: true }))).json()).toEqual({ unread: 0 });
    const invalid = await readAlerts(request("POST", "/api/me/alerts/read", { ids: ["1 OR 1=1"] }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "Send ids (a list of alert ids) or all: true." });

    // Another account sees none of them.
    await signIn("bob@example.com");
    expect(await (await listAlerts(request("GET", "/api/me/alerts"))).json()).toEqual({ events: [], unread: 0 });
  });
});

describe("GET /api/cron/alerts", () => {
  const IDLE = { users: 0, tokens: 0, fired: 0, pushed: 0, unconfirmed: 0, capped: 0, failedBatches: 0, deferred: 0 };
  const FACTS_IDLE = { synced: 0, listed: 0, holders: 0, failed: 0 };
  const WHALES_IDLE = { picked: 0, checked: 0, saved: 0, failed: 0, lists: 0, ages: 0, capped: false, watched: 0, alerts: 0 };

  it("is hidden without CRON_SECRET, needs the bearer secret, and answers 503 when the check could not run", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await cronAlerts(request("GET", "/api/cron/alerts"))).status).toBe(404);
    vi.stubEnv("CRON_SECRET", "short");
    expect((await cronAlerts(request("GET", "/api/cron/alerts", undefined, { authorization: "Bearer short" }))).status).toBe(404);

    const secret = "s".repeat(32);
    vi.stubEnv("CRON_SECRET", secret);
    vi.stubEnv("COINGECKO_API_KEY", "");
    expect((await cronAlerts(request("GET", "/api/cron/alerts"))).status).toBe(401);
    expect((await cronAlerts(request("GET", "/api/cron/alerts", undefined, { authorization: `Bearer ${secret}x` }))).status).toBe(401);
    expect((await cronAlerts(request("GET", "/api/cron/alerts", undefined, { authorization: secret }))).status).toBe(401);
    // No live data: the check cannot run, which the scheduler must see as a failure.
    const notLive = await cronAlerts(request("GET", "/api/cron/alerts", undefined, { authorization: `Bearer ${secret}` }));
    expect(notLive.status).toBe(503);
    expect(await notLive.json()).toEqual({ ...IDLE, skipped: "not_live", facts: { ...FACTS_IDLE, skipped: "not_live" }, whales: { ...WHALES_IDLE, skipped: "not_live" }, realtime: null });
  });

  it("accepts Vercel Cron's request (Bearer CRON_SECRET, vercel-cron user agent); busy is a normal 200", async () => {
    const secret = "v".repeat(40);
    vi.stubEnv("CRON_SECRET", secret);
    vi.stubEnv("COINGECKO_API_KEY", "test-key-not-real");
    // Other runs hold every lease (alerts, token facts, whales), so nothing reaches CoinGecko.
    for (const lease of ["alerts_run_lease", "token_facts_lease", "whale_lease"]) {
      await client().execute({ sql: "INSERT INTO app_secrets (name, value) VALUES (?, ?)", args: [lease, String(Date.now() + 60_000)] });
    }
    const vercel = await cronAlerts(
      request("GET", "/api/cron/alerts", undefined, { authorization: `Bearer ${secret}`, "user-agent": "vercel-cron/1.0" }),
    );
    expect(vercel.status).toBe(200);
    expect(await vercel.json()).toEqual({ ...IDLE, skipped: "busy", facts: { ...FACTS_IDLE, skipped: "busy" }, whales: { ...WHALES_IDLE, skipped: "busy" }, realtime: null });
    // Scheme case and surrounding spaces do not matter.
    expect((await cronAlerts(request("GET", "/api/cron/alerts", undefined, { authorization: ` bearer  ${secret} ` }))).status).toBe(200);
  });

  it("runs the cleanup: expired codes, sessions with their devices, and nonces", async () => {
    const secret = "c".repeat(32);
    vi.stubEnv("CRON_SECRET", secret);
    vi.stubEnv("COINGECKO_API_KEY", "");
    const alice = await signIn("alice@example.com");
    await subscribe(request("POST", "/api/me/push", { subscription: subscription("live") }));
    const old = await createSession(client(), alice, Date.now() - 31 * 24 * 3_600_000);
    await client().execute({
      sql: "INSERT INTO push_subscriptions (id, user_id, session_id, vapid_key, endpoint, p256dh, auth, created_at) VALUES ('old', ?, ?, 'k', 'https://fcm.googleapis.com/fcm/send/old', 'p', 'a', 0)",
      args: [alice, sha256Hex(old.token)],
    });
    await client().execute("INSERT INTO email_codes (email, code_hash, expires_at, attempts) VALUES ('gone@example.com', 'h', 1, 0)");
    await client().execute("INSERT INTO wallet_nonces (nonce, address, message, expires_at) VALUES ('n', 'a', 'm', 1)");
    await cronAlerts(request("GET", "/api/cron/alerts", undefined, { authorization: `Bearer ${secret}` }));
    const count = async (table: string) => Number((await client().execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);
    expect(await count("email_codes")).toBe(0);
    expect(await count("wallet_nonces")).toBe(0);
    expect(await count("sessions")).toBe(1); // the live one
    expect((await listSubscriptions(client(), alice)).map((row) => row.endpoint.split("/").at(-1))).toEqual(["live"]);
  });
});
