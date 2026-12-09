import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { createClient, type Client } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown, cookie: null as string | null, dbFails: false }));
// Never reach a real mail server: sends are recorded (or fail on demand).
const mail = vi.hoisted(() => ({ sent: [] as Array<{ email: string; code: string }>, fail: null as unknown }));

vi.mock("@/lib/db/client", () => ({
  db: async () => {
    if (state.dbFails) throw new Error("database down");
    return state.client;
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "ltsai_session" && state.cookie ? { name, value: state.cookie } : undefined),
  }),
}));
vi.mock("@/lib/auth/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/mailer")>()),
  sendLoginCode: async (email: string, code: string) => {
    if (mail.fail) throw mail.fail;
    mail.sent.push({ email, code });
    return "sent" as const;
  },
}));

import { POST as emailVerify } from "@/app/api/auth/email/verify/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as walletNonce } from "@/app/api/auth/wallet/nonce/route";
import { POST as walletVerify } from "@/app/api/auth/wallet/verify/route";
import { GET as avatarGet } from "@/app/api/avatar/[id]/route";
import { DELETE as avatarDelete } from "@/app/api/me/avatar/route";
import { PATCH as mePatch } from "@/app/api/me/route";
import { limitKeyHash, networkKeyHash } from "@/lib/auth/counters";
import { createSession, setAvatar, signInWith, storeLoginCode, userForSession } from "@/lib/auth/store";
import { migrate } from "@/lib/db/schema";

/**
 * Route handlers as a fresh serverless instance would load them: new
 * in-memory limiters, the same database. Proves a limit is enforced by the
 * database, not by this process's memory.
 */
async function coldEmailStart() {
  vi.resetModules();
  return (await import("@/app/api/auth/email/start/route")).POST;
}
async function coldEmailVerify() {
  vi.resetModules();
  return (await import("@/app/api/auth/email/verify/route")).POST;
}

async function countRows(sql: string): Promise<number> {
  return Number((await (state.client as Client).execute(sql)).rows[0].n);
}

