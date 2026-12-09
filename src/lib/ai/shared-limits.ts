import { createHmac } from "node:crypto";
import type { Client } from "@libsql/client";
import { DEFAULT_LIMITS, type LimitOptions, type Rejection } from "@/lib/ai/limits";
import { countAuthEvents, reserveAuthEvent } from "@/lib/auth/counters";

/**
 * AI research limits that hold across server instances: the per-visitor
 * hourly cap and the site-wide daily cap, kept in the database's auth_events
 * table (kind "research") with the same atomic check-and-count statement as
 * the sign-in limits. On a serverless host the in-memory ResearchLimiter
 * alone would give every warm instance its own allowance.
 *
 * The in-memory limiter stays in front of it: it also handles concurrency
 * and provider pauses, and it is what applies when the database or
 * AUTH_SECRET is unavailable (research keeps working; only the cross-instance
 * guarantee is lost for that moment). Keys are a keyed hash of the hashed
 * visitor, never an address. Rows older than a day are deleted by the
 * scheduled cleanup.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export function researchKeyHash(visitor: string, secret: string): string {
  return `ai:${createHmac("sha256", secret).update(`ai-research:${visitor}`).digest("hex").slice(0, 40)}`;
}

export type SharedReservation = { ok: true; remaining: number } | Rejection;

export interface SharedLimitDeps {
  /** Opens the database (default: the app database). */
  client?: () => Promise<Client>;
  secret?: string;
  now?: number;
}

/**
 * Reserves one research run for the visitor in the shared counts, or says
 * why not. Null when the shared counts cannot be used (no AUTH_SECRET, or the
 * database is unreachable): the caller then relies on the in-memory limits.
 */
export async function reserveSharedResearchRun(
  visitor: string,
  options: LimitOptions = DEFAULT_LIMITS,
  deps: SharedLimitDeps = {},
): Promise<SharedReservation | null> {
  const secret = deps.secret ?? process.env.AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) return null;
  const now = deps.now ?? Date.now();
  try {
    const open = deps.client ?? (async () => (await import("@/lib/db/client")).db());
    const client = await open();
    const key = researchKeyHash(visitor, secret);
    const reservation = await reserveAuthEvent(
      client,
      { kind: "research", key, perKey: [[options.perVisitorPerHour, HOUR_MS]], global: [[options.perDay, DAY_MS]] },
      now,
    );
    if (!reservation.ok) {
      return reservation.scope === "key"
        ? {
            kind: "rate_limited",
            retryAfterSeconds: reservation.retryAfterSeconds,
            message: `You can run ${options.perVisitorPerHour} AI research runs an hour.`,
          }
        : { kind: "quota", retryAfterSeconds: reservation.retryAfterSeconds, message: "Today's AI research budget is used up." };
    }
    const used = await countAuthEvents(client, "research", key, HOUR_MS, now);
    return { ok: true, remaining: Math.max(0, options.perVisitorPerHour - used) };
  } catch (error) {
    console.warn("[ai] shared research limits unavailable; using this instance's limits:", error instanceof Error ? error.message : String(error));
    return null;
  }
}
