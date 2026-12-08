import type { NextRequest } from "next/server";
import { markAlertsRead, MAX_EVENTS_PER_USER } from "@/lib/alerts/store";
import { authLimits } from "@/lib/auth/limits";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** POST /api/me/alerts/read { ids: string[] } | { all: true } → { unread } — marks the caller's alerts read. */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, 8_192);
  if (!body.ok) return body.response;
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const hit = authLimits.hit(`alerts-read:${user.id}`, 120, 60_000);
  if (!hit.ok) return jsonError(429, "Too many requests. Try again shortly.", {}, hit.retryAfterSeconds);

  const value = (body.value ?? {}) as { ids?: unknown; all?: unknown };
  let which: string[] | "all";
  if (value.all === true) which = "all";
  else if (
    Array.isArray(value.ids) &&
    value.ids.length <= MAX_EVENTS_PER_USER &&
    value.ids.every((id): id is string => typeof id === "string" && EVENT_ID.test(id))
  ) {
    which = [...new Set(value.ids as string[])];
  } else {
    return jsonError(400, "Send ids (a list of alert ids) or all: true.");
  }
  try {
    return jsonOk({ unread: await markAlertsRead(await db(), user.id, which) });
  } catch (error) {
    console.warn("[alerts] could not mark alerts read:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Alerts are unavailable right now. Try again shortly.");
  }
}