/** Inserts `rows` sign-in events of `kind` for `key`, `ageMs` ago. */
async function seedEvents(kind: string, key: string, rows: number, ageMs: number) {
  await (state.client as Client).execute({
    sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
          INSERT INTO auth_events (kind, key, at) SELECT ?, ?, ? FROM n`,
    args: [rows, kind, key, Date.now() - ageMs],
  });
}

function request(method: string, path: string, body: unknown) {
  const text = JSON.stringify(body);
  ipCounter += 1;
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: {
      origin: "http://localhost:3000",
      host: "localhost:3000",
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(text)),
      "x-forwarded-for": `198.51.100.${ipCounter % 250}`,
    },
    body: text,
  });
}

const SECRET = "x".repeat(40);
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58Encode(bytes: Uint8Array): string {
  let number = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let out = "";
  while (number > BigInt(0)) {
    out = BASE58[Number(number % BigInt(58))] + out;
    number /= BigInt(58);
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = `1${out}`;
  }
  return out;
}

function solanaKeypair(): { address: string; privateKey: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { address: base58Encode(new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(12))), privateKey };
}

let ipCounter = 0;
function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  ipCounter += 1;
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      host: "localhost:3000",
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(text)),
      "x-forwarded-for": `198.51.100.${ipCounter % 250}`,
      ...headers,
    },
    body: text,
  });
}

async function signedWallet(wallet: ReturnType<typeof solanaKeypair>) {
  const response = await walletNonce(post("/api/auth/wallet/nonce", { address: wallet.address }));
  expect(response.status).toBe(200);
  const { nonce, message } = (await response.json()) as { nonce: string; message: string };
  const signature = base58Encode(new Uint8Array(sign(null, Buffer.from(message), wallet.privateKey)));
  return { address: wallet.address, nonce, signature, message };
}

const client = () => state.client as Client;

beforeEach(async () => {
  const fresh = createClient({ url: ":memory:" });
  await migrate(fresh);
  state.client = fresh;
  state.cookie = null;
  state.dbFails = false;
  mail.sent = [];
  mail.fail = null;
  vi.stubEnv("SITE_URL", "");
  vi.stubEnv("AUTH_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("wallet sign-in message domain", () => {
  it("refuses to issue a message for a domain the server does not trust, even when Host agrees", async () => {
    const wallet = solanaKeypair();
    const response = await walletNonce(
      post("/api/auth/wallet/nonce", { address: wallet.address }, { origin: "https://evil.example", host: "evil.example" }),
    );
    expect(response.status).toBe(403);
    // Passed the same-origin check (Host agreed) and was refused for the untrusted domain.
    expect(((await response.json()) as { error: string }).error).toBe("Wallet sign-in is only available on this site's own address.");
  });

  it("uses SITE_URL when set and ignores a spoofed X-Forwarded-Host", async () => {
    vi.stubEnv("SITE_URL", "https://longtail.example");
    const wallet = solanaKeypair();
    const spoofed = await walletNonce(
      post("/api/auth/wallet/nonce", { address: wallet.address }, { origin: "https://evil.example", "x-forwarded-host": "evil.example" }),
    );
    expect(spoofed.status).toBe(403);
    const real = await walletNonce(
      post("/api/auth/wallet/nonce", { address: wallet.address }, { origin: "https://longtail.example", host: "internal:3000" }),
    );
    expect(real.status).toBe(200);
    const { message } = (await real.json()) as { message: string };
    expect(message.startsWith("longtail.example wants you to sign in")).toBe(true);
    expect(message).toContain("URI: https://longtail.example");
  });
});

describe("verify intents", () => {
  it("signs in, sets a long-lived cookie, and refuses link without a session (without using the nonce)", async () => {
    const wallet = solanaKeypair();
    const signed = await signedWallet(wallet);
    const refused = await walletVerify(post("/api/auth/wallet/verify", { ...signed, intent: "link" }));
    expect(refused.status).toBe(401);
    expect((await walletVerify(post("/api/auth/wallet/verify", { ...signed, intent: "bogus" }))).status).toBe(400);

    const response = await walletVerify(post("/api/auth/wallet/verify", signed));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { user: { wallet: string }; created: boolean };
    expect(body).toMatchObject({ created: true, user: { wallet: wallet.address } });
    const cookie = response.cookies.get("ltsai_session");
    expect(cookie?.value).toBeTruthy();
    expect(cookie?.maxAge).toBe(400 * 24 * 3_600);
    expect(cookie?.httpOnly).toBe(true);
  });

  it("links into the signed-in account only into an empty slot", async () => {
    const first = await walletVerify(post("/api/auth/wallet/verify", await signedWallet(solanaKeypair())));
    state.cookie = first.cookies.get("ltsai_session")?.value ?? null;
    const me = ((await first.json()) as { user: { id: string } }).user;

    // A second wallet cannot replace the first.
    const taken = await walletVerify(post("/api/auth/wallet/verify", { ...(await signedWallet(solanaKeypair())), intent: "link" }));
    expect(taken.status).toBe(409);
    expect(((await taken.json()) as { error: string }).error).toBe("Remove the current wallet first.");

    // An email goes into the empty email slot; no new cookie.
    await storeLoginCode(client(), "me@example.com", "123456", SECRET);
    const linked = await emailVerify(post("/api/auth/email/verify", { email: "me@example.com", code: "123456", intent: "link" }));
    expect(linked.status).toBe(200);
    expect(await linked.json()).toMatchObject({ created: false, user: { id: me.id, email: "me@example.com" } });
    expect(linked.cookies.get("ltsai_session")).toBeUndefined();
  });

  it("signin while signed in goes to the identity's own account and ends the previous session", async () => {
    const first = await walletVerify(post("/api/auth/wallet/verify", await signedWallet(solanaKeypair())));
    const oldToken = first.cookies.get("ltsai_session")?.value as string;
    const firstUser = ((await first.json()) as { user: { id: string } }).user;
    state.cookie = oldToken;

    await storeLoginCode(client(), "other@example.com", "654321", SECRET);
    const second = await emailVerify(post("/api/auth/email/verify", { email: "other@example.com", code: "654321" }));
    expect(second.status).toBe(200);
    const body = (await second.json()) as { user: { id: string; wallet: string | null }; created: boolean };
    expect(body.created).toBe(true);
    expect(body.user.id).not.toBe(firstUser.id);
    expect(body.user.wallet).toBeNull(); // nothing was linked
    const newToken = second.cookies.get("ltsai_session")?.value as string;
    expect(newToken).toBeTruthy();
    expect(await userForSession(client(), oldToken)).toBeNull();
    expect((await userForSession(client(), newToken))?.id).toBe(body.user.id);
  });

  it("counts wrong codes per email across networks", async () => {
    await storeLoginCode(client(), "victim@example.com", "123456", SECRET);
    let last = 0;
    for (let i = 0; i < 25; i += 1) {
      if (i % 5 === 0) await storeLoginCode(client(), "victim@example.com", "123456", SECRET);
      last = (await emailVerify(post("/api/auth/email/verify", { email: "victim@example.com", code: "000000" }))).status;
    }
    expect(last).toBe(429);
    // Wrong tries cannot lock the owner out: the right code still signs in …
    await storeLoginCode(client(), "victim@example.com", "123456", SECRET);
    expect((await emailVerify(post("/api/auth/email/verify", { email: "victim@example.com", code: "123456" }))).status).toBe(200);
    // … while a further wrong code is still answered with 429.
    await storeLoginCode(client(), "victim@example.com", "654321", SECRET);
    expect((await emailVerify(post("/api/auth/email/verify", { email: "victim@example.com", code: "000000" }))).status).toBe(429);
  });
});

describe("logout", () => {
  it("clears the cookie even when the database is down", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    state.cookie = "a".repeat(43);
    state.dbFails = true;
    const response = await logout(post("/api/auth/logout", {}));
    expect(response.status).toBe(200);
    expect(response.cookies.get("ltsai_session")?.maxAge).toBe(0);
    const everywhere = await logout(post("/api/auth/logout", { everywhere: true }));
    expect(everywhere.status).toBe(503);
    expect(everywhere.cookies.get("ltsai_session")?.maxAge).toBe(0);
  });

  it("signs out every device with everywhere: true", async () => {
    const first = await walletVerify(post("/api/auth/wallet/verify", await signedWallet(solanaKeypair())));
    const token = first.cookies.get("ltsai_session")?.value as string;
    const user = ((await first.json()) as { user: { id: string } }).user;
    const other = await createSession(client(), user.id);
    state.cookie = token;
    const response = await logout(post("/api/auth/logout", { everywhere: true }));
    expect(response.status).toBe(200);
    expect(await userForSession(client(), token)).toBeNull();
    expect(await userForSession(client(), other.token)).toBeNull();
  });
});

describe("avatar caching", () => {
  it("caches only the current version and never caches a missing photo", async () => {
    const id = "11111111-2222-3333-4444-555555555555";
    await client().execute({ sql: "INSERT INTO users (id, created_at, updated_at) VALUES (?, 0, 0)", args: [id] });
    const get = (query: string, headers: Record<string, string> = {}) =>
      avatarGet(new NextRequest(`http://localhost:3000/api/avatar/${id}${query}`, { headers }), { params: Promise.resolve({ id }) });

    const missing = await get("?v=1");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");

    await setAvatar(client(), id, new Uint8Array([0xff, 0xd8, 0xff, 0]), "image/jpeg", 1_700_000_000_000);
    const current = await get("?v=1700000000000");
    expect(current.status).toBe(200);
    expect(current.headers.get("cache-control")).toBe("private, max-age=86400, immutable");
    expect(current.headers.get("content-type")).toBe("image/jpeg");
    const stale = await get("?v=1");
    expect(stale.headers.get("cache-control")).toBe("no-cache");
    const unversioned = await get("");
    expect(unversioned.headers.get("cache-control")).toBe("no-cache");
    const revalidated = await get("", { "if-none-match": '"1700000000000"' });
    expect(revalidated.status).toBe(304);

    await setAvatar(client(), id, null, null);
    const deleted = await get("?v=1700000000000");
    expect(deleted.status).toBe(404);
    expect(deleted.headers.get("cache-control")).toBe("no-store");
  });
});

