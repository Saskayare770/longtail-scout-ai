import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every test hands in its own in-memory database; the app database is never opened.
vi.mock("@/lib/db/client", () => ({
  db: async () => {
    throw new Error("no app database in this test");
  },
}));

import { reserveSharedResearchRun, researchKeyHash } from "@/lib/ai/shared-limits";
import { AUTH_EVENT_KINDS } from "@/lib/auth/counters";
import { runCleanup } from "@/lib/db/cleanup";
import { migrate } from "@/lib/db/schema";

const SECRET = "test-secret-test-secret-test-secret-0123";
const NOW = Date.parse("2026-12-09T12:00:00Z");
const HOUR = 3_600_000;
const LIMITS = { perVisitorPerHour: 5, perDay: 300, concurrency: 2 };

let client: Client;

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrate(client);
});

afterEach(() => {
  client.close();
  vi.restoreAllMocks();
});

const reserve = (visitor: string, now = NOW, limits = LIMITS) =>
  reserveSharedResearchRun(visitor, limits, { client: async () => client, secret: SECRET, now });

describe("shared AI research limits", () => {
  it("allows 5 runs an hour per visitor across instances, then says when to retry", async () => {
    for (let run = 1; run <= 5; run += 1) expect(await reserve("visitor-a", NOW + run)).toEqual({ ok: true, remaining: 5 - run });
    const refused = await reserve("visitor-a", NOW + 10);
    expect(refused).toMatchObject({ kind: "rate_limited" });
    expect(refused && "retryAfterSeconds" in refused ? refused.retryAfterSeconds : 0).toBeGreaterThan(3_500);
    // Another visitor is not affected, and an hour later the first one has room again.
    expect(await reserve("visitor-b", NOW + 20)).toEqual({ ok: true, remaining: 4 });
    expect(await reserve("visitor-a", NOW + HOUR + 2)).toMatchObject({ ok: true });
  });

  it("caps the whole site per rolling day", async () => {
    const limits = { ...LIMITS, perDay: 3 };
    for (const visitor of ["a", "b", "c"]) expect(await reserve(visitor, NOW, limits)).toMatchObject({ ok: true });
    expect(await reserve("d", NOW + 1, limits)).toMatchObject({ kind: "quota" });
  });

  it("stores only a keyed hash of the visitor", async () => {
    await reserve("visitor-a");
    const keys = (await client.execute("SELECT key FROM auth_events WHERE kind = 'research'")).rows.map((row) => String(row.key));
    expect(keys).toEqual([researchKeyHash("visitor-a", SECRET)]);
    expect(keys[0]).toMatch(/^ai:[0-9a-f]{40}$/);
  });

  it("is skipped (null) without a usable AUTH_SECRET or database, so the in-memory limits apply", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await reserveSharedResearchRun("v", LIMITS, { client: async () => client, secret: "short", now: NOW })).toBeNull();
    const broken = async (): Promise<Client> => {
      throw new Error("database down");
    };
    expect(await reserveSharedResearchRun("v", LIMITS, { client: broken, secret: SECRET, now: NOW })).toBeNull();
  });

  it("is cleaned up after a day like the sign-in counts", async () => {
    expect(AUTH_EVENT_KINDS).toContain("research");
    await reserve("visitor-a", NOW - 2 * 24 * HOUR);
    await runCleanup(client, NOW);
    expect((await client.execute("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'research'")).rows[0].n).toBe(0);
  });
});
