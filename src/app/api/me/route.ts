import type { NextRequest } from "next/server";
import { authLimits } from "@/lib/auth/limits";
import { clearSessionCookie, getCurrentUser, getCurrentUserStrict, sessionToken } from "@/lib/auth/session";
import { deleteOtherSessions, deleteUser, getUserById, unlinkIdentity, updateName } from "@/lib/auth/store";
import { normaliseName } from "@/lib/auth/validate";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HOUR = 3_600_000;

/**
 * GET /api/me — the signed-in user, or { user: null } when signed out. A 503
 * means the account could not be checked (slow or unavailable database), which
 * is not the same as signed out.
 */
export async function GET() {
  try {
    return jsonOk({ user: await getCurrentUserStrict() });
  } catch {
    return jsonError(503, "Your account could not be checked right now. Try again shortly.");
  }
}

/** Profile changes (name, unlink) per account per hour. */
const PROFILE_CHANGES_PER_HOUR = 30;

/**
 * PATCH /api/me { name? , unlink? } — change the display name, or remove the
 * email or wallet from the account (never the last way to sign in).
 * 30 an hour per account; a change to what is already stored writes nothing.
 */
export async function PATCH(request: NextRequest) {
  const body = await readJsonRequest(request, 1_024);
  if (!body.ok) return body.response;
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const value = (body.value ?? {}) as { name?: unknown; unlink?: unknown };
  if (value.unlink !== undefined && value.unlink !== "email" && value.unlink !== "wallet") return jsonError(400, "Unknown sign-in method.");
  const name = value.name === undefined ? null : normaliseName(value.name);
  if (name && !name.ok) return jsonError(400, "Names can be up to 40 characters.");
  const hit = authLimits.hit(`profile:${user.id}`, PROFILE_CHANGES_PER_HOUR, HOUR);
  if (!hit.ok) return jsonError(429, "Too many profile changes. Try again later.", {}, hit.retryAfterSeconds);
  const client = await db();

  // Nothing to remove (already gone): no write, and no sessions are ended.
  if ((value.unlink === "email" || value.unlink === "wallet") && user[value.unlink]) {
    const done = await unlinkIdentity(client, user.id, value.unlink);
    if (!done) return jsonError(409, "Keep at least one way to sign in.");
    // A removed sign-in method may be how someone else got in: end every other session of this account
    // (their alert devices go with them, so a stolen session stops receiving notifications).
    await deleteOtherSessions(client, user.id, await sessionToken());
  }
  if (name?.ok && name.value !== user.name) await updateName(client, user.id, name.value);
  return jsonOk({ user: await getUserById(client, user.id) });
}

/** DELETE /api/me { confirm: "DELETE" } — deletes the account and everything stored for it. */
export async function DELETE(request: NextRequest) {
  const body = await readJsonRequest(request, 256);
  if (!body.ok) return body.response;
  if ((body.value as { confirm?: unknown } | null)?.confirm !== "DELETE") return jsonError(400, "Confirm with DELETE.");
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  await deleteUser(await db(), user.id);
  const response = jsonOk({ ok: true });
  clearSessionCookie(response);
  return response;
}
