import { getVapidKeys, vapidKeysFromEnv } from "@/lib/alerts/push";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/push/key → { publicKey } — the VAPID application server key
 * (base64url) that browsers pass to pushManager.subscribe(). Public; the
 * private key never leaves the server.
 */
export async function GET() {
  try {
    const keys = vapidKeysFromEnv() ?? (await getVapidKeys(await db()));
    return jsonOk({ publicKey: keys.publicKey });
  } catch (error) {
    console.warn("[alerts] push key unavailable:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Notifications are unavailable right now. Try again shortly.");
  }
}
