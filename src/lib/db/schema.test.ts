import { createClient, type Client, type InStatement } from "@libsql/client";
import { describe, expect, it } from "vitest";
import { migrate, SCHEMA_VERSION, storedSchemaVersion } from "@/lib/db/schema";

/** A remote-looking client (protocol "https") over an in-memory database that counts round trips. */
function countingClient(inner: Client) {
  const calls: string[] = [];
  const client = {
    protocol: "https",
    execute: (statement: InStatement) => {
      calls.push(`execute ${typeof statement === "string" ? statement : statement.sql}`);
      return inner.execute(statement);
    },
    batch: (statements: InStatement[], mode?: "write" | "read" | "deferred") => {
      calls.push(`batch ${mode} ×${statements.length}`);
      return inner.batch(statements, mode);
    },
  } as unknown as Client;
  return { client, calls };
}

describe("versioned schema", () => {
  it("migrates an empty database in one write batch, and then costs one read per open", async () => {
    const inner = createClient({ url: ":memory:" });
    const { client, calls } = countingClient(inner);
    expect(await migrate(client)).toBe(true);
    // Version read, one read of the columns of tables that gained columns, one write batch with everything.
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatch(/^execute SELECT value FROM schema_meta/);
    expect(calls[1]).toMatch(/^batch deferred/);
    expect(calls[2]).toMatch(/^batch write ×\d+$/);
    expect(await storedSchemaVersion(inner)).toBe(SCHEMA_VERSION);

    calls.length = 0;
    expect(await migrate(client)).toBe(false);
    expect(calls).toEqual(["execute SELECT value FROM schema_meta WHERE name = 'version'"]);
    inner.close();
  });

  it("upgrades a database from before versioning (columns added in the same batch)", async () => {
    const inner = createClient({ url: ":memory:" });
    await inner.execute("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, wallet TEXT UNIQUE, name TEXT, avatar BLOB, avatar_type TEXT, avatar_updated_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
    await inner.execute(`CREATE TABLE push_subscriptions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      label TEXT, created_at INTEGER NOT NULL, last_ok_at INTEGER, failures INTEGER NOT NULL DEFAULT 0)`);
    const { client, calls } = countingClient(inner);
    expect(await migrate(client)).toBe(true);
    expect(calls.filter((call) => call.startsWith("batch write"))).toHaveLength(1);
    const columns = (await inner.execute("PRAGMA table_info(push_subscriptions)")).rows.map((row) => String(row.name));
    expect(columns).toEqual(expect.arrayContaining(["session_id", "vapid_key"]));
    const indexes = (await inner.execute("SELECT name FROM sqlite_master WHERE type = 'index'")).rows.map((row) => String(row.name));
    expect(indexes).toEqual(expect.arrayContaining(["sessions_expires", "email_codes_expires", "wallet_nonces_expires", "auth_events_key", "push_subscriptions_session"]));
    inner.close();
  });

  it("accepts a parallel cold start that migrated first", async () => {
    const inner = createClient({ url: ":memory:" });
    const { client } = countingClient(inner);
    // Both read "version 0" before either writes; the loser's batch may fail on an ALTER, which is fine.
    const results = await Promise.all([migrate(client), migrate(client)]);
    expect(results).toContain(true);
    expect(await storedSchemaVersion(inner)).toBe(SCHEMA_VERSION);
    inner.close();
  });

  it("does not hide a database that cannot be read", async () => {
    const broken = { protocol: "https", execute: async () => Promise.reject(new Error("HTTP 502")) } as unknown as Client;
    await expect(migrate(broken)).rejects.toThrow("HTTP 502");
  });
});