describe("sign-in limits shared through the database", () => {
  it("counts codes per mailbox across instances and aliases, sends to the address as typed, and stores no readable email", async () => {
    const aliases = ["victim+1@gmail.com", "Vic.Tim@gmail.com", "victim@googlemail.com", "v.i.c.t.i.m+x@gmail.com", "victim@gmail.com"];
    for (const email of aliases) {
      const start = await coldEmailStart();
      expect((await start(post("/api/auth/email/start", { email }))).status).toBe(200);
    }
    const sixth = await (await coldEmailStart())(post("/api/auth/email/start", { email: "victim+again@gmail.com" }));
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get("retry-after"))).toBeGreaterThan(3_000);
    expect(mail.sent.map((item) => item.email)).toEqual(aliases.map((email) => email.toLowerCase()));
    // The code is stored for the address as typed; the counters hold only keyed hashes.
    expect(await countRows("SELECT COUNT(*) AS n FROM email_codes WHERE email = 'vic.tim@gmail.com'")).toBe(1);
    const keys = (await client().execute("SELECT DISTINCT key FROM auth_events WHERE kind = 'send'")).rows.map((row) => String(row.key));
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^email:[0-9a-f]{40}$/);
    // Per-network counts: one per code sent (the refused sixth gave its own back), keyed hashes only.
    const networks = (await client().execute("SELECT key FROM auth_events WHERE kind = 'send_net'")).rows.map((row) => String(row.key));
    expect(networks).toHaveLength(5);
    for (const key of networks) expect(key).toMatch(/^net:[0-9a-f]{40}$/);
    expect(await countRows("SELECT COUNT(*) AS n FROM auth_events WHERE key LIKE '%198.51.100%'")).toBe(0);
    // Another mailbox is not affected.
    expect((await (await coldEmailStart())(post("/api/auth/email/start", { email: "someone@gmail.com" }))).status).toBe(200);
  });

  it("stops sending at the site-wide cap for the last 24 hours, on any instance", async () => {
    await seedEvents("send", "email:others", 400, 2 * 3_600_000);
    const busy = await (await coldEmailStart())(post("/api/auth/email/start", { email: "new@example.com" }));
    expect(busy.status).toBe(503);
    expect(mail.sent).toEqual([]);
    expect(await countRows("SELECT COUNT(*) AS n FROM email_codes")).toBe(0);
    // The visitor's per-network reservation was given back.
    expect(await countRows("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'send_net'")).toBe(0);
    // A rolling window: once those sends are a day old, sending resumes.
    await client().execute({ sql: "UPDATE auth_events SET at = ?", args: [Date.now() - 24 * 3_600_000 - 1] });
    expect((await (await coldEmailStart())(post("/api/auth/email/start", { email: "new@example.com" }))).status).toBe(200);
  });

  it("refunds a failed send and logs only the SMTP code, never the address", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mail.fail = Object.assign(new Error("Can't send mail - all recipients were rejected: 550 <target@example.com> unknown"), {
      code: "EENVELOPE",
      responseCode: 550,
    });
    const response = await (await coldEmailStart())(post("/api/auth/email/start", { email: "target@example.com" }));
    expect(response.status).toBe(502);
    expect(await countRows("SELECT COUNT(*) AS n FROM auth_events")).toBe(0);
    expect(warn).toHaveBeenCalledWith("[auth] could not send a sign-in code:", "code EENVELOPE, SMTP 550");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("target");
  });

  it("caps code sends per network across instances (keyed hash only); another network still gets codes", async () => {
    const from = (ip: string) => ({ "x-forwarded-for": ip });
    for (let i = 0; i < 20; i += 1) {
      const start = await coldEmailStart();
      expect((await start(post("/api/auth/email/start", { email: `person${i}@example.com` }, from("203.0.113.7")))).status).toBe(200);
    }
    // Fresh instance (empty in-memory limiter): the database refuses the 21st code this hour.
    const refused = await (await coldEmailStart())(post("/api/auth/email/start", { email: "person20@example.com" }, from("203.0.113.7")));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(3_000);
    expect(mail.sent).toHaveLength(20);
    // Refused before the per-email and site-wide reservation, so nothing else was counted.
    expect(await countRows("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'send'")).toBe(20);
    const networks = (await client().execute("SELECT DISTINCT key FROM auth_events WHERE kind = 'send_net'")).rows.map((row) => String(row.key));
    expect(networks).toEqual([networkKeyHash("203.0.113.7", SECRET)]);
    // Another network is not affected.
    const other = await (await coldEmailStart())(post("/api/auth/email/start", { email: "person20@example.com" }, from("203.0.113.8")));
    expect(other.status).toBe(200);
  });

  it("caps code sends per network at 60 in the last 24 hours", async () => {
    await seedEvents("send_net", networkKeyHash("203.0.113.9", SECRET), 60, 2 * 3_600_000);
    const refused = await (await coldEmailStart())(post("/api/auth/email/start", { email: "late@example.com" }, { "x-forwarded-for": "203.0.113.9" }));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(20 * 3_600);
    expect(mail.sent).toEqual([]);
  });

  it("gives the per-network reservation back when the per-email cap refuses", async () => {
    await seedEvents("send", limitKeyHash("full@example.com", SECRET), 5, 10 * 60_000);
    const refused = await (await coldEmailStart())(post("/api/auth/email/start", { email: "full@example.com" }));
    expect(refused.status).toBe(429);
    expect(mail.sent).toEqual([]);
    expect(await countRows("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'send_net'")).toBe(0);
  });

  it("counts wrong codes per mailbox per day across instances, but never refuses the right code", async () => {
    for (let i = 0; i < 20; i += 1) {
      if (i % 5 === 0) await storeLoginCode(client(), "victim+a@example.com", "123456", SECRET);
      const verify = await coldEmailVerify();
      expect((await verify(post("/api/auth/email/verify", { email: "victim+a@example.com", code: "000000" }))).status).toBeGreaterThanOrEqual(400);
    }
    expect(await countRows("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'wrong'")).toBe(20);
    // A fresh instance, another alias of the same mailbox, and the right code: the owner still signs in.
    await storeLoginCode(client(), "victim+b@example.com", "654321", SECRET);
    const owner = await (await coldEmailVerify())(post("/api/auth/email/verify", { email: "victim+b@example.com", code: "654321" }));
    expect(owner.status).toBe(200);
    expect(await countRows("SELECT COUNT(*) AS n FROM users WHERE email = 'victim+b@example.com'")).toBe(1);
    // A further wrong code (fresh instance, another alias) is answered with 429 and still counted.
    await storeLoginCode(client(), "victim+c@example.com", "111111", SECRET);
    const refused = await (await coldEmailVerify())(post("/api/auth/email/verify", { email: "victim+c@example.com", code: "000000" }));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await countRows("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'wrong'")).toBe(21);
  });

  it("caps new accounts per hour across instances; existing accounts still sign in", async () => {
    await seedEvents("signup", "all", 200, 10 * 60_000);
    await storeLoginCode(client(), "brand-new@example.com", "111111", SECRET);
    const paused = await (await coldEmailVerify())(post("/api/auth/email/verify", { email: "brand-new@example.com", code: "111111" }));
    expect(paused.status).toBe(503);
    expect(Number(paused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await countRows("SELECT COUNT(*) AS n FROM users")).toBe(0);

    await signInWith(client(), { email: "known@example.com" }, null);
    await storeLoginCode(client(), "known@example.com", "222222", SECRET);
    expect((await (await coldEmailVerify())(post("/api/auth/email/verify", { email: "known@example.com", code: "222222" }))).status).toBe(200);
  });
});

