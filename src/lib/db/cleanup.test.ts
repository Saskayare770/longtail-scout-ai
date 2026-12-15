import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({
  db: async () => {
    throw new Error("no app database in this test");
  },
}));

import { sha256Hex } from "@/lib/auth/crypto";
import { CODE_TTL_MS, createSession, NONCE_TTL_MS, SESSION_TTL_MS, signInWith, storeLoginCode, storeWalletNonce } from "@/lib/auth/store";
import { runCleanup, runScheduledCleanup } from "@/lib/db/cleanup";
import { migrate } from "@/lib/db/schema";
import { dayKey, ERROR_RETENTION_MS } from "@/lib/telemetry/store";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const DAY = 86_400_000;
let client: Client;

async function count(table: string): Promise<number> {
  return Number((await client.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);
}

async function device(id: string, userId: string, sessionId: string | null) {
  await client.execute({
    sql: "INSERT INTO push_subscriptions (id, user_id, session_id, vapid_key, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, 'k', ?, 'p', 'a', 0)",
    args: [id, userId, sessionId, `https://fcm.googleapis.com/fcm/send/${id}`],
  });
}

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrate(client);
});

afterEach(() => {
  client.close();
  vi.restoreAllMocks();
});

describe("runCleanup", () => {
  it("deletes what the privacy page promises is gone, and nothing else", async () => {
    const account = await signInWith(client, { email: "a@example.com" }, null, NOW);
    if (!account.ok) throw new Error("expected an account");
    const userId = account.user.id;
    // Codes: one past its 10 minutes, one still valid.
    await storeLoginCode(client, "old@example.com", "123456", "secret", NOW - CODE_TTL_MS - 1);
    await storeLoginCode(client, "new@example.com", "123456", "secret", NOW);
    // Sessions: one unused for more than 30 days (with its device), one active (with its device).
    const idle = await createSession(client, userId, NOW - SESSION_TTL_MS - 1);
    const active = await createSession(client, userId, NOW);
    await device("idle", userId, sha256Hex(idle.token));
    await device("active", userId, sha256Hex(active.token));
    await device("unbound", userId, null);
    // Wallet nonces past / within their 5 minutes.
    await storeWalletNonce(client, "n-old", "addr", "m", NOW - NONCE_TTL_MS - 1);
    await storeWalletNonce(client, "n-new", "addr", "m", NOW);
    // Sign-in limit events older / newer than a day.
    await client.execute({ sql: "INSERT INTO auth_events (kind, key, at) VALUES ('send', 'k', ?), ('wrong', 'k', ?)", args: [NOW - DAY - 1, NOW - 1_000] });
    // Telemetry past retention.
    await client.execute({
      sql: "INSERT INTO telemetry_errors (fingerprint, source, kind, route, message, count, first_seen, last_seen) VALUES ('old', 'client', 'E', '/', 'm', 1, 0, ?), ('new', 'client', 'E', '/', 'm', 1, 0, ?)",
      args: [NOW - ERROR_RETENTION_MS - 1, NOW],
    });
    await client.execute({ sql: "INSERT INTO telemetry_views (day, route, views, mobile) VALUES (?, '/', 1, 0), (?, '/', 1, 0)", args: [dayKey(NOW - 181 * DAY), dayKey(NOW)] });

    expect(await runCleanup(client, NOW)).toEqual({ codes: 1, sessions: 1, devices: 2, nonces: 1, authEvents: 1, errors: 1, views: 1, tokenFacts: 0, whaleTrades: 0, whaleTokens: 0, whaleBudget: 0, whaleWallets: 0, whaleAlertState: 0 });
    expect((await client.execute("SELECT email FROM email_codes")).rows.map((row) => row.email)).toEqual(["new@example.com"]);
    expect((await client.execute("SELECT id FROM push_subscriptions")).rows.map((row) => row.id)).toEqual(["active"]);
    expect((await client.execute("SELECT id FROM sessions")).rows.map((row) => row.id)).toEqual([sha256Hex(active.token)]);
    expect((await client.execute("SELECT nonce FROM wallet_nonces")).rows.map((row) => row.nonce)).toEqual(["n-new"]);
    expect((await client.execute("SELECT kind FROM auth_events")).rows.map((row) => row.kind)).toEqual(["wrong"]);
    expect(await count("telemetry_errors")).toBe(1);
    expect(await count("telemetry_views")).toBe(1);
    // Nothing left to do: a second run deletes nothing.
    expect(Object.values(await runCleanup(client, NOW)).every((value) => value === 0)).toBe(true);
  });

  it("is bounded per run and finishes over later runs", async () => {
    await client.execute({
      sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 30)
            INSERT INTO email_codes (email, code_hash, expires_at, attempts) SELECT 'u' || i || '@example.com', 'h', ?, 0 FROM n`,
      args: [NOW - 1],
    });
    expect((await runCleanup(client, NOW, 20)).codes).toBe(20);
    expect((await runCleanup(client, NOW, 20)).codes).toBe(10);
    expect(await count("email_codes")).toBe(0);
  });

  it("never throws from the scheduled run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await runScheduledCleanup(NOW)).toBeNull();
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await storeLoginCode(client, "old@example.com", "123456", "secret", NOW - CODE_TTL_MS - 1);
    expect(await runScheduledCleanup(NOW, client)).toMatchObject({ codes: 1 });
    expect(String(info.mock.calls[0])).not.toContain("old@example.com");
  });
});
