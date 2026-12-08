import "server-only";
import type { Client } from "@libsql/client";
import type { NextResponse } from "next/server";
import { reserveAuthEvent } from "@/lib/auth/counters";
import { authLimits } from "@/lib/auth/limits";
import { sessionToken, setSessionCookie } from "@/lib/auth/session";
import { createSession, deleteSession, linkIdentity, signInWith, type Identity, type SignInFailure } from "@/lib/auth/store";
import type { SessionUser } from "@/lib/auth/types";
import { jsonError, jsonOk } from "@/lib/http/request";

/**
 * Shared last step of both verify routes, once the email code or wallet
 * signature has been checked.
 *
 * - intent "signin" (default): signs into the identity's own account
 *   (creating it if sign-ups are open), whatever session the browser had;
 *   the previous session is deleted and a fresh cookie is set.
 * - intent "link": adds the identity to the signed-in account (the caller has
 *   already required a session), only into an empty slot.
 *
 * Both answer { user, created }.
 */
export type Intent = "signin" | "link";

/** The optional `intent` field: missing means "signin"; anything else unknown is null (400). */
export function parseIntent(value: unknown): Intent | null {
  if (value === undefined || value === null) return "signin";
  return value === "signin" || value === "link" ? value : null;
}

/**
 * Global cap on new accounts per hour: in memory first (per instance), then
 * in the database (shared by every instance, src/lib/auth/counters.ts).
 * Existing accounts can always sign in.
 */
export const SIGNUPS_PER_HOUR = 200;
const HOUR = 3_600_000;

function refusal(reason: SignInFailure, kind: "email" | "wallet", retryAfterSeconds?: number): NextResponse {
  switch (reason) {
    case "linked_elsewhere":
      return jsonError(409, `This ${kind} already belongs to another account.`);
    case "slot_taken":
      return jsonError(409, `Remove the current ${kind} first.`);
    case "signups_paused":
      return jsonError(503, "New sign-ups are paused for a moment. Try again later.", {}, retryAfterSeconds);
    case "no_account":
      return jsonError(401, "Sign in first.");
  }
}

export async function finishSignIn(
  client: Client,
  identity: Identity,
  intent: Intent,
  current: SessionUser | null,
): Promise<NextResponse> {
  const kind = "email" in identity ? "email" : "wallet";

  if (intent === "link") {
    if (!current) return jsonError(401, "Sign in first.");
    const linked = await linkIdentity(client, current.id, identity);
    if (!linked.ok) return refusal(linked.reason, kind);
    return jsonOk({ user: linked.user, created: false });
  }

  let retryAfterSeconds: number | undefined;
  const result = await signInWith(client, identity, null, Date.now(), {
    allowCreate: async () => {
      const hit = authLimits.hit("signup:all", SIGNUPS_PER_HOUR, HOUR);
      if (!hit.ok) {
        retryAfterSeconds = hit.retryAfterSeconds;
        return false;
      }
      const shared = await reserveAuthEvent(client, { kind: "signup", key: "all", global: [[SIGNUPS_PER_HOUR, HOUR]] });
      if (!shared.ok) retryAfterSeconds = shared.retryAfterSeconds;
      return shared.ok;
    },
  });
  if (!result.ok) return refusal(result.reason, kind, retryAfterSeconds);

  // A fresh session for the account just proven; the browser's previous one (any account) ends.
  const previous = await sessionToken();
  if (previous) await deleteSession(client, previous).catch(() => undefined);
  const session = await createSession(client, result.user.id);
  const response = jsonOk({ user: result.user, created: result.created });
  setSessionCookie(response, session.token);
  return response;
}
