import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The cleanup module is loaded only to prove it deletes every kind; it never opens the app database here.
vi.mock("@/lib/db/client", () => ({
  db: async () => {
    throw new Error("no app database in this test");
  },
}));

import {
  AUTH_EVENT_KINDS,
  AUTH_EVENT_RETENTION_MS,
  emailLimitKey,
  limitKeyHash,
  networkKeyHash,
  peekAuthEvents,
  recordAuthEvent,
  refundAuthEvent,
  reserveAuthEvent,
} from "@/lib/auth/counters";
import { runCleanup } from "@/lib/db/cleanup";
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

  it("hashes networks with the server secret, never keeping a readable IP, apart from email keys", () => {
    const secret = "s".repeat(40);
    const v4 = networkKeyHash("203.0.113.7", secret);
    expect(v4).toMatch(/^net:[0-9a-f]{40}$/);
    expect(v4).not.toContain("203.0.113");
    expect(networkKeyHash("203.0.113.7", "t".repeat(40))).not.toBe(v4);
    expect(networkKeyHash("203.0.113.8", secret)).not.toBe(v4);
    const v6 = networkKeyHash("2001:db8:1:2::/64", secret);
    expect(v6).toMatch(/^net:[0-9a-f]{40}$/);
    expect(v6).not.toContain("2001");
    // The same input as an email limit key gives an unrelated hash.
    expect(v4.slice(4)).not.toBe(limitKeyHash("203.0.113.7", secret).slice(6));
  });
});

describe("per-network send events", () => {
  const SENDS_PER_NETWORK = [[10, HOUR], [30, DAY]] as const;
  const net = (network: string) => ({ kind: "send_net" as const, key: networkKeyHash(network, "s".repeat(40)), perKey: SENDS_PER_NETWORK });

  it("caps one network at 10 an hour and 30 a day without touching other networks or the site-wide send count", async () => {
    for (let i = 0; i < 10; i += 1) expect((await reserveAuthEvent(client, net("203.0.113.7"), NOW + i)).ok).toBe(true);
    expect(await reserveAuthEvent(client, net("203.0.113.7"), NOW + 10)).toMatchObject({ ok: false, scope: "key" });
    expect((await reserveAuthEvent(client, net("203.0.113.8"), NOW + 10)).ok).toBe(true);
    // Per-network rows are their own kind: the site-wide "send" cap does not see them.
    expect((await reserveAuthEvent(client, { kind: "send", key: "email:a", global: [[1, HOUR]] }, NOW + 10)).ok).toBe(true);

    // Over a day: 10 more in each of the next two hours, then the daily cap (30) refuses.
    for (let hour = 1; hour <= 2; hour += 1) {
      for (let i = 0; i < 10; i += 1) expect((await reserveAuthEvent(client, net("203.0.113.7"), NOW + hour * HOUR + 100 + i)).ok).toBe(true);
    }
    const daily = await reserveAuthEvent(client, net("203.0.113.7"), NOW + 3 * HOUR + 200);
    expect(daily).toMatchObject({ ok: false, scope: "key" });
    expect(daily.ok ? 0 : daily.retryAfterSeconds).toBeGreaterThan(20 * 3_600);
  });

  it("is a kind the scheduled cleanup deletes once a day old", async () => {
    expect(AUTH_EVENT_KINDS).toContain("send_net");
    await recordAuthEvent(client, "send_net", networkKeyHash("203.0.113.7", "s".repeat(40)), NOW - AUTH_EVENT_RETENTION_MS - 1);
    await recordAuthEvent(client, "send_net", networkKeyHash("203.0.113.8", "s".repeat(40)), NOW - 1_000);
    expect((await runCleanup(client, NOW)).authEvents).toBe(1);
    expect((await client.execute("SELECT COUNT(*) AS n FROM auth_events WHERE kind = 'send_net'")).rows[0].n).toBe(1);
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
