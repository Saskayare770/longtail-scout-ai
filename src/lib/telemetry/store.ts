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
/** Retention runs opportunistically on write, at most this often per process. */
export const PRUNE_INTERVAL_MS = 3_600_000;
/** Distinct error fingerprints kept at most; past it only known ones are counted. */
export const MAX_ERROR_ROWS = 2_000;

export type ErrorSource = "server" | "client";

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

/**
 * Counts one occurrence. A known fingerprint gets count + 1 and the latest
 * sample; a new one is added unless the table already holds MAX_ERROR_ROWS
 * fingerprints (a flood of distinct messages cannot grow it without bound).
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
  const inserted = await client.execute({
    sql: `INSERT INTO telemetry_errors (fingerprint, source, kind, route, message, digest, agent, count, first_seen, last_seen)
          SELECT ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
          WHERE (SELECT COUNT(*) FROM telemetry_errors) < ?
          ON CONFLICT(fingerprint) DO UPDATE SET count = count + 1, last_seen = MAX(last_seen, excluded.last_seen)`,
    args: [fingerprint, report.source, report.kind, report.route, report.message, report.digest, report.agent, now, now, MAX_ERROR_ROWS],
  });
  return inserted.rowsAffected > 0 ? "added" : "dropped";
}

/** Adds one view to today's count for `route` (and to its mobile count when `mobile`). */
export async function recordView(client: Client, view: { route: string; mobile: boolean }, now: number): Promise<void> {
  await client.execute({
    sql: `INSERT INTO telemetry_views (day, route, views, mobile) VALUES (?, ?, 1, ?)
          ON CONFLICT(day, route) DO UPDATE SET views = views + 1, mobile = mobile + excluded.mobile`,
    args: [dayKey(now), view.route, view.mobile ? 1 : 0],
  });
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

/** The process-wide gate used by the write paths. */
export const maybePrune = createPruneGate();
