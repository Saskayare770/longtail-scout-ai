import type { NextRequest } from "next/server";
import { countUnread, listAlertEvents, MAX_EVENTS_PER_USER } from "@/lib/alerts/store";
import { authLimits } from "@/lib/auth/limits";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 50;

/**
 * GET /api/me/alerts?limit=50 → { events: [{ id, tokenId, kind, title, body,
 * url, price, threshold, direction, createdAt, read }], unread } — the
 * caller's in-app alert list, newest first (limit 1–100). `direction` is
 * "up" (price_above, upward 24h move) or "down" (price_below, downward move).
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const hit = authLimits.hit(`alerts-list:${user.id}`, 120, 60_000);
  if (!hit.ok) return jsonError(429, "Checking alerts too often. Try again shortly.", {}, hit.retryAfterSeconds);

  const raw = request.nextUrl.searchParams.get("limit");
  const parsed = raw === null ? DEFAULT_LIMIT : Number(raw);
  const limit = Number.isInteger(parsed) ? Math.min(MAX_EVENTS_PER_USER, Math.max(1, parsed)) : DEFAULT_LIMIT;
  try {
    const client = await db();
    const [events, unread] = await Promise.all([listAlertEvents(client, user.id, limit), countUnread(client, user.id)]);
    return jsonOk({ events, unread });
  } catch (error) {
    console.warn("[alerts] could not list alerts:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Alerts are unavailable right now. Try again shortly.");
  }
}
