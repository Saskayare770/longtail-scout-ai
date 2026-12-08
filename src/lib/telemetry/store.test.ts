import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrateTelemetry } from "@/lib/telemetry/schema";
import {
  createPruneGate,
  dayKey,
  ERROR_RETENTION_MS,
  errorFingerprint,
  MAX_ERROR_ROWS,
  MAX_ERROR_ROWS_PER_SOURCE,
  pruneTelemetry,
  recordError,
  recordView,
  type ErrorReport,
  type ErrorSource,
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

async function countSource(source: ErrorSource): Promise<number> {
  const result = await client.execute({ sql: "SELECT COUNT(*) AS n FROM telemetry_errors WHERE source = ?", args: [source] });
  return Number(result.rows[0].n);
}

/** Inserts `rows` fingerprints `${prefix}1…${prefix}rows` for `source`; row i was last seen at `lastSeen + i` (1 is oldest). */
async function fill(source: ErrorSource, rows: number, { prefix = source[0], occurrences = 1, lastSeen = NOW - DAY } = {}) {
  await client.execute({
    sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
          INSERT INTO telemetry_errors (fingerprint, source, kind, route, message, count, first_seen, last_seen)
          SELECT ? || i, ?, 'Error', '(other)', 'm', ?, ?, ? + i FROM n`,
    args: [rows, prefix, source, occurrences, lastSeen, lastSeen],
  });
}

async function exists(fingerprint: string): Promise<boolean> {
  const result = await client.execute({ sql: "SELECT 1 FROM telemetry_errors WHERE fingerprint = ?", args: [fingerprint] });
  return result.rows.length > 0;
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

  it("caps each source separately", () => {
    expect(MAX_ERROR_ROWS_PER_SOURCE).toEqual({ server: 1_000, client: 1_000 });
    expect(MAX_ERROR_ROWS).toBe(2_000);
  });

  it("never lets a flood of client reports block new server errors", async () => {
    // Recurring client fingerprints at the client cap: nothing on the client side can be evicted.
    await fill("client", MAX_ERROR_ROWS_PER_SOURCE.client, { occurrences: 3 });
    expect(await recordError(client, report({ source: "client", message: "one more client error" }), NOW)).toBe("dropped");
    expect(await recordError(client, report({ source: "server" }), NOW)).toBe("added");
    expect(await countSource("server")).toBe(1);
    expect(await countSource("client")).toBe(MAX_ERROR_ROWS_PER_SOURCE.client);
  });

  it("at a source's cap, evicts its oldest fingerprint seen only once and adds the new one", async () => {
    await fill("server", 1, { prefix: "srv", lastSeen: NOW - 20 * DAY });
    await fill("client", MAX_ERROR_ROWS_PER_SOURCE.client, { lastSeen: NOW - 10 * DAY });
    // The oldest client row has recurred, so it is kept; c2 is the oldest one-off.
    await client.execute("UPDATE telemetry_errors SET count = 5 WHERE fingerprint = 'c1'");

    expect(await recordError(client, report({ source: "client", message: "brand new" }), NOW)).toBe("replaced");
    expect(await exists("c1")).toBe(true);
    expect(await exists("c2")).toBe(false);
    expect(await exists("c3")).toBe(true);
    expect(await exists(errorFingerprint(report({ source: "client", message: "brand new" })))).toBe(true);
    expect(await countSource("client")).toBe(MAX_ERROR_ROWS_PER_SOURCE.client);
    // The other source is never touched, however old its rows are.
    expect(await exists("srv1")).toBe(true);
  });

  it("drops a new fingerprint when every one at the cap has recurred, but keeps counting known ones", async () => {
    await fill("server", MAX_ERROR_ROWS_PER_SOURCE.server - 1, { occurrences: 2 });
    expect(await recordError(client, report(), NOW)).toBe("added");
    expect(await recordError(client, report(), NOW)).toBe("counted");
    expect(await recordError(client, report({ message: "new one" }), NOW)).toBe("dropped");
    expect(await recordError(client, report(), NOW)).toBe("counted");
    expect(await countSource("server")).toBe(MAX_ERROR_ROWS_PER_SOURCE.server);
  });

  it("trims a source left above its cap by the old shared limit", async () => {
    await fill("client", MAX_ERROR_ROWS_PER_SOURCE.client + 500);
    expect(await recordError(client, report({ source: "client", message: "after the upgrade" }), NOW)).toBe("replaced");
    expect(await countSource("client")).toBe(MAX_ERROR_ROWS_PER_SOURCE.client);
    // The newest rows survive; the oldest one-offs went first.
    expect(await exists(`c${MAX_ERROR_ROWS_PER_SOURCE.client + 500}`)).toBe(true);
    expect(await exists("c1")).toBe(false);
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
