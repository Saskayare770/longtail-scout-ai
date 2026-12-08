import { generateKeyPairSync, sign } from "node:crypto";
import { createClient, type Client } from "@libsql/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { base58Decode, sha256Hex, sixDigitCode, verifySolanaSignature } from "@/lib/auth/crypto";
import {
  CODE_TTL_MS,
  checkLoginCode,
  consumeWalletNonce,
  createSession,
  deleteAllSessions,
  deleteOtherSessions,
  deleteSession,
  deleteUser,
  getAvatar,
  getUserById,
  getUserData,
  linkIdentity,
  NONCE_TTL_MS,
  putUserData,
  SESSION_TTL_MS,
  setAvatar,
  signInWith,
  storeLoginCode,
  storeWalletNonce,
  unlinkIdentity,
  updateName,
  userForSession,
} from "@/lib/auth/store";
import { migrate } from "@/lib/db/schema";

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

function solanaKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12);
  return { address: base58Encode(new Uint8Array(raw)), privateKey };
}

describe("crypto", () => {
  it("round-trips base58 and rejects bad characters", () => {
    const bytes = new Uint8Array([0, 0, 1, 2, 3, 250]);
    expect(base58Decode(base58Encode(bytes))).toEqual(bytes);
    expect(base58Decode("0OIl")).toBeNull();
  });

  it("verifies a real Ed25519 wallet signature and rejects tampering", () => {
    const { address, privateKey } = solanaKeypair();
    const message = "Longtail Scout sign-in\nNonce: abc";
    const signature = sign(null, Buffer.from(message), privateKey);
    expect(verifySolanaSignature(address, message, base58Encode(new Uint8Array(signature)))).toBe(true);
    expect(verifySolanaSignature(address, message, signature.toString("base64"))).toBe(true);
    expect(verifySolanaSignature(address, `${message}!`, base58Encode(new Uint8Array(signature)))).toBe(false);
    const other = solanaKeypair();
    expect(verifySolanaSignature(other.address, message, base58Encode(new Uint8Array(signature)))).toBe(false);
    expect(verifySolanaSignature("not-an-address", message, "x")).toBe(false);
  });

  it("makes six-digit codes", () => {
    for (let i = 0; i < 50; i += 1) expect(sixDigitCode()).toMatch(/^\d{6}$/);
  });
});

