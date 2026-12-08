import type { NextRequest } from "next/server";
import { pushToUser } from "@/lib/alerts/push";
import { authLimits } from "@/lib/auth/limits";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TESTS_PER_HOUR = 5;

/**
 * POST /api/me/push/test {} → { sent, failed } — sends a test notification
 * to every device registered for the caller. 5 an hour per account (a call
 * with no registered device is not counted).
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, 256);
  if (!body.ok) return body.response;
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const key = `push-test:${user.id}`;
  const hit = authLimits.hit(key, TESTS_PER_HOUR, 3_600_000);
  if (!hit.ok) return jsonError(429, "Only 5 test notifications an hour. Try again later.", {}, hit.retryAfterSeconds);

  try {
    const result = await pushToUser(await db(), user.id, {
      title: "Test notification",
      body: "Price alerts will appear on this device like this.",
      url: "/alerts",
      tag: "test",
    });
    if (result.sent + result.failed === 0) authLimits.refund(key);
    return jsonOk(result);
  } catch (error) {
    authLimits.refund(key);
    console.warn("[alerts] test notification failed:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Notifications are unavailable right now. Try again shortly.");
  }
}
