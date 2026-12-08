import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db/client";
import { jsonError, readJsonRequest } from "@/lib/http/request";
import { agentLabel } from "@/lib/telemetry/agent";
import {
  DAY_WINDOW_MS,
  ERROR_GLOBAL_DAILY_LIMIT,
  ERROR_GLOBAL_LIMIT,
  ERROR_LIMIT,
  networkKey,
  telemetryLimits,
  WINDOW_MS,
} from "@/lib/telemetry/limits";
import { normaliseRoute } from "@/lib/telemetry/route";
import { cleanDigest, errorKind, isFrameworkSignal, scrubMessage } from "@/lib/telemetry/scrub";
import { recordError } from "@/lib/telemetry/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4_096;

function noContent() {
  return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/**
 * POST /api/telemetry/error { kind?, message?, digest?, route? } — one error
 * the visitor's browser showed (app/error.tsx, app/global-error.tsx).
 * Same-origin JSON, at most 4 KB, 30 a minute per network, 60 a minute and
 * 1,000 a day overall (per instance); at most one write each, and none for a
 * new fingerprint once the client cap is full. The message is scrubbed and
 * truncated again here (the browser already did, but its copy is not
 * trusted), the route is reduced to a template and the user agent to
 * "Chrome · mobile". Retention runs from the scheduled cleanup, not here.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, MAX_BODY_BYTES);
  if (!body.ok) return body.response;
  const value = body.value as { kind?: unknown; message?: unknown; digest?: unknown; route?: unknown } | null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return jsonError(400, "Send an error report.");
  const limit = telemetryLimits.hitAll([
    [`error:${networkKey(request)}`, ERROR_LIMIT, WINDOW_MS],
    ["error:all", ERROR_GLOBAL_LIMIT, WINDOW_MS],
    ["error:all-day", ERROR_GLOBAL_DAILY_LIMIT, DAY_WINDOW_MS],
  ]);
  if (!limit.ok) return jsonError(429, "Too many error reports.", {}, limit.retryAfterSeconds);
  if (isFrameworkSignal(value.digest, value.message)) return noContent();

  try {
    await recordError(
      await db(),
      {
        source: "client",
        kind: errorKind(value.kind),
        message: scrubMessage(value.message) || "(no message)",
        route: normaliseRoute(value.route),
        digest: cleanDigest(value.digest),
        agent: agentLabel(request.headers.get("user-agent")),
      },
      Date.now(),
    );
  } catch {
    // Reporting is best effort: never turn one error into two.
  }
  return noContent();
}