describe("account store", () => {
  let client: Client;
  const secret = "test-secret";
  const now = Date.parse("2026-12-08T10:00:00Z");

  beforeEach(async () => {
    client = createClient({ url: ":memory:" });
    await migrate(client);
  });

  it("creates one account per email and finds it again", async () => {
    const first = await signInWith(client, { email: "a@example.com" }, null, now);
    const again = await signInWith(client, { email: "a@example.com" }, null, now);
    expect(first.ok && first.created).toBe(true);
    expect(again.ok && !again.created && again.user.id === (first.ok ? first.user.id : "")).toBe(true);
  });

  it("links a wallet to the signed-in account, and refuses one owned by another account", async () => {
    const a = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!a.ok) throw new Error("expected account");
    const linked = await signInWith(client, { wallet: "Wallet111" }, a.user.id, now);
    expect(linked.ok && linked.user.wallet).toBe("Wallet111");
    const b = await signInWith(client, { email: "b@example.com" }, null, now);
    if (!b.ok) throw new Error("expected account");
    expect(await signInWith(client, { wallet: "Wallet111" }, b.user.id, now)).toEqual({ ok: false, reason: "linked_elsewhere" });
    // Signing in with the wallet alone finds the same account as the email.
    const viaWallet = await signInWith(client, { wallet: "Wallet111" }, null, now);
    expect(viaWallet.ok && viaWallet.user.id).toBe(a.user.id);
  });

  it("stores only a hash of the session token and expires sessions", async () => {
    const account = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!account.ok) throw new Error("expected account");
    const { token } = await createSession(client, account.user.id, now);
    const stored = await client.execute("SELECT id FROM sessions");
    expect(String(stored.rows[0].id)).not.toBe(token);
    expect((await userForSession(client, token, now))?.id).toBe(account.user.id);
    expect(await userForSession(client, token, now + SESSION_TTL_MS + 1)).toBeNull();
    const second = await createSession(client, account.user.id, now);
    await deleteSession(client, second.token);
    expect(await userForSession(client, second.token, now)).toBeNull();
    expect(await userForSession(client, "short", now)).toBeNull();
  });

  it("accepts a login code once, counts wrong tries and expires codes", async () => {
    await storeLoginCode(client, "a@example.com", "123456", secret, now);
    expect(await checkLoginCode(client, "a@example.com", "000000", secret, now)).toBe("wrong");
    expect(await checkLoginCode(client, "a@example.com", "123456", secret, now)).toBe("ok");
    expect(await checkLoginCode(client, "a@example.com", "123456", secret, now)).toBe("missing");

    await storeLoginCode(client, "a@example.com", "222222", secret, now);
    for (let i = 0; i < 4; i += 1) expect(await checkLoginCode(client, "a@example.com", "999999", secret, now)).toBe("wrong");
    expect(await checkLoginCode(client, "a@example.com", "999999", secret, now)).toBe("too_many_attempts");
    expect(await checkLoginCode(client, "a@example.com", "222222", secret, now)).toBe("missing");

    await storeLoginCode(client, "a@example.com", "333333", secret, now);
    expect(await checkLoginCode(client, "a@example.com", "333333", secret, now + CODE_TTL_MS + 1)).toBe("expired");
    // A code for one email never works for another.
    await storeLoginCode(client, "a@example.com", "444444", secret, now);
    expect(await checkLoginCode(client, "b@example.com", "444444", secret, now)).toBe("missing");
  });

  it("uses a wallet nonce once, only for its address", async () => {
    await storeWalletNonce(client, "n1", "AddrA", "message A", now);
    expect(await consumeWalletNonce(client, "n1", "AddrB", now)).toBeNull();
    await storeWalletNonce(client, "n2", "AddrA", "message A2", now);
    expect(await consumeWalletNonce(client, "n2", "AddrA", now)).toBe("message A2");
    expect(await consumeWalletNonce(client, "n2", "AddrA", now)).toBeNull();
  });

  it("lets exactly one of two parallel correct tries use a code", async () => {
    await storeLoginCode(client, "a@example.com", "123456", secret, now);
    const results = await Promise.all([
      checkLoginCode(client, "a@example.com", "123456", secret, now),
      checkLoginCode(client, "a@example.com", "123456", secret, now),
    ]);
    expect(results.filter((result) => result === "ok")).toHaveLength(1);
    expect(await checkLoginCode(client, "a@example.com", "123456", secret, now)).toBe("missing");
  });

  it("never allows more than 5 guesses, even in parallel", async () => {
    await storeLoginCode(client, "a@example.com", "123456", secret, now);
    const results = await Promise.all(Array.from({ length: 12 }, () => checkLoginCode(client, "a@example.com", "000000", secret, now)));
    expect(results.filter((result) => result === "wrong")).toHaveLength(4);
    expect(results.filter((result) => result === "too_many_attempts").length).toBeGreaterThanOrEqual(1);
    expect(results).not.toContain("ok");
    // The code is gone: the right code no longer works.
    expect(await checkLoginCode(client, "a@example.com", "123456", secret, now)).toBe("missing");
  });

  it("clears an expired code and accepts the next one", async () => {
    await storeLoginCode(client, "a@example.com", "111111", secret, now);
    expect(await checkLoginCode(client, "a@example.com", "111111", secret, now + CODE_TTL_MS + 1)).toBe("expired");
    await storeLoginCode(client, "a@example.com", "222222", secret, now + CODE_TTL_MS + 2);
    expect(await checkLoginCode(client, "a@example.com", "222222", secret, now + CODE_TTL_MS + 3)).toBe("ok");
  });

  it("uses a nonce once even in parallel, and never after it expires", async () => {
    await storeWalletNonce(client, "n1", "AddrA", "message A", now);
    const results = await Promise.all([consumeWalletNonce(client, "n1", "AddrA", now), consumeWalletNonce(client, "n1", "AddrA", now)]);
    expect(results.filter((result) => result === "message A")).toHaveLength(1);
    await storeWalletNonce(client, "n2", "AddrA", "message B", now);
    expect(await consumeWalletNonce(client, "n2", "AddrA", now + NONCE_TTL_MS)).toBeNull();
  });

  it("links only into an empty slot", async () => {
    const a = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!a.ok) throw new Error("expected account");
    expect(await linkIdentity(client, a.user.id, { wallet: "Wallet111" }, now)).toMatchObject({ ok: true, user: { wallet: "Wallet111" } });
    // Same value again: fine. A different wallet: refused, the first one stays.
    expect((await linkIdentity(client, a.user.id, { wallet: "Wallet111" }, now)).ok).toBe(true);
    expect(await linkIdentity(client, a.user.id, { wallet: "Wallet222" }, now)).toEqual({ ok: false, reason: "slot_taken" });
    expect(await signInWith(client, { email: "other@example.com" }, a.user.id, now)).toEqual({ ok: false, reason: "slot_taken" });
    expect((await getUserById(client, a.user.id))?.wallet).toBe("Wallet111");
    expect((await getUserById(client, a.user.id))?.email).toBe("a@example.com");
    expect(await linkIdentity(client, "00000000-0000-0000-0000-000000000000", { wallet: "Wallet333" }, now)).toEqual({ ok: false, reason: "no_account" });
  });

  it("asks allowCreate only for new accounts; existing accounts sign in while sign-ups are paused", async () => {
    let asked = 0;
    const closed = { allowCreate: () => (asked += 1) < 0 };
    expect(await signInWith(client, { email: "new@example.com" }, null, now, closed)).toEqual({ ok: false, reason: "signups_paused" });
    expect(asked).toBe(1);
    const open = await signInWith(client, { email: "new@example.com" }, null, now, { allowCreate: () => true });
    expect(open.ok && open.created).toBe(true);
    const again = await signInWith(client, { email: "new@example.com" }, null, now, closed);
    expect(again.ok && !again.created).toBe(true);
    expect(asked).toBe(1);
  });

  it("creates one account when the same new identity signs in twice in parallel", async () => {
    const results = await Promise.all([
      signInWith(client, { wallet: "WalletP" }, null, now),
      signInWith(client, { wallet: "WalletP" }, null, now),
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect((await client.execute("SELECT COUNT(*) AS n FROM users")).rows[0].n).toBe(1);
  });

  it("never removes both sign-in methods, even in parallel", async () => {
    const a = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!a.ok) throw new Error("expected account");
    await linkIdentity(client, a.user.id, { wallet: "Wallet111" }, now);
    const results = await Promise.all([unlinkIdentity(client, a.user.id, "email", now), unlinkIdentity(client, a.user.id, "wallet", now)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const user = await getUserById(client, a.user.id);
    expect(Boolean(user?.email) !== Boolean(user?.wallet)).toBe(true);
  });

  it("signs out other devices, or every device", async () => {
    const a = await signInWith(client, { email: "a@example.com" }, null, now);
    const b = await signInWith(client, { email: "b@example.com" }, null, now);
    if (!a.ok || !b.ok) throw new Error("expected accounts");
    const mine = await createSession(client, a.user.id, now);
    const laptop = await createSession(client, a.user.id, now);
    const phone = await createSession(client, a.user.id, now);
    const someoneElse = await createSession(client, b.user.id, now);

    expect(await deleteOtherSessions(client, a.user.id, mine.token)).toBe(2);
    expect((await userForSession(client, mine.token, now))?.id).toBe(a.user.id);
    expect(await userForSession(client, laptop.token, now)).toBeNull();
    expect(await userForSession(client, phone.token, now)).toBeNull();

    const tablet = await createSession(client, a.user.id, now);
    expect(await deleteAllSessions(client, mine.token)).toBe(2);
    expect(await userForSession(client, mine.token, now)).toBeNull();
    expect(await userForSession(client, tablet.token, now)).toBeNull();
    expect((await userForSession(client, someoneElse.token, now))?.id).toBe(b.user.id);
    expect(await deleteAllSessions(client, "unknown-token-unknown-token")).toBe(0);
  });

  it("ends a session's alert devices together with the session", async () => {
    const a = await signInWith(client, { email: "a@example.com" }, null, now);
    const b = await signInWith(client, { email: "b@example.com" }, null, now);
    if (!a.ok || !b.ok) throw new Error("expected accounts");
    const device = async (userId: string, token: string, name: string) => {
      await client.execute({
        sql: "INSERT INTO push_subscriptions (id, user_id, session_id, vapid_key, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, 'k', ?, 'p', 'a', ?)",
        args: [name, userId, sha256Hex(token), `https://fcm.googleapis.com/fcm/send/${name}`, now],
      });
    };
    const devices = async () => (await client.execute("SELECT id FROM push_subscriptions ORDER BY id")).rows.map((row) => String(row.id));
    const laptop = await createSession(client, a.user.id, now);
    const phone = await createSession(client, a.user.id, now);
    const tablet = await createSession(client, a.user.id, now);
    const other = await createSession(client, b.user.id, now);
    await device(a.user.id, laptop.token, "laptop");
    await device(a.user.id, phone.token, "phone");
    await device(a.user.id, tablet.token, "tablet");
    await device(b.user.id, other.token, "other");

    await deleteSession(client, laptop.token);
    expect(await devices()).toEqual(["other", "phone", "tablet"]);
    expect(await deleteOtherSessions(client, a.user.id, phone.token)).toBe(1);
    expect(await devices()).toEqual(["other", "phone"]);

    // An expired session is removed at lookup, with its device.
    const old = await createSession(client, a.user.id, now - SESSION_TTL_MS - 1);
    await device(a.user.id, old.token, "old");
    expect(await userForSession(client, old.token, now)).toBeNull();
    expect(await devices()).toEqual(["other", "phone"]);

    expect(await deleteAllSessions(client, phone.token)).toBe(1);
    expect(await devices()).toEqual(["other"]);
    await deleteUser(client, b.user.id);
    expect(await devices()).toEqual([]);
  });

  it("returns the avatar version so only the current URL is cached", async () => {
    const a = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!a.ok) throw new Error("expected account");
    await setAvatar(client, a.user.id, new Uint8Array([0xff, 0xd8, 0xff, 0]), "image/jpeg", now);
    const avatar = await getAvatar(client, a.user.id);
    expect(avatar?.updatedAt).toBe(now);
    expect((await getUserById(client, a.user.id))?.avatarUrl).toBe(`/api/avatar/${a.user.id}?v=${now}`);
    await setAvatar(client, a.user.id, null, null, now + 1);
    expect(await getAvatar(client, a.user.id)).toBeNull();
  });

  it("writes synced data only when it changed, and never for an account that is gone", async () => {
    const account = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!account.ok) throw new Error("expected account");
    const json = JSON.stringify([{ tokenId: "bonk" }]);
    expect(await putUserData(client, account.user.id, "watchlist", json, now)).toBe(true);
    expect(await putUserData(client, account.user.id, "watchlist", json, now + 1_000)).toBe(false);
    expect((await getUserData(client, account.user.id)).watchlist?.updatedAt).toBe(now);
    expect(await putUserData(client, account.user.id, "watchlist", "[]", now + 2_000)).toBe(true);
    expect((await getUserData(client, account.user.id)).watchlist).toEqual({ data: [], updatedAt: now + 2_000 });

    // A save still in flight when the account is deleted leaves nothing behind.
    await deleteUser(client, account.user.id);
    expect(await putUserData(client, account.user.id, "preferences", "{}", now + 3_000)).toBe(false);
    expect((await client.execute("SELECT COUNT(*) AS n FROM user_data")).rows[0].n).toBe(0);
  });

  it("skips no-op profile writes", async () => {
    const account = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!account.ok) throw new Error("expected account");
    const id = account.user.id;
    expect(await updateName(client, id, "Ayaan", now)).toBe(true);
    expect(await updateName(client, id, "Ayaan", now + 1)).toBe(false);
    expect(await updateName(client, id, null, now + 2)).toBe(true);
    expect(await updateName(client, id, null, now + 3)).toBe(false);
    expect(await setAvatar(client, id, null, null, now + 4)).toBe(false);
    expect(await setAvatar(client, id, new Uint8Array([0xff, 0xd8, 0xff, 0]), "image/jpeg", now + 5)).toBe(true);
    expect(await setAvatar(client, id, null, null, now + 6)).toBe(true);
    expect(await setAvatar(client, id, null, null, now + 7)).toBe(false);
    // Unlinking an empty slot writes nothing (and reports nothing removed).
    expect(await unlinkIdentity(client, id, "wallet", now + 8)).toBe(false);
    const row = await client.execute({ sql: "SELECT updated_at FROM users WHERE id = ?", args: [id] });
    expect(Number(row.rows[0].updated_at)).toBe(now + 6);
  });

  it("finds the user of a session in one query, and no user once the account is gone", async () => {
    const account = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!account.ok) throw new Error("expected account");
    const { token } = await createSession(client, account.user.id, now);
    const execute = vi.spyOn(client, "execute");
    expect(await userForSession(client, token, now + 1_000)).toMatchObject({ id: account.user.id, email: "a@example.com", avatarUrl: null });
    expect(execute).toHaveBeenCalledTimes(1);
    execute.mockRestore();
    await client.execute("PRAGMA foreign_keys = OFF");
    await client.execute({ sql: "DELETE FROM users WHERE id = ?", args: [account.user.id] });
    expect(await userForSession(client, token, now + 2_000)).toBeNull();
  });

  it("syncs data per user and deletes everything with the account", async () => {
    const account = await signInWith(client, { email: "a@example.com" }, null, now);
    if (!account.ok) throw new Error("expected account");
    await putUserData(client, account.user.id, "watchlist", JSON.stringify([{ tokenId: "bonk" }]), now);
    expect((await getUserData(client, account.user.id)).watchlist?.data).toEqual([{ tokenId: "bonk" }]);
    expect(await unlinkIdentity(client, account.user.id, "email", now)).toBe(false); // last sign-in method stays
    await deleteUser(client, account.user.id);
    expect(await getUserData(client, account.user.id)).toEqual({});
    expect((await client.execute("SELECT COUNT(*) AS n FROM users")).rows[0].n).toBe(0);
  });
});
