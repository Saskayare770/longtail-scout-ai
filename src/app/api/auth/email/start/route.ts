import type { Client } from "@libsql/client";
import type { NextRequest } from "next/server";
import { emailLimitKey, limitKeyHash, networkKeyHash, refundAuthEvent, reserveAuthEvent, type Reservation } from "@/lib/auth/counters";
import { sixDigitCode } from "@/lib/auth/crypto";
import { authLimits, type LimitSpec } from "@/lib/auth/limits";
import { mailFailureSummary, MailNotConfiguredError, sendLoginCode } from "@/lib/auth/mailer";
import { authSecret } from "@/lib/auth/session";
import { storeLoginCode } from "@/lib/auth/store";
import { normaliseEmail } from "@/lib/auth/validate";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The SMTP timeouts in mailer.ts (8 s connect, 8 s greeting, 15 s socket) fit inside this.
export const maxDuration = 30;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Codes per visitor network (IPv4 address or IPv6 /64, see clientNetwork), whatever the addresses.
 * Not lower: mobile carriers (CGNAT) put many people behind one IPv4 address.
 */
const SENDS_PER_NETWORK: readonly (readonly [number, number])[] = [
  [20, HOUR],
  [60, DAY],
];
/** Codes per email address (normalised, see emailLimitKey). */
const SENDS_PER_EMAIL: readonly (readonly [number, number])[] = [
  [5, HOUR],
  [15, DAY],
];
/** Whole-site sends, well under Gmail's ~500 recipients a day. Counted only for codes actually sent. */
const SENDS_SITE_WIDE: readonly (readonly [number, number])[] = [
  [100, HOUR],
  [400, DAY],
];

const GLOBAL_KEYS = ["email-send:all:hour", "email-send:all:day"] as const;

const TOO_MANY_CODES = "Too many codes requested. Try again later.";
const BUSY = "Email sign-in is busy right now. Try again later.";

/** Gives back reserved database events when no code was sent (best effort: a lost refund only makes a cap stricter for a while). */
async function refundEvents(client: Client, ids: readonly number[]): Promise<void> {
  await Promise.all(ids.map((id) => refundAuthEvent(client, id).catch(() => undefined)));
}

/**
 * POST /api/auth/email/start { email } — sends a 6-digit sign-in code.
 * The answer is the same whether or not an account exists (no enumeration).
 *
 * Limits: first the in-memory limiter (per network, per email, site-wide;
 * cheap, per instance), then the database (src/lib/auth/counters.ts), which
 * every instance shares, each cap checked and counted in one statement
 * BEFORE anything is sent:
 * 1. per network ("send_net", keyed hash of clientNetwork, never the IP):
 *    20 an hour and 60 a day, so one visitor cannot use up the site-wide
 *    budget (and the mailbox's sending limit) by spreading requests across
 *    server instances;
 * 2. per email 5 an hour and 15 a day, site-wide 100 an hour and 400 a day
 *    ("send").
 * When step 2 refuses, step 1 is given back; a send that fails is refunded
 * everywhere.
 *
 * Order: limits → generate → send → store. A code is stored (replacing the
 * pending one) only after it was really sent, so a failed send never
 * invalidates a code that is already in someone's inbox.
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

  // Aliases of one mailbox (a+1@…, a.b@gmail.com) share one limit; the code still goes to the address as typed.
  const limitKey = emailLimitKey(email);
  const network = clientNetwork(request);
  const limits: LimitSpec[] = [
    [`email-start:ip:${network}`, SENDS_PER_NETWORK[0][0], SENDS_PER_NETWORK[0][1]],
    [`email-start:to:${limitKey}`, SENDS_PER_EMAIL[0][0], SENDS_PER_EMAIL[0][1]],
    [`email-start:to-day:${limitKey}`, SENDS_PER_EMAIL[1][0], SENDS_PER_EMAIL[1][1]],
    [GLOBAL_KEYS[0], SENDS_SITE_WIDE[0][0], SENDS_SITE_WIDE[0][1]],
    [GLOBAL_KEYS[1], SENDS_SITE_WIDE[1][0], SENDS_SITE_WIDE[1][1]],
  ];
  const allowed = authLimits.hitAll(limits);
  if (!allowed.ok) {
    if ((GLOBAL_KEYS as readonly string[]).includes(allowed.key)) return jsonError(503, BUSY, {}, allowed.retryAfterSeconds);
    return jsonError(429, TOO_MANY_CODES, {}, allowed.retryAfterSeconds);
  }
  // The global send budget was reserved above; give it back when nothing was sent.
  const refundGlobal = () => GLOBAL_KEYS.forEach((key) => authLimits.refund(key));

  let client: Client | null = null;
  let networkEvent: number | null = null;
  let reservation: Reservation;
  try {
    client = await db(); // fail before sending if the code could not be stored anyway
    const perNetwork = await reserveAuthEvent(client, {
      kind: "send_net",
      key: networkKeyHash(network, secret),
      perKey: SENDS_PER_NETWORK,
    });
    if (!perNetwork.ok) {
      refundGlobal();
      return jsonError(429, TOO_MANY_CODES, {}, perNetwork.retryAfterSeconds);
    }
    networkEvent = perNetwork.id;
    reservation = await reserveAuthEvent(client, {
      kind: "send",
      key: limitKeyHash(limitKey, secret),
      perKey: SENDS_PER_EMAIL,
      global: SENDS_SITE_WIDE,
    });
  } catch (error) {
    refundGlobal();
    if (client && networkEvent !== null) await refundEvents(client, [networkEvent]);
    console.warn("[auth] database unavailable for a sign-in code:", error instanceof Error ? error.message : String(error));
    return jsonError(503, "Sign-in is unavailable right now. Try again in a minute.");
  }
  if (!reservation.ok) {
    refundGlobal();
    await refundEvents(client, [networkEvent]);
    if (reservation.scope === "all") return jsonError(503, BUSY, {}, reservation.retryAfterSeconds);
    return jsonError(429, TOO_MANY_CODES, {}, reservation.retryAfterSeconds);
  }

  const code = sixDigitCode();
  try {
    await sendLoginCode(email, code); // "sent", or "logged" for opt-in local testing
  } catch (error) {
    refundGlobal();
    await refundEvents(client, [networkEvent, reservation.id]);
    if (error instanceof MailNotConfiguredError) return jsonError(503, error.message);
    // Code and SMTP status only: nodemailer's message can quote the recipient.
    console.warn("[auth] could not send a sign-in code:", mailFailureSummary(error));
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
