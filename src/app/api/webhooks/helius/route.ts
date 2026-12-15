import { after, type NextRequest } from "next/server";
import { runWhaleAlerts } from "@/lib/alerts/whale-alerts";
import { deliverySecret, processRealtimeDelivery, realtimeConfig, sameSecret } from "@/lib/data/whales/realtime";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readCapped } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** A delivery holds a few transactions; Helius's own bodies stay far below this. */
const MAX_BODY_BYTES = 2_000_000;

/**
 * POST /api/webhooks/helius — Helius's webhook deliveries for the wallets
 * accounts follow for whale alerts (src/lib/data/whales/realtime.ts).
 *
 * 404 when real-time trades are off here; 403 unless the Authorization header
 * is the secret the site gave Helius (Helius does not retry a 403); 413 for an
 * oversized body. Otherwise it answers 200 at once (Helius expects an answer
 * within a second) and reads the delivery after the answer: counts it, stores
 * the followed wallets' trades of $10K or more and runs the whale alerts.
 */
export async function POST(request: NextRequest) {
  if (!realtimeConfig()) return jsonError(404, "Not found.");
  let client;
  try {
    client = await db();
  } catch {
    return jsonError(503, "Try again later.");
  }
  const now = Date.now();
  let secret: string | null;
  try {
    secret = await deliverySecret(client, now);
  } catch {
    return jsonError(503, "Try again later.");
  }
  if (!secret || !sameSecret(request.headers.get("authorization") ?? "", secret)) return jsonError(403, "Not authorized.");

  const bytes = await readCapped(request, MAX_BODY_BYTES);
  if (bytes === null) return jsonError(413, "Request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    // Sending it again would not help.
    return jsonOk({ ok: true });
  }

  const work = processRealtimeDelivery(client, body, now, {
    alerts: async (database, runNow) => (await runWhaleAlerts(database, runNow)).fired,
  }).then(
    (summary) => {
      if (summary.saved > 0) console.info("[whales] real-time trades:", JSON.stringify(summary));
    },
    (error: unknown) => console.warn("[whales] real-time delivery failed:", error instanceof Error ? error.name : "unknown"),
  );
  try {
    after(work);
  } catch {
    // Outside a request scope (tests): the promise runs on its own.
  }
  return jsonOk({ ok: true });
}
