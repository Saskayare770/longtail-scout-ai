import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emailLimitKey, limitKeyHash, peekAuthEvents, recordAuthEvent, refundAuthEvent, reserveAuthEvent } from "@/lib/auth/counters";
import { migrate } from "@/lib/db/schema";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-09T12:00:00Z");

let client: Client;

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrate(client);
});

afterEach(() => client.close());

describe("emailLimitKey", () => {
  it("counts aliases of one mailbox together; the address itself is not changed elsewhere", () => {
    expect(emailLimitKey("victim+news@gmail.com")).toBe("victim@gmail.com");
    expect(emailLimitKey("v.i.c.t.i.m@gmail.com")).toBe("victim@gmail.com");
    expect(emailLimitKey("Vic.Tim+x@GoogleMail.com")).toBe("victim@gmail.com");
    // Dots matter outside Gmail; +tags are stripped everywhere.
    expect(emailLimitKey("first.last+a@example.com")).toBe("first.last@example.com");
    expect(emailLimitKey("+only@example.com")).toBe("+only@example.com");
    expect(emailLimitKey("plain@example.com")).toBe("plain@example.com");
  });

  it("hashes keys with the server secret", () => {
    const key = limitKeyHash("victim@gmail.com", "s".repeat(40));
    expect(key).toMatch(/^email:[0-9a-f]{40}$/);
    expect(key).not.toContain("victim");
    expect(limitKeyHash("victim@gmail.com", "t".repeat(40))).not.toBe(key);
  });
});

describe("reserveAuthEvent", () => {
  const spec = { kind: "send" as const, key: "email:a", perKey: [[2, HOUR], [3, DAY]] as const, global: [[4, HOUR]] as const };

  it("counts within every cap, refuses past one (writing nothing), and says which side refused", async () => {
    expect((await reserveAuthEvent(client, spec, NOW)).ok).toBe(true);
    expect((await reserveAuthEvent(client, spec, NOW + 1_000)).ok).toBe(true);
    const perKey = await reserveAuthEvent(client, spec, NOW + 2_000);
    expect(perKey).toEqual({ ok: false, scope: "key", retryAfterSeconds: 3_598 });
    // Sliding window: an hour after the first, one more fits the hourly cap; then the daily cap (3) refuses.
    expect((await reserveAuthEvent(client, spec, NOW + HOUR + 1)).ok).toBe(true);
    expect(await reserveAuthEvent(client, spec, NOW + 2 * HOUR + 2_000)).toMatchObject({ ok: false, scope: "key" });
    expect((await client.execute("SELECT COUNT(*) AS n FROM auth_events")).rows[0].n).toBe(3);

    // Site-wide: other keys fill the global hourly cap.
    const other = { ...spec, key: "email:b" };
    expect((await reserveAuthEvent(client, other, NOW + 2 * HOUR)).ok).toBe(true);
    expect((await reserveAuthEvent(client, { ...spec, key: "email:c" }, NOW + 2 * HOUR)).ok).toBe(true);
    expect((await reserveAuthEvent(client, { ...spec, key: "email:d" }, NOW + 2 * HOUR)).ok).toBe(true);
    expect(await reserveAuthEvent(client, { ...spec, key: "email:e" }, NOW + 2 * HOUR)).toMatchObject({ ok: false, scope: "all" });
  });

  it("never lets parallel requests exceed a cap", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => reserveAuthEvent(client, { kind: "signup", key: "all", global: [[3, HOUR]] }, NOW)));
    expect(results.filter((result) => result.ok)).toHaveLength(3);
  });

  it("takes back a refunded event", async () => {
    const first = await reserveAuthEvent(client, { kind: "send", key: "email:a", perKey: [[1, HOUR]] }, NOW);
    if (!first.ok) throw new Error("expected a reservation");
    expect((await reserveAuthEvent(client, { kind: "send", key: "email:a", perKey: [[1, HOUR]] }, NOW)).ok).toBe(false);
    await refundAuthEvent(client, first.id);
    expect((await reserveAuthEvent(client, { kind: "send", key: "email:a", perKey: [[1, HOUR]] }, NOW)).ok).toBe(true);
  });

  it("peeks without writing, and counts recorded events per kind and key", async () => {
    for (let i = 0; i < 3; i += 1) await recordAuthEvent(client, "wrong", "email:a", NOW + i);
    await recordAuthEvent(client, "wrong", "email:b", NOW);
    await recordAuthEvent(client, "send", "email:a", NOW);
    expect(await peekAuthEvents(client, "wrong", "email:a", 4, DAY, NOW + 10)).toEqual({ ok: true });
    expect(await peekAuthEvents(client, "wrong", "email:a", 3, DAY, NOW + 10)).toEqual({ ok: false, retryAfterSeconds: 86_400 });
    expect(await peekAuthEvents(client, "wrong", "email:a", 3, DAY, NOW + DAY + 1)).toEqual({ ok: true });
    expect((await client.execute("SELECT COUNT(*) AS n FROM auth_events")).rows[0].n).toBe(5);
  });
});
