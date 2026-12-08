import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { createClient, type Client } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown, cookie: null as string | null, dbFails: false }));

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

import { POST as emailVerify } from "@/app/api/auth/email/verify/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as walletNonce } from "@/app/api/auth/wallet/nonce/route";
import { POST as walletVerify } from "@/app/api/auth/wallet/verify/route";
import { GET as avatarGet } from "@/app/api/avatar/[id]/route";
import { createSession, setAvatar, storeLoginCode, userForSession } from "@/lib/auth/store";
import { migrate } from "@/lib/db/schema";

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
    // Even the right code is refused once the daily cap is reached.
    await storeLoginCode(client(), "victim@example.com", "123456", SECRET);
    expect((await emailVerify(post("/api/auth/email/verify", { email: "victim@example.com", code: "123456" }))).status).toBe(429);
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
    expect(current.headers.get("cache-control")).toBe("public, max-age=86400, immutable");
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
