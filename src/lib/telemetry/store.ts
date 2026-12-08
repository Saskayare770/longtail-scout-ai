import "server-only";
import type { Client } from "@libsql/client";
import { sha256Hex } from "@/lib/auth/crypto";
import { fingerprintMessage } from "@/lib/telemetry/scrub";

/**
 * Writes and retention for the telemetry tables. Every function takes the
 * client explicitly (tests use an in-memory database). Callers pass already
 * normalised values: routes from normaliseRoute / routeFromRoutePath,
 * messages from scrubMessage, agents from agentLabel.
 */

const DAY_MS = 86_400_000;

/** Error fingerprints not seen for this long are deleted. */
export const ERROR_RETENTION_MS = 30 * DAY_MS;
/** Daily view counts older than this many days are deleted. */
export const VIEW_RETENTION_DAYS = 180;
/** Interval of the createPruneGate helper (retention itself runs from the scheduled cleanup, src/lib/db/cleanup.ts). */
export const PRUNE_INTERVAL_MS = 3_600_000;
export type ErrorSource = "server" | "client";

/**
 * Distinct error fingerprints kept at most per source. Separate caps, so a
 * flood of client reports (anyone can send them) can never crowd out server
 * errors. A full source takes no new fingerprints (known ones are still
 * counted) until retention frees room: evicting to make room cost two writes
 * per junk report, which anyone could repeat.
 */
export const MAX_ERROR_ROWS_PER_SOURCE: Readonly<Record<ErrorSource, number>> = { server: 1_000, client: 1_000 };
/** Both sources together. */
export const MAX_ERROR_ROWS = MAX_ERROR_ROWS_PER_SOURCE.server + MAX_ERROR_ROWS_PER_SOURCE.client;
/** Database-side ceiling: a route's view count for one day stops growing here (no more writes that day). */
export const MAX_VIEWS_PER_ROUTE_PER_DAY = 5_000;
/** After a source was found full, new fingerprints are dropped without asking the database for this long. */
export const FULL_SOURCE_RECHECK_MS = 10 * 60_000;

export interface ErrorReport {
  source: ErrorSource;
  kind: string;
  /** Scrubbed message (scrubMessage). */
  message: string;
  /** Route template or "(other)". */
  route: string;
  digest: string | null;
  /** "Chrome · mobile", or null when unknown. */
  agent: string | null;
}

/** UTC calendar day of an epoch-ms time: "2026-12-08". */
export function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** sha256 of source, kind, digit-collapsed message and route. */
export function errorFingerprint(report: Pick<ErrorReport, "source" | "kind" | "message" | "route">): string {
  return sha256Hex([report.source, report.kind, fingerprintMessage(report.message), report.route].join("\n"));
}

export type RecordErrorResult = "counted" | "added" | "dropped";

/** Per database client: until when each source is known to be full (memory only, per process). */
const fullUntil = new WeakMap<Client, Partial<Record<ErrorSource, number>>>();

/**
 * Counts one occurrence: at most one write. A known fingerprint gets
 * count + 1 and the latest sample. A new one is added only while its source
 * holds fewer than MAX_ERROR_ROWS_PER_SOURCE[source] fingerprints (checked in
 * the INSERT itself); at the cap it is dropped, and for the next
 * FULL_SOURCE_RECHECK_MS new fingerprints of that source are dropped without
 * the count query. Neither source can grow without bound or block the other.
 */
export async function recordError(client: Client, report: ErrorReport, now: number): Promise<RecordErrorResult> {
  const fingerprint = errorFingerprint(report);
  const updated = await client.execute({
    sql: `UPDATE telemetry_errors
          SET count = count + 1, last_seen = MAX(last_seen, ?), message = ?, digest = COALESCE(?, digest), agent = COALESCE(?, agent)
          WHERE fingerprint = ?`,
    args: [now, report.message, report.digest, report.agent, fingerprint],
  });
  if (updated.rowsAffected > 0) return "counted";
  const full = fullUntil.get(client);
  if ((full?.[report.source] ?? Number.NEGATIVE_INFINITY) > now) return "dropped";
  const cap = MAX_ERROR_ROWS_PER_SOURCE[report.source];
  const inserted = await client.execute({
    sql: `INSERT INTO telemetry_errors (fingerprint, source, kind, route, message, digest, agent, count, first_seen, last_seen)
          SELECT ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
          WHERE (SELECT COUNT(*) FROM telemetry_errors WHERE source = ?) < ?
          ON CONFLICT(fingerprint) DO UPDATE SET count = count + 1, last_seen = MAX(last_seen, excluded.last_seen)`,
    args: [fingerprint, report.source, report.kind, report.route, report.message, report.digest, report.agent, now, now, report.source, cap],
  });
  if (inserted.rowsAffected > 0) return "added";
  fullUntil.set(client, { ...full, [report.source]: now + FULL_SOURCE_RECHECK_MS });
  return "dropped";
}

/**
 * Adds one view to today's count for `route` (and to its mobile count when
 * `mobile`), up to MAX_VIEWS_PER_ROUTE_PER_DAY: past the ceiling the upsert
 * writes nothing. Returns whether the view was counted.
 */
export async function recordView(client: Client, view: { route: string; mobile: boolean }, now: number): Promise<boolean> {
  const result = await client.execute({
    sql: `INSERT INTO telemetry_views (day, route, views, mobile) VALUES (?, ?, 1, ?)
          ON CONFLICT(day, route) DO UPDATE SET views = views + 1, mobile = mobile + excluded.mobile
          WHERE telemetry_views.views < ?`,
    args: [dayKey(now), view.route, view.mobile ? 1 : 0, MAX_VIEWS_PER_ROUTE_PER_DAY],
  });
  return result.rowsAffected > 0;
}

/** Deletes error fingerprints not seen for 30 days and view counts older than 180 days. */
export async function pruneTelemetry(client: Client, now: number): Promise<{ errors: number; views: number }> {
  const errors = await client.execute({ sql: "DELETE FROM telemetry_errors WHERE last_seen < ?", args: [now - ERROR_RETENTION_MS] });
  const views = await client.execute({
    sql: "DELETE FROM telemetry_views WHERE day < ?",
    args: [dayKey(now - VIEW_RETENTION_DAYS * DAY_MS)],
  });
  return { errors: errors.rowsAffected, views: views.rowsAffected };
}

/**
 * A gate that runs pruneTelemetry at most once per `intervalMs`. The slot is
 * taken before the delete runs, so a failing prune is retried an hour later,
 * not on every write.
 */
export function createPruneGate(intervalMs = PRUNE_INTERVAL_MS) {
  let lastRun = Number.NEGATIVE_INFINITY;
  return async function maybePrune(client: Client, now: number): Promise<boolean> {
    if (now - lastRun < intervalMs) return false;
    lastRun = now;
    await pruneTelemetry(client, now);
    return true;
  };
}
