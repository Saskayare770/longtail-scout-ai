import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { CRON_BUDGET_MS, runAlertCheck } from "@/lib/alerts/worker";
import { jsonError, jsonOk } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Prices must be fresh on every run: never serve them from the fetch cache here.
export const fetchCache = "force-no-store";
export const maxDuration = 60;

const MIN_SECRET_LENGTH = 16;

function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * GET /api/cron/alerts — runs one alert check, for serverless hosts where the
 * in-process timer cannot run (e.g. a Vercel cron every 5 minutes). Requires
 * `Authorization: Bearer <CRON_SECRET>`; answers 404 when CRON_SECRET is not
 * set (or shorter than 16 characters). The run stops starting work after
 * CRON_BUDGET_MS (45 s, inside maxDuration) and always frees its lease.
 * Returns the run summary { users, tokens, fired, pushed, unconfirmed,
 * capped, failedBatches, deferred, skipped }. Schedule it every
 * ALERT_INTERVAL_MINUTES: runs closer together than that answer "busy".
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < MIN_SECRET_LENGTH) return jsonError(404, "Not found.");
  if (!sameSecret(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) return jsonError(401, "Not authorized.");
  return jsonOk(await runAlertCheck(Date.now(), { budgetMs: CRON_BUDGET_MS }));
}
