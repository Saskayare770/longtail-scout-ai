import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db/client";
import { jsonError, readJsonRequest } from "@/lib/http/request";
import { isBotAgent } from "@/lib/telemetry/agent";
import { networkKey, telemetryLimits, VIEW_GLOBAL_LIMIT, VIEW_LIMIT, WINDOW_MS } from "@/lib/telemetry/limits";
import { normaliseRoute } from "@/lib/telemetry/route";
import { recordView } from "@/lib/telemetry/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Small: `{"route":"/token/[slug]","mobile":false}` is ~40 bytes. */
const MAX_BODY_BYTES = 512;

function noContent() {
  return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/**
 * POST /api/telemetry/view { route, mobile } — counts one page view for today.
 * Sent by PageViewBeacon with navigator.sendBeacon (a Blob of type
 * application/json) or fetch keepalive. Same-origin JSON only, at most 512
 * bytes. Bots and visitors who send Do Not Track or Global Privacy Control are
 * skipped (still 204, so nothing is revealed). Only the route template, today's
 * date and a mobile flag are stored; never the address, cookies or user agent.
 * Limits: 120 a minute per network and 600 a minute overall (per instance);
 * the database stops counting a route at 5,000 views a day (one write each
 * at most). Retention runs from the scheduled cleanup, not here.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, MAX_BODY_BYTES);
  if (!body.ok) return body.response;
  if (isBotAgent(request.headers.get("user-agent")) || request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1") {
    return noContent();
  }
  const value = body.value as { route?: unknown; mobile?: unknown } | null;
  if (!value || typeof value !== "object" || typeof value.route !== "string") return jsonError(400, "Send a route.");
  const limit = telemetryLimits.hitAll([
    [`view:${networkKey(request)}`, VIEW_LIMIT, WINDOW_MS],
    ["view:all", VIEW_GLOBAL_LIMIT, WINDOW_MS],
  ]);
  if (!limit.ok) return jsonError(429, "Too many page views.", {}, limit.retryAfterSeconds);

  const route = normaliseRoute(value.route);
  try {
    await recordView(await db(), { route, mobile: value.mobile === true }, Date.now());
  } catch {
    // Counting is best effort: a database problem never surfaces to the visitor.
  }
  return noContent();
}
