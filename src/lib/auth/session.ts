import "server-only";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { userForSession } from "@/lib/auth/store";
import type { SessionUser } from "@/lib/auth/types";
import { db } from "@/lib/db/client";

/**
 * Name of the httpOnly session cookie; it holds a random token whose SHA-256
 * is the session id. In production it uses the `__Host-` prefix (browsers then
 * insist on Secure, Path=/ and no Domain, so no subdomain can set or shadow
 * it); plain `ltsai_session` in development, where the site runs on http.
 * Every reader and writer goes through this function.
 */
export function sessionCookieName(): string {
  return process.env.NODE_ENV === "production" ? "__Host-ltsai_session" : "ltsai_session";
}

/**
 * Browser-side lifetime of the cookie (400 days, the most browsers allow).
 * It is deliberately long: validity is decided by the database, whose 30-day
 * expiry slides forward daily while the session is used (SESSION_TTL_MS in
 * store.ts). An idle session therefore still ends after 30 days, while an
 * active one is never cut off by a cookie that stopped sliding.
 */
export const SESSION_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 3_600;

/** Longest the page may wait for the session query (not the database opening) before treating the visitor as signed out. */
export const SESSION_LOOKUP_DEADLINE_MS = 1_500;

export async function sessionToken(): Promise<string | null> {
  return (await cookies()).get(sessionCookieName())?.value ?? null;
}

class DeadlineError extends Error {
  constructor(ms: number) {
    super(`timed out after ${ms} ms`);
    this.name = "DeadlineError";
  }
}

/** Resolves like `promise`, or rejects with a DeadlineError after `ms`. The timer never keeps the process alive. */
export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError(ms)), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  // A late failure of the abandoned lookup is expected and must not surface as unhandled.
  promise.catch(() => undefined);
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

let lastWarningAt = 0;

/** At most one warning a minute, message only (never tokens, emails or connection strings). */
function warnSessionLookup(error: unknown): void {
  const now = Date.now();
  if (now - lastWarningAt < 60_000) return;
  lastWarningAt = now;
  const reason = error instanceof DeadlineError ? error.message : error instanceof Error ? error.message : String(error);
  console.warn("[auth] session lookup failed; treating the visitor as signed out:", reason);
}

/**
 * The signed-in user for this request, or null. A database problem or a slow
 * session query (over SESSION_LOOKUP_DEADLINE_MS) means "signed out", never
 * an error page or a stalled render.
 *
 * The deadline covers the session query only. Opening the database (a cold
 * start reads the schema version, or migrates once) has its own deadline in
 * src/lib/db/client.ts, so a cold instance does not sign everybody out.
 */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const token = await sessionToken();
  if (!token) return null;
  try {
    const client = await db();
    return await withDeadline(userForSession(client, token), SESSION_LOOKUP_DEADLINE_MS);
  } catch (error) {
    warnSessionLookup(error);
    return null;
  }
}

/**
 * Like getCurrentUser(), but a slow or failing database throws instead of
 * reading as "signed out". For API callers that must tell the two apart (the
 * browser only drops a device's notifications after a confirmed sign-out).
 */
export async function getCurrentUserStrict(): Promise<SessionUser | null> {
  const token = await sessionToken();
  if (!token) return null;
  const client = await db();
  return withDeadline(userForSession(client, token), 8_000);
}

function cookieOptions() {
  return { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/" };
}

export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(sessionCookieName(), token, { ...cookieOptions(), maxAge: SESSION_COOKIE_MAX_AGE_SECONDS });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(sessionCookieName(), "", { ...cookieOptions(), maxAge: 0 });
}

export function authSecret(): string {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET is missing or too short (set a random value of 32+ characters in .env.local).");
  return secret;
}