describe("profile writes", () => {
  async function signedIn(email: string) {
    const result = await signInWith(client(), { email }, null);
    if (!result.ok) throw new Error("sign-in failed");
    state.cookie = (await createSession(client(), result.user.id)).token;
    return result.user.id;
  }
  const updatedAt = async (id: string) =>
    Number((await client().execute({ sql: "SELECT updated_at FROM users WHERE id = ?", args: [id] })).rows[0].updated_at);

  it("PATCH /api/me writes nothing for an unchanged name or an empty slot, and is limited per account", async () => {
    const id = await signedIn("me@example.com");
    const other = await createSession(client(), id);
    expect((await mePatch(request("PATCH", "/api/me", { name: "Ayaan" }))).status).toBe(200);
    await client().execute({ sql: "UPDATE users SET updated_at = 1 WHERE id = ?", args: [id] });
    const same = await mePatch(request("PATCH", "/api/me", { name: " Ayaan " }));
    expect(await same.json()).toMatchObject({ user: { name: "Ayaan" } });
    // No wallet to remove: no write, and the other device stays signed in.
    expect((await mePatch(request("PATCH", "/api/me", { unlink: "wallet" }))).status).toBe(200);
    expect(await updatedAt(id)).toBe(1);
    expect((await userForSession(client(), other.token))?.id).toBe(id);
    // The last sign-in method stays.
    expect((await mePatch(request("PATCH", "/api/me", { unlink: "email" }))).status).toBe(409);

    for (let i = 0; i < 26; i += 1) expect((await mePatch(request("PATCH", "/api/me", { name: `n${i}` }))).status).toBe(200);
    const limited = await mePatch(request("PATCH", "/api/me", { name: "one more" }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
  });

  it("DELETE /api/me/avatar writes nothing without a photo and shares the photo limit", async () => {
    const id = await signedIn("pic@example.com");
    await client().execute({ sql: "UPDATE users SET updated_at = 1 WHERE id = ?", args: [id] });
    expect((await avatarDelete(request("DELETE", "/api/me/avatar", {}))).status).toBe(200);
    expect(await updatedAt(id)).toBe(1);
    await setAvatar(client(), id, new Uint8Array([0xff, 0xd8, 0xff, 0]), "image/jpeg", 5);
    const removed = await avatarDelete(request("DELETE", "/api/me/avatar", {}));
    expect(await removed.json()).toMatchObject({ user: { avatarUrl: null } });
    for (let i = 0; i < 18; i += 1) expect((await avatarDelete(request("DELETE", "/api/me/avatar", {}))).status).toBe(200);
    expect((await avatarDelete(request("DELETE", "/api/me/avatar", {}))).status).toBe(429);
  });
});
