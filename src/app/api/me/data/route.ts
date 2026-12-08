import type { NextRequest } from "next/server";
import { authLimits } from "@/lib/auth/limits";
import { getCurrentUser } from "@/lib/auth/session";
import { DATA_KINDS, getUserData, putUserData, type DataKind } from "@/lib/auth/store";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/me/data — everything synced for this account (preferences, watchlist, research). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  return jsonOk({ data: await getUserData(await db(), user.id) });
}

/**
 * PUT /api/me/data { kind, data } — replaces one synced item. The browser
 * validates the shape (the same validators it uses for localStorage); the
 * server enforces kind, JSON and size. Saving what is already stored writes
 * nothing, and nothing is stored for an account deleted meanwhile.
 */
export async function PUT(request: NextRequest) {
  const body = await readJsonRequest(request, DATA_KINDS.research + 1_024);
  if (!body.ok) return body.response;
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const hit = authLimits.hit(`data:${user.id}`, 120, 60_000);
  if (!hit.ok) return jsonError(429, "Saving too often. Try again shortly.", {}, hit.retryAfterSeconds);

  const value = body.value as { kind?: unknown; data?: unknown } | null;
  const kind = value?.kind;
  if (typeof kind !== "string" || !Object.hasOwn(DATA_KINDS, kind)) return jsonError(400, "Unknown data kind.");
  const data = value?.data;
  if (data === undefined || (typeof data !== "object" && !Array.isArray(data)) || data === null) return jsonError(400, "Data must be an object or a list.");
  const json = JSON.stringify(data);
  if (json.length > DATA_KINDS[kind as DataKind]) return jsonError(413, "This data is too large to sync.");
  await putUserData(await db(), user.id, kind as DataKind, json);
  return jsonOk({ ok: true });
}
