import type { NextRequest } from "next/server";
import { deleteSubscriptionsForSession } from "@/lib/alerts/store";
import { clearSessionCookie, sessionToken } from "@/lib/auth/session";
import { deleteAllSessions, deleteSession } from "@/lib/auth/store";
import { db } from "@/lib/db/client";
import { jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout { everywhere?: true } — ends this browser's session,
 * or with `everywhere: true` every session of the account (all devices) and
 * every device registered for alert notifications.
 * The cookie is cleared even when the database cannot be reached.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, 128);
  if (!body.ok) return body.response;
  const everywhere = (body.value as { everywhere?: unknown } | null)?.everywhere;
  if (everywhere !== undefined && typeof everywhere !== "boolean") return jsonError(400, "everywhere must be true or false.");

  let response = jsonOk({ ok: true });
  try {
    const token = await sessionToken();
    if (token) {
      const client = await db();
      if (everywhere) {
        // Alert notifications stop on every device too (looked up through this session, so before it is deleted).
        await deleteSubscriptionsForSession(client, token);
        await deleteAllSessions(client, token);
      } else await deleteSession(client, token);
    }
  } catch (error) {
    console.warn("[auth] could not delete the session on sign-out:", error instanceof Error ? error.message : String(error));
    // Signing out here always works (the cookie goes); say so when other devices could not be signed out.
    if (everywhere) response = jsonError(503, "Signed out here, but other devices could not be signed out. Sign in and try again.");
  } finally {
    clearSessionCookie(response);
  }
  return response;
}
