import { createHmac } from "node:crypto";
import type { Client, InValue } from "@libsql/client";

/**
 * Sign-in limits kept in the database, so they hold across serverless
 * instances and cold starts (the in-memory SlidingWindow in limits.ts stays
 * the cheap first line). Each counted event is one row in `auth_events`
 * (src/lib/db/schema.ts): a code sent (counted twice: per email and site-wide
 * as "send", per network as "send_net"), a wrong code, or a new account.
 * Windows are exact and sliding ("the last 24 hours"), which matters for
 * Gmail's rolling daily sending limit: a fixed window would allow twice the
 * cap around its edge.
 *
 * Checks and the counting write are one statement (INSERT … SELECT … WHERE
 * <every cap holds> RETURNING id), so parallel requests on any number of
 * instances can never exceed a cap. A refused request writes nothing.
 *
 * Keys never hold a readable email or IP address: `emailLimitKey` normalises
 * the address (Gmail-style +tags and gmail.com dots removed, so aliases share
 * one limit) and `limitKeyHash` turns it into a keyed hash; `networkKeyHash`
 * does the same for the visitor's network (IPv4 address or IPv6 /64). Rows
 * older than a day are deleted by the scheduled cleanup
 * (src/lib/db/cleanup.ts), which deletes every kind in AUTH_EVENT_KINDS.
 */

/** "research" counts AI research runs (src/lib/ai/shared-limits.ts): the same atomic windows, shared by every instance. */
export type AuthEventKind = "send" | "send_net" | "wrong" | "signup" | "research";
/** Every kind that is ever written; the cleanup deletes old rows of exactly these. */
export const AUTH_EVENT_KINDS: readonly AuthEventKind[] = ["send", "send_net", "wrong", "signup", "research"];
/** The longest window any cap uses; older rows are no longer needed. */
export const AUTH_EVENT_RETENTION_MS = 24 * 3_600_000;

/** [limit, windowMs] */
export type WindowCap = readonly [limit: number, windowMs: number];

export interface ReserveSpec {
  kind: AuthEventKind;
  /** limitKeyHash(...) for per-email caps, networkKeyHash(...) for per-network caps, or "all". */
  key: string;
  /** Caps on this key's own events. */
  perKey?: readonly WindowCap[];
  /** Caps on every event of this kind together (all keys). */
  global?: readonly WindowCap[];
}

export type Reservation = { ok: true; id: number } | { ok: false; scope: "key" | "all"; retryAfterSeconds: number };

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/**
 * The address a sign-in limit is counted under (never the account's email,
 * which stays as typed): lower case, a "+tag" removed from the local part,
 * and for gmail.com / googlemail.com the dots removed and the domain unified.
 * `normaliseEmail` has already validated and lower-cased the input.
 */
export function emailLimitKey(email: string): string {
  const value = email.trim().toLowerCase();
  const at = value.lastIndexOf("@");
  if (at <= 0) return value;
  let local = value.slice(0, at);
  let domain = value.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (GMAIL_DOMAINS.has(domain)) {
    domain = "gmail.com";
    local = local.replace(/\./g, "") || local;
  }
  return `${local}@${domain}`;
}

/** Keyed hash of a limit key: the database never holds the address itself. */
export function limitKeyHash(limitKey: string, secret: string): string {
  return `email:${createHmac("sha256", secret).update(`auth-limit:${limitKey}`).digest("hex").slice(0, 40)}`;
}

/**
 * Keyed hash of a visitor's network (`clientNetwork(request)`: an IPv4
 * address or an IPv6 /64): the database never holds a readable IP address.
 * Its own input prefix, so it can never equal an email's limitKeyHash.
 */
export function networkKeyHash(network: string, secret: string): string {
  return `net:${createHmac("sha256", secret).update(`auth-net:${network}`).digest("hex").slice(0, 40)}`;
}

interface Check {
  scope: "key" | "all";
  limit: number;
  windowMs: number;
}

function checksOf(spec: ReserveSpec): Check[] {
  return [
    ...(spec.perKey ?? []).map(([limit, windowMs]) => ({ scope: "key" as const, limit, windowMs })),
    ...(spec.global ?? []).map(([limit, windowMs]) => ({ scope: "all" as const, limit, windowMs })),
  ];
}

function countSql(check: Check): string {
  return check.scope === "key"
    ? "SELECT COUNT(*) FROM auth_events WHERE kind = ? AND key = ? AND at > ?"
    : "SELECT COUNT(*) FROM auth_events WHERE kind = ? AND at > ?";
}

