import type { NextRequest } from "next/server";
import { getVapidKeys } from "@/lib/alerts/push";
import { deleteSubscription, saveSubscription } from "@/lib/alerts/store";
import { MAX_ENDPOINT_LENGTH, parseSubscriptionBody } from "@/lib/alerts/subscription";
import { sha256Hex } from "@/lib/auth/crypto";
import { authLimits } from "@/lib/auth/limits";
import { getCurrentUser, sessionToken } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const INVALID: Record<"invalid" | "unsupported_endpoint" | "invalid_keys", string> = {
  invalid: "Send a push subscription.",
  unsupported_endpoint: "This browser's push service is not supported.",
  invalid_keys: "The push subscription keys are not valid.",
};

const UNAVAILABLE = "Notifications are unavailable right now. Try again shortly.";

/** sessions.id of the caller's session (the stored SHA-256 of the cookie token), or null when there is no cookie. */
async function currentSessionId(): Promise<string | null> {
  const token = await sessionToken();
  return token ? sha256Hex(token) : null;
}

/**
 * POST /api/me/push { subscription: { endpoint, keys: { p256dh, auth } }, label?, applicationServerKey? }
 * — registers this browser for alert notifications (PushSubscription.toJSON()).
 * Only endpoints on the browser vendors' push services are accepted. The
 * device is bound to the caller's current session (signing out removes it)
 * and to the server key in use; `applicationServerKey` (base64url, optional)
 * is the key the browser subscribed with: 409 { error, code: "stale_key" }
 * when it is not the current one, so the browser subscribes again.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, 4_096);
  if (!body.ok) return body.response;
  const user = await getCurrentUser();
  const sessionId = user ? await currentSessionId() : null;
  if (!user || !sessionId) return jsonError(401, "Sign in first.");
  const hit = authLimits.hit(`push-subscribe:${user.id}`, 30, 3_600_000);
  if (!hit.ok) return jsonError(429, "Too many notification changes. Try again later.", {}, hit.retryAfterSeconds);

  const parsed = parseSubscriptionBody(body.value);
  if (!parsed.ok) return jsonError(400, INVALID[parsed.reason]);
  let saved: boolean;
  try {
    const client = await db();
    const { publicKey } = await getVapidKeys(client);
    if (parsed.applicationServerKey !== null && parsed.applicationServerKey !== publicKey) {
      return jsonError(409, "This device subscribed with an old server key. Turn notifications on again.", { code: "stale_key" });
    }
    saved = await saveSubscription(client, { userId: user.id, sessionId, vapidKey: publicKey }, parsed.subscription, parsed.label);
  } catch (error) {
    console.warn("[alerts] could not save a push subscription:", error instanceof Error ? error.message : String(error));
    return jsonError(503, UNAVAILABLE);
  }
  // The session ended between the check and the save (signed out meanwhile).
  if (!saved) return jsonError(401, "Sign in first.");
  return jsonOk({ ok: true });
}

/** DELETE /api/me/push { endpoint } — stops notifications to one of the caller's own devices. */
export async function DELETE(request: NextRequest) {
  const body = await readJsonRequest(request, 4_096);
  if (!body.ok) return body.response;
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const endpoint = (body.value as { endpoint?: unknown } | null)?.endpoint;
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > MAX_ENDPOINT_LENGTH) {
    return jsonError(400, "Send the endpoint to remove.");
  }
  try {
    await deleteSubscription(await db(), user.id, endpoint);
  } catch (error) {
    console.warn("[alerts] could not remove a push subscription:", error instanceof Error ? error.message : String(error));
    return jsonError(503, UNAVAILABLE);
  }
  return jsonOk({ ok: true });
}
