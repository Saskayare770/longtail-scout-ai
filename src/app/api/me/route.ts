import type { NextRequest } from "next/server";
import { clearSessionCookie, getCurrentUser, getCurrentUserStrict, sessionToken } from "@/lib/auth/session";
import { deleteOtherSessions, deleteUser, getUserById, unlinkIdentity, updateName } from "@/lib/auth/store";
import { normaliseName } from "@/lib/auth/validate";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

/**
 * PATCH /api/me { name? , unlink? } — change the display name, or remove the
 * email or wallet from the account (never the last way to sign in).
 */
export async function PATCH(request: NextRequest) {
  const body = await readJsonRequest(request, 1_024);
  if (!body.ok) return body.response;
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in first.");
  const value = (body.value ?? {}) as { name?: unknown; unlink?: unknown };
  const client = await db();

  if (value.unlink !== undefined) {
    if (value.unlink !== "email" && value.unlink !== "wallet") return jsonError(400, "Unknown sign-in method.");
    const done = await unlinkIdentity(client, user.id, value.unlink);
    if (!done) return jsonError(409, "Keep at least one way to sign in.");
    // A removed sign-in method may be how someone else got in: end every other session of this account
    // (their alert devices go with them, so a stolen session stops receiving notifications).
    if (user[value.unlink]) await deleteOtherSessions(client, user.id, await sessionToken());
  }
  if (value.name !== undefined) {
    const name = normaliseName(value.name);
    if (!name.ok) return jsonError(400, "Names can be up to 40 characters.");
    await updateName(client, user.id, name.value);
  }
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
