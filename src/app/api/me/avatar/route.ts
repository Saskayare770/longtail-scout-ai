import type { NextRequest } from "next/server";
import { AVATAR_MAX_BYTES, sniffImageType } from "@/lib/auth/image";
import { authLimits } from "@/lib/auth/limits";
import { getCurrentUser } from "@/lib/auth/session";
import { getUserById, setAvatar } from "@/lib/auth/store";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readCapped, readJsonRequest, sameOrigin } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Photo uploads and removals together, per account per hour. */
const PHOTO_CHANGES_PER_HOUR = 20;

function photoLimit(userId: string) {
  return authLimits.hit(`avatar:${userId}`, PHOTO_CHANGES_PER_HOUR, 3_600_000);
}

/**
 * POST /api/me/avatar (raw PNG/JPEG/WebP body, ≤ 256 KB) — sets the profile
 * photo. The type is taken from the bytes, not the header.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return jsonError(403, "Requests must come from this site.");
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const hit = photoLimit(user.id);
  if (!hit.ok) return jsonError(429, "Too many photo changes. Try again later.", {}, hit.retryAfterSeconds);
  if (!(request.headers.get("content-type") ?? "").startsWith("image/")) return jsonError(415, "Upload a PNG, JPEG or WebP image.");
  const bytes = await readCapped(request, AVATAR_MAX_BYTES);
  if (bytes === null) return jsonError(413, "The photo is too large (max 256 KB).");
  const type = sniffImageType(bytes);
  if (!type) return jsonError(415, "Upload a PNG, JPEG or WebP image.");
  const client = await db();
  await setAvatar(client, user.id, bytes, type);
  return jsonOk({ user: await getUserById(client, user.id) });
}

/**
 * DELETE /api/me/avatar — removes the photo. Shares the 20-an-hour limit with
 * uploads; with no photo stored nothing is written.
 */
export async function DELETE(request: NextRequest) {
  const body = await readJsonRequest(request, 64);
  if (!body.ok) return body.response;
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const hit = photoLimit(user.id);
  if (!hit.ok) return jsonError(429, "Too many photo changes. Try again later.", {}, hit.retryAfterSeconds);
  const client = await db();
  await setAvatar(client, user.id, null, null); // conditional: no row is written when there is no photo
  return jsonOk({ user: await getUserById(client, user.id) });
}
