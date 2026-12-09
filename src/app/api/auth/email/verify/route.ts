import type { Client } from "@libsql/client";
import type { NextRequest } from "next/server";
import { finishSignIn, parseIntent } from "@/app/api/auth/finish";
import { emailLimitKey, limitKeyHash, peekAuthEvents, recordAuthEvent } from "@/lib/auth/counters";
import { authLimits } from "@/lib/auth/limits";
import { authSecret, getCurrentUser } from "@/lib/auth/session";
import { checkLoginCode, type CodeCheck } from "@/lib/auth/store";
import { normaliseEmail } from "@/lib/auth/validate";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAY = 24 * 3_600_000;
/**
 * Wrong tries per email per day, across all networks and server instances;
 * past it a wrong code answers 429 instead of 400/410. It never blocks a
 * correct code (see POST).
 */
const WRONG_TRIES_PER_EMAIL_PER_DAY = 20;

const MESSAGES = {
  wrong: "That code is not right. Check the email and try again.",
  expired: "That code has expired. Ask for a new one.",
  too_many_attempts: "Too many wrong tries. Ask for a new code.",
  missing: "No active code for this email. Ask for a new one.",
} as const;

const TOO_MANY_WRONG = "Too many wrong tries for this email. Try again later.";

/**
 * Records a wrong try for this mailbox (in memory and in the database, keyed
 * hash only) and says whether earlier wrong tries had already reached the
 * daily cap. The database count is shared by every instance; this process's
 * memory answers only when the database read fails.
 */
async function recordWrongTry(client: Client, limitKey: string, secret: string): Promise<{ retryAfterSeconds: number } | null> {
  const memoryKey = `email-verify:to:${limitKey}`;
  const counterKey = limitKeyHash(limitKey, secret);
  const local = authLimits.peek(memoryKey, WRONG_TRIES_PER_EMAIL_PER_DAY, DAY);
  authLimits.record(memoryKey, DAY);
  const shared = await peekAuthEvents(client, "wrong", counterKey, WRONG_TRIES_PER_EMAIL_PER_DAY, DAY).catch(() => local);
  await recordAuthEvent(client, "wrong", counterKey).catch(() => undefined);
  return shared.ok ? null : { retryAfterSeconds: shared.retryAfterSeconds };
}

/**
 * POST /api/auth/email/verify { email, code, intent?: "signin" | "link" }
 *
 * "signin" (default) signs into the email's own account, creating it on first
 * use, and replaces any session this browser had. "link" adds the email to
 * the signed-in account (401 without a session; 409 when another account owns
 * the email or this account already has a different one). Answers
 * { user, created }.
 *
 * Limits: tries per network (in memory, 30 per 15 minutes) before anything
 * else. Then the code is checked FIRST, so a correct code always signs in.
 * Wrong tries are still recorded per email (normalised, see emailLimitKey;
 * aliases combined), and once a mailbox has WRONG_TRIES_PER_EMAIL_PER_DAY of
 * them, further wrong codes answer 429. Checking that cap before the code
 * would let anyone who knows an address lock its owner out of email sign-in
 * for a day by entering wrong codes for it.
 *
 * Guessing stays bounded without blocking the owner: each code allows
 * CODE_MAX_ATTEMPTS (5) tries and is then destroyed (checkLoginCode), and a
 * mailbox gets at most 15 codes a day (email/start, in the database), so at
 * most 75 guesses a day per mailbox at 1 in 10^6 each.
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

  // Linking needs a session; check before the code is used up.
  const current = intent === "link" ? await getCurrentUser() : null;
  if (intent === "link" && !current) return jsonError(401, "Sign in first.");

  let client: Client;
  let check: CodeCheck;
  try {
    client = await db();
    check = await checkLoginCode(client, email, code, secret);
  } catch (error) {
    console.warn("[auth] database unavailable for a sign-in check:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Sign-in is unavailable right now. Try again in a minute.");
  }

  // A correct code signs in whatever the wrong-try count (see above).
  if (check === "ok") return finishSignIn(client, { email }, intent, current);
  if (check === "wrong" || check === "too_many_attempts") {
    const capped = await recordWrongTry(client, emailLimitKey(email), secret);
    if (capped) return jsonError(429, TOO_MANY_WRONG, {}, capped.retryAfterSeconds);
  }
  return jsonError(check === "wrong" ? 400 : 410, MESSAGES[check]);
}
