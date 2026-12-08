import type { Client } from "@libsql/client";
import type { NextRequest } from "next/server";
import { finishSignIn, parseIntent } from "@/app/api/auth/finish";
import { emailLimitKey, limitKeyHash, peekAuthEvents, recordAuthEvent } from "@/lib/auth/counters";
import { authLimits } from "@/lib/auth/limits";
import { authSecret, getCurrentUser } from "@/lib/auth/session";
import { checkLoginCode } from "@/lib/auth/store";
import { normaliseEmail } from "@/lib/auth/validate";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAY = 24 * 3_600_000;
/** Wrong tries per email per day, across all networks and server instances (on top of 5 per code). */
const WRONG_TRIES_PER_EMAIL_PER_DAY = 20;

const MESSAGES = {
  wrong: "That code is not right. Check the email and try again.",
  expired: "That code has expired. Ask for a new one.",
  too_many_attempts: "Too many wrong tries. Ask for a new code.",
  missing: "No active code for this email. Ask for a new one.",
} as const;

const TOO_MANY_WRONG = "Too many wrong tries for this email. Try again later.";

/**
 * POST /api/auth/email/verify { email, code, intent?: "signin" | "link" }
 *
 * "signin" (default) signs into the email's own account, creating it on first
 * use, and replaces any session this browser had. "link" adds the email to
 * the signed-in account (401 without a session; 409 when another account owns
 * the email or this account already has a different one). Answers
 * { user, created }.
 *
 * Wrong tries are capped per email (normalised, see emailLimitKey) per day:
 * in memory first, then in the database, checked before the code is.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, 1_024);
  if (!body.ok) return body.response;
  const value = body.value as { email?: unknown; code?: unknown; intent?: unknown } | null;
  const email = normaliseEmail(value?.email);
  const code = typeof value?.code === "string" ? value.code.replace(/\s/g, "") : "";
  if (!email || !/^\d{6}$/.test(code)) return jsonError(400, "Enter the 6-digit code from the email.");
  const intent = parseIntent(value?.intent);
  if (!intent) return jsonError(400, "Unknown sign-in intent.");

  let secret: string;
  try {
    secret = authSecret();
  } catch {
    return jsonError(503, "Email sign-in is not set up on this server yet.");
  }

  const hit = authLimits.hit(`email-verify:ip:${clientNetwork(request)}`, 30, 15 * 60_000);
  if (!hit.ok) return jsonError(429, "Too many tries. Wait a few minutes.", {}, hit.retryAfterSeconds);
  const limitKey = emailLimitKey(email);
  const emailKey = `email-verify:to:${limitKey}`;
  const perEmail = authLimits.peek(emailKey, WRONG_TRIES_PER_EMAIL_PER_DAY, DAY);
  if (!perEmail.ok) return jsonError(429, TOO_MANY_WRONG, {}, perEmail.retryAfterSeconds);

  // Linking needs a session; check before the code is used up.
  const current = intent === "link" ? await getCurrentUser() : null;
  if (intent === "link" && !current) return jsonError(401, "Sign in first.");

  let client: Client;
  const counterKey = limitKeyHash(limitKey, secret);
  try {
    client = await db();
    const shared = await peekAuthEvents(client, "wrong", counterKey, WRONG_TRIES_PER_EMAIL_PER_DAY, DAY);
    if (!shared.ok) return jsonError(429, TOO_MANY_WRONG, {}, shared.retryAfterSeconds);
  } catch (error) {
    console.warn("[auth] database unavailable for a sign-in check:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Sign-in is unavailable right now. Try again in a minute.");
  }

  const check = await checkLoginCode(client, email, code, secret);
  if (check !== "ok") {
    if (check === "wrong" || check === "too_many_attempts") {
      authLimits.record(emailKey, DAY);
      await recordAuthEvent(client, "wrong", counterKey).catch(() => undefined);
    }
    return jsonError(check === "wrong" ? 400 : 410, MESSAGES[check]);
  }
  return finishSignIn(client, { email }, intent, current);
}
