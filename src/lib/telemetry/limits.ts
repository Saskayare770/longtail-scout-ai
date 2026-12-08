import "server-only";
import { sha256Hex } from "@/lib/auth/crypto";
import { SlidingWindow } from "@/lib/auth/limits";
import { clientNetwork } from "@/lib/http/request";

/**
 * Rate limits for the telemetry endpoints (in memory, per process, best
 * effort). Keys use a hash of the visitor's network (IPv4 address or IPv6
 * /64), so not even the limiter's memory holds a readable address; nothing
 * about the network is ever written to the database.
 */
export const telemetryLimits = new SlidingWindow();

export const WINDOW_MS = 60_000;
export const DAY_WINDOW_MS = 24 * 3_600_000;
/** Page views per network per minute. */
export const VIEW_LIMIT = 120;
/** Page views per minute from everyone together (per server instance; the database also caps each route's daily count). */
export const VIEW_GLOBAL_LIMIT = 600;
/** Client error reports per network per minute. */
export const ERROR_LIMIT = 30;
/** Client error reports per minute from everyone together (per server instance). */
export const ERROR_GLOBAL_LIMIT = 60;
/** Client error reports per day from everyone together (per server instance). */
export const ERROR_GLOBAL_DAILY_LIMIT = 1_000;
/** Server errors recorded per minute (per server instance); past it, an outage's flood is not written row by row. */
export const SERVER_ERROR_LIMIT = 120;

export function networkKey(request: { headers: Headers }): string {
  return sha256Hex(`telemetry:${clientNetwork(request)}`).slice(0, 24);
}
