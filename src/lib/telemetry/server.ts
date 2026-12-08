import "server-only";
import { db } from "@/lib/db/client";
import { agentLabel, headerValue } from "@/lib/telemetry/agent";
import { SERVER_ERROR_LIMIT, telemetryLimits, WINDOW_MS } from "@/lib/telemetry/limits";
import { normaliseRoute, OTHER_ROUTE, routeFromRoutePath } from "@/lib/telemetry/route";
import { cleanDigest, errorKind, isFrameworkSignal, scrubMessage } from "@/lib/telemetry/scrub";
import { recordError, type ErrorReport } from "@/lib/telemetry/store";

/** Longest a telemetry write may hold up Next's error path. */
const WRITE_DEADLINE_MS = 3_000;

type ErrorRequest = { path: string; method: string; headers: Record<string, string | string[] | undefined> };
type ErrorContext = { routerKind: string; routePath: string; routeType: string };

/**
 * The report for one server error, or null when it is not a failure (Next's
 * notFound()/redirect() signals). Pure apart from reading the error object.
 * Route: the template Next reports (routePath), else the request path
 * normalised; never the raw path or its query.
 */
export function serverErrorReport(error: unknown, request: ErrorRequest, context: ErrorContext): ErrorReport | null {
  const value = (typeof error === "object" && error !== null ? error : { message: String(error) }) as {
    name?: unknown;
    message?: unknown;
    digest?: unknown;
  };
  if (isFrameworkSignal(value.digest, value.message)) return null;
  const fromContext = routeFromRoutePath(context?.routePath);
  const route = fromContext ?? normaliseRoute(request?.path);
  const agent = request?.headers ? agentLabel(headerValue(request.headers["user-agent"])) : null;
  return {
    source: "server",
    kind: errorKind(value.name),
    message: scrubMessage(value.message) || "(no message)",
    route: route || OTHER_ROUTE,
    digest: cleanDigest(value.digest),
    agent,
  };
}

let lastWarningAt = 0;

/** At most one warning a minute, message only (no connection strings, no request data). */
function warn(error: unknown): void {
  const now = Date.now();
  if (now - lastWarningAt < 60_000) return;
  lastWarningAt = now;
  console.warn("[telemetry] could not record a server error:", error instanceof Error ? error.name : "unknown error");
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`telemetry write took longer than ${ms} ms`)), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  promise.catch(() => undefined);
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Records a server-side request error (see onRequestError in
 * src/instrumentation.ts): at most SERVER_ERROR_LIMIT a minute per instance,
 * one write each. Never throws.
 */
export async function recordServerError(
  error: unknown,
  request: { path: string; method: string; headers: Record<string, string | string[] | undefined> },
  context: { routerKind: string; routePath: string; routeType: string },
): Promise<void> {
  try {
    const report = serverErrorReport(error, request, context);
    if (!report) return;
    if (!telemetryLimits.hit("server-error:all", SERVER_ERROR_LIMIT, WINDOW_MS).ok) return;
    await withDeadline(
      (async () => {
        await recordError(await db(), report, Date.now());
      })(),
      WRITE_DEADLINE_MS,
    );
  } catch (failure) {
    warn(failure);
  }
}
