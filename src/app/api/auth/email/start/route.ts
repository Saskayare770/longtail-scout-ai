import type { Client } from "@libsql/client";
import type { NextRequest } from "next/server";
import { sixDigitCode } from "@/lib/auth/crypto";
import { authLimits, type LimitSpec } from "@/lib/auth/limits";
import { MailNotConfiguredError, sendLoginCode } from "@/lib/auth/mailer";
import { authSecret } from "@/lib/auth/session";
import { storeLoginCode } from "@/lib/auth/store";
import { normaliseEmail } from "@/lib/auth/validate";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Whole-site sends, kept under Gmail's sending limits. Counted only for codes actually sent. */
const GLOBAL_KEYS = ["email-send:all:hour", "email-send:all:day"] as const;

/**
 * POST /api/auth/email/start { email } — sends a 6-digit sign-in code.
 * The answer is the same whether or not an account exists (no enumeration).
 *
 * Order: generate → send → store. A code is stored (replacing the pending
 * one) only after it was really sent, so a failed send never invalidates a
 * code that is already in someone's inbox.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonRequest(request, 1_024);
  if (!body.ok) return body.response;
  const email = normaliseEmail((body.value as { email?: unknown } | null)?.email);
  if (!email) return jsonError(400, "Enter a valid email address.");

  let secret: string;
  try {
    secret = authSecret();
  } catch (error) {
    console.warn("[auth] email sign-in is not configured:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Email sign-in is not set up on this server yet.");
  }

  const limits: LimitSpec[] = [
    [`email-start:ip:${clientNetwork(request)}`, 10, HOUR],
    [`email-start:to:${email}`, 5, HOUR],
    [`email-start:to-day:${email}`, 15, DAY],
    [GLOBAL_KEYS[0], 100, HOUR],
    [GLOBAL_KEYS[1], 400, DAY],
  ];
  const allowed = authLimits.hitAll(limits);
  if (!allowed.ok) {
    if ((GLOBAL_KEYS as readonly string[]).includes(allowed.key)) {
      return jsonError(503, "Email sign-in is busy right now. Try again later.", {}, allowed.retryAfterSeconds);
    }
    return jsonError(429, "Too many codes requested. Try again later.", {}, allowed.retryAfterSeconds);
  }
  // The global send budget was reserved above; give it back when nothing was sent.
  const refundGlobal = () => GLOBAL_KEYS.forEach((key) => authLimits.refund(key));

  let client: Client;
  try {
    client = await db(); // fail before sending if the code could not be stored anyway
  } catch (error) {
    refundGlobal();
    console.warn("[auth] database unavailable for a sign-in code:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Sign-in is unavailable right now. Try again in a minute.");
  }

  const code = sixDigitCode();
  try {
    await sendLoginCode(email, code); // "sent", or "logged" for opt-in local testing
  } catch (error) {
    refundGlobal();
    if (error instanceof MailNotConfiguredError) return jsonError(503, error.message);
    console.warn("[auth] could not send a sign-in code:", error instanceof Error ? error.message : String(error));
    return jsonError(502, "The code could not be sent. Try again in a minute.");
  }

  try {
    await storeLoginCode(client, email, code, secret);
  } catch (error) {
    console.warn("[auth] could not store a sign-in code:", error instanceof Error ? error.message : String(error));
    return jsonError(502, "The code could not be saved. Ask for a new one in a minute.");
  }
  return jsonOk({ ok: true });
}