function countArgs(check: Check, spec: ReserveSpec, now: number): InValue[] {
  return check.scope === "key" ? [spec.kind, spec.key, now - check.windowMs] : [spec.kind, now - check.windowMs];
}

/**
 * Counts one event for `spec.key` when every cap still allows it, in one
 * atomic statement. On refusal says which side refused ("key": this email or
 * network, "all": the site-wide cap) and when to retry; nothing is written.
 */
export async function reserveAuthEvent(client: Client, spec: ReserveSpec, now = Date.now()): Promise<Reservation> {
  const checks = checksOf(spec);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const args: InValue[] = [spec.kind, spec.key, now];
    const conditions = checks.map((check) => {
      args.push(...countArgs(check, spec, now), check.limit);
      return `(${countSql(check)}) < ?`;
    });
    const result = await client.execute({
      sql: `INSERT INTO auth_events (kind, key, at) SELECT ?, ?, ? WHERE ${conditions.length > 0 ? conditions.join(" AND ") : "1"} RETURNING id`,
      args,
    });
    const row = result.rows[0] as unknown as { id: number | bigint } | undefined;
    if (row) return { ok: true, id: Number(row.id) };
    const refused = await whichRefused(client, spec, checks, now);
    if (refused) return refused;
    // Events aged out between the two statements: try once more.
  }
  return { ok: false, scope: "all", retryAfterSeconds: 1 };
}

/** One read: the first cap that is full (per-key caps first) and when its oldest counted event leaves the window. */
async function whichRefused(client: Client, spec: ReserveSpec, checks: readonly Check[], now: number): Promise<Reservation | null> {
  const args: InValue[] = [];
  const columns = checks.map((check, index) => {
    const where = countSql(check).replace("SELECT COUNT(*) FROM", "FROM");
    args.push(...countArgs(check, spec, now), ...countArgs(check, spec, now));
    return `(SELECT COUNT(*) ${where}) AS n${index}, (SELECT MIN(at) ${where}) AS m${index}`;
  });
  const result = await client.execute({ sql: `SELECT ${columns.join(", ")}`, args });
  const row = (result.rows[0] ?? {}) as unknown as Record<string, unknown>;
  for (const [index, check] of checks.entries()) {
    if (Number(row[`n${index}`] ?? 0) < check.limit) continue;
    const oldest = Number(row[`m${index}`] ?? now);
    return { ok: false, scope: check.scope, retryAfterSeconds: Math.max(1, Math.ceil((oldest + check.windowMs - now) / 1000)) };
  }
  return null;
}

/** Takes back a reserved event (e.g. a code that could not be sent). */
export async function refundAuthEvent(client: Client, id: number): Promise<void> {
  await client.execute({ sql: "DELETE FROM auth_events WHERE id = ?", args: [id] });
}

/** How many events of `kind` `key` has in the last `windowMs` (one read). */
export async function countAuthEvents(client: Client, kind: AuthEventKind, key: string, windowMs: number, now = Date.now()): Promise<number> {
  const result = await client.execute({
    sql: "SELECT COUNT(*) AS n FROM auth_events WHERE kind = ? AND key = ? AND at > ?",
    args: [kind, key, now - windowMs],
  });
  return Number((result.rows[0] as unknown as { n: number } | undefined)?.n ?? 0);
}

/** Counts one event without checking (e.g. a wrong code, after the fact). */
export async function recordAuthEvent(client: Client, kind: AuthEventKind, key: string, now = Date.now()): Promise<void> {
  await client.execute({ sql: "INSERT INTO auth_events (kind, key, at) VALUES (?, ?, ?)", args: [kind, key, now] });
}

/**
 * Whether `key` still has room under `limit` events of `kind` in the last
 * `windowMs` (one read, nothing written). For checks made before an action
 * whose outcome decides whether it counts (wrong codes).
 */
export async function peekAuthEvents(
  client: Client,
  kind: AuthEventKind,
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
  const result = await client.execute({
    sql: "SELECT COUNT(*) AS n, MIN(at) AS oldest FROM auth_events WHERE kind = ? AND key = ? AND at > ?",
    args: [kind, key, now - windowMs],
  });
  const row = result.rows[0] as unknown as { n: number; oldest: number | null } | undefined;
  if (Number(row?.n ?? 0) < limit) return { ok: true };
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((Number(row?.oldest ?? now) + windowMs - now) / 1000)) };
}
