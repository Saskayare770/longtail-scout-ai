import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { CRON_BUDGET_MS, runAlertCheck, type AlertRunSkip } from "@/lib/alerts/worker";
import { runScheduledFactsRefresh } from "@/lib/data/facts/scheduled";
import { runScheduledRealtimeSync, runScheduledWhaleRefresh } from "@/lib/data/whales/scheduled";
import { runScheduledCleanup } from "@/lib/db/cleanup";
import { jsonError, jsonOk } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// No route-wide fetchCache override: price requests set their own short cache (60 s, and quotes older
// than 10 minutes are ignored), and "force-no-store" here would also bypass the shared Data Cache for the
// daily mint map, making every cold instance download /coins/list again.
export const maxDuration = 60;

const MIN_SECRET_LENGTH = 16;

/** Skips that mean the check could not run (the caller should see a failure); "busy" and "paused" are normal. */
const FAILED_SKIPS: ReadonlySet<AlertRunSkip> = new Set<AlertRunSkip>(["database_error", "upstream_error", "not_live"]);

function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** The token of an `Authorization: Bearer <token>` header (scheme case-insensitive, surrounding spaces ignored), or "". */
function bearerToken(header: string | null): string {
  const match = /^bearer[ \t]+(.+)$/i.exec((header ?? "").trim());
  return match ? match[1].trim() : "";
}

/**
 * GET /api/cron/alerts — runs one alert check and, alongside it, one token-facts
 * refresh (listing dates and holder counts for a few coins; src/lib/data/facts)
 * and one whale-trade refresh (a few followed tokens; src/lib/data/whales),
 * and, when real-time trades are on, the Helius webhook's wallet list
 * (src/lib/data/whales/realtime.ts),
 * then the database cleanup
 * (expired codes, sessions, nonces, old counters; src/lib/db/cleanup.ts), for
 * serverless hosts where the in-process timer cannot run: the GitHub Actions
 * workflow every 5 minutes, and Vercel Cron (which sends
 * `Authorization: Bearer <CRON_SECRET>` with a `vercel-cron/…` user agent).
 * Requires that bearer secret; answers 404 when CRON_SECRET is not set (or
 * shorter than 16 characters). The run stops starting work within
 * CRON_BUDGET_MS (30 s, well inside maxDuration) and always frees its lease.
 *
 * Returns the run summary { users, tokens, fired, pushed, unconfirmed,
 * capped, failedBatches, deferred, skipped, facts, whales, realtime }: 200 when it ran or was skipped
 * as "busy"/"paused", 503 when it could not run ("database_error",
 * "upstream_error", "not_live"). Schedule it every ALERT_INTERVAL_MINUTES:
 * runs closer together than that answer "busy".
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < MIN_SECRET_LENGTH) return jsonError(404, "Not found.");
  if (!sameSecret(bearerToken(request.headers.get("authorization")), secret)) return jsonError(401, "Not authorized.");
  // All stay inside their own budgets (30 s, 20 s, 20 s, a few Helius calls) and never throw; the status follows the alert check only.
  const [summary, facts, whales, realtime] = await Promise.all([
    runAlertCheck(Date.now(), { budgetMs: CRON_BUDGET_MS }),
    runScheduledFactsRefresh(),
    runScheduledWhaleRefresh(),
    runScheduledRealtimeSync(),
  ]);
  await runScheduledCleanup(); // bounded (5 s), never throws
  return jsonOk({ ...summary, facts, whales, realtime }, { status: summary.skipped !== null && FAILED_SKIPS.has(summary.skipped) ? 503 : 200 });
}
