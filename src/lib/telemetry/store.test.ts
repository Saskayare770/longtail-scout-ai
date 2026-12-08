import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrateTelemetry } from "@/lib/telemetry/schema";
import {
  createPruneGate,
  dayKey,
  ERROR_RETENTION_MS,
  errorFingerprint,
  MAX_ERROR_ROWS,
  pruneTelemetry,
  recordError,
  recordView,
  type ErrorReport,
} from "@/lib/telemetry/store";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-08T12:00:00Z");

function report(overrides: Partial<ErrorReport> = {}): ErrorReport {
  return {
    source: "server",
    kind: "TypeError",
    message: "Cannot read properties of undefined (reading 'price')",
    route: "/token/[slug]",
    digest: "1234567890",
    agent: "Chrome · desktop",
    ...overrides,
  };
}

let client: Client;

async function count(table: string): Promise<number> {
  const result = await client.execute(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(result.rows[0].n);
}

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrateTelemetry(client);
  // Twice: the migration is idempotent.
  await migrateTelemetry(client);
  await client.execute(
    "CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, wallet TEXT UNIQUE, created_at INTEGER NOT NULL)",
  );
});

afterEach(() => client.close());

describe("errorFingerprint", () => {
  it("is a sha256 of source, kind, normalised message and route", () => {
    const a = errorFingerprint(report());
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(errorFingerprint(report())).toBe(a);
  });

  it("ignores varying numbers, digest and agent", () => {
    const base = errorFingerprint(report({ message: "timed out after 1500 ms" }));
    expect(errorFingerprint(report({ message: "timed out after 2100 ms" }))).toBe(base);
    expect(errorFingerprint(report({ message: "timed out after 1500 ms", digest: "999", agent: "Safari · mobile" }))).toBe(base);
  });

  it("separates different kinds, routes, messages and sources", () => {
    const base = errorFingerprint(report());
    expect(errorFingerprint(report({ kind: "RangeError" }))).not.toBe(base);
    expect(errorFingerprint(report({ route: "/explorer" }))).not.toBe(base);
    expect(errorFingerprint(report({ message: "something else" }))).not.toBe(base);
    expect(errorFingerprint(report({ source: "client" }))).not.toBe(base);
  });
});

describe("recordError", () => {
  it("aggregates by fingerprint with count, first and last seen and the latest sample", async () => {
    expect(await recordError(client, report({ message: "took 1500 ms", digest: "111" }), NOW - 5_000)).toBe("added");
    expect(await recordError(client, report({ message: "took 2100 ms", digest: null, agent: null }), NOW)).toBe("counted");
    const { rows } = await client.execute("SELECT * FROM telemetry_errors");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: "server",
      kind: "TypeError",
      route: "/token/[slug]",
      message: "took 2100 ms",
      digest: "111",
      agent: "Chrome · desktop",
    });
    expect(Number(rows[0].count)).toBe(2);
    expect(Number(rows[0].first_seen)).toBe(NOW - 5_000);
    expect(Number(rows[0].last_seen)).toBe(NOW);
  });

  it("stops adding new fingerprints at the cap but keeps counting known ones", async () => {
    await client.execute({
      sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
            INSERT INTO telemetry_errors (fingerprint, source, kind, route, message, count, first_seen, last_seen)
            SELECT 'fp' || i, 'client', 'Error', '(other)', 'm', 1, ?, ? FROM n`,
      args: [MAX_ERROR_ROWS - 1, NOW, NOW],
    });
    expect(await recordError(client, report(), NOW)).toBe("added");
    expect(await recordError(client, report({ message: "new one" }), NOW)).toBe("dropped");
    expect(await recordError(client, report(), NOW)).toBe("counted");
    expect(await count("telemetry_errors")).toBe(MAX_ERROR_ROWS);
  });
});

describe("recordView", () => {
  it("keeps one row per UTC day and route with a mobile count", async () => {
    await recordView(client, { route: "/explorer", mobile: false }, NOW);
    await recordView(client, { route: "/explorer", mobile: true }, NOW + 1_000);
    await recordView(client, { route: "/explorer", mobile: true }, NOW + DAY);
    await recordView(client, { route: "/token/[slug]", mobile: false }, NOW);
    const { rows } = await client.execute("SELECT day, route, views, mobile FROM telemetry_views ORDER BY day, route");
    expect(rows.map((row) => [row.day, row.route, Number(row.views), Number(row.mobile)])).toEqual([
      ["2026-12-08", "/explorer", 2, 1],
      ["2026-12-08", "/token/[slug]", 1, 0],
      ["2026-12-09", "/explorer", 1, 1],
    ]);
  });

  it("has no column that could hold an address, cookie, user or URL", async () => {
    const views = await client.execute("PRAGMA table_info(telemetry_views)");
    expect(views.rows.map((row) => row.name)).toEqual(["day", "route", "views", "mobile"]);
    const errors = await client.execute("PRAGMA table_info(telemetry_errors)");
    expect(errors.rows.map((row) => row.name)).toEqual([
      "fingerprint",
      "source",
      "kind",
      "route",
      "message",
      "digest",
      "agent",
      "count",
      "first_seen",
      "last_seen",
    ]);
  });
});

describe("retention", () => {
  it("deletes errors not seen for 30 days and views older than 180 days", async () => {
    await recordError(client, report({ message: "old" }), NOW - ERROR_RETENTION_MS - 1);
    await recordError(client, report({ message: "recent" }), NOW - ERROR_RETENTION_MS + 60_000);
    await recordView(client, { route: "/", mobile: false }, NOW - 181 * DAY);
    await recordView(client, { route: "/", mobile: false }, NOW - 180 * DAY);
    await recordView(client, { route: "/", mobile: false }, NOW);

    expect(await pruneTelemetry(client, NOW)).toEqual({ errors: 1, views: 1 });
    const errors = await client.execute("SELECT message FROM telemetry_errors");
    expect(errors.rows.map((row) => row.message)).toEqual(["recent"]);
    const views = await client.execute("SELECT day FROM telemetry_views ORDER BY day");
    expect(views.rows.map((row) => row.day)).toEqual([dayKey(NOW - 180 * DAY), dayKey(NOW)]);
  });

  it("keeps a fingerprint that is still occurring even when first seen long ago", async () => {
    await recordError(client, report(), NOW - 90 * DAY);
    await recordError(client, report(), NOW - DAY);
    await pruneTelemetry(client, NOW);
    expect(await count("telemetry_errors")).toBe(1);
  });

  it("runs at most once per interval", async () => {
    const maybePrune = createPruneGate(3_600_000);
    expect(await maybePrune(client, NOW)).toBe(true);
    expect(await maybePrune(client, NOW + 60_000)).toBe(false);
    expect(await maybePrune(client, NOW + 3_599_999)).toBe(false);
    expect(await maybePrune(client, NOW + 3_600_000)).toBe(true);
  });

  it("does not retry on every write after a failed prune", async () => {
    const maybePrune = createPruneGate(3_600_000);
    const broken = createClient({ url: ":memory:" });
    await expect(maybePrune(broken, NOW)).rejects.toThrow();
    expect(await maybePrune(client, NOW + 1_000)).toBe(false);
    broken.close();
  });
});
