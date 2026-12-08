import type { Client } from "@libsql/client";

/**
 * Telemetry tables (error reports, page-view counts), part of the one
 * migration batch in src/lib/db/schema.ts migrate(). Times are epoch milliseconds; days are UTC
 * "YYYY-MM-DD". Nothing here identifies a visitor: no IP addresses, user ids,
 * emails, cookies, query strings or full URLs — routes are templates
 * ("/token/[slug]"), user agents are reduced to "Chrome · mobile".
 */
export const TELEMETRY_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS telemetry_errors (
    fingerprint TEXT PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('server', 'client')),
    kind TEXT NOT NULL,
    route TEXT NOT NULL,
    message TEXT NOT NULL,
    digest TEXT,
    agent TEXT,
    count INTEGER NOT NULL DEFAULT 1,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS telemetry_errors_last_seen ON telemetry_errors(last_seen)`,
  // The per-source fingerprint cap counts rows of one source.
  `CREATE INDEX IF NOT EXISTS telemetry_errors_source ON telemetry_errors(source)`,
  `CREATE TABLE IF NOT EXISTS telemetry_views (
    day TEXT NOT NULL,
    route TEXT NOT NULL,
    views INTEGER NOT NULL DEFAULT 0,
    mobile INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, route)
  )`,
];

/** Telemetry tables on their own (tests, tools), in one batch. src/lib/db/schema.ts migrate() includes TELEMETRY_STATEMENTS in its batch. */
export async function migrateTelemetry(client: Client): Promise<void> {
  await client.batch([...TELEMETRY_STATEMENTS], "write");
}
