import "server-only";
import { db } from "@/lib/db/client";
import { agentLabel, headerValue } from "@/lib/telemetry/agent";
import { normaliseRoute, OTHER_ROUTE, routeFromRoutePath } from "@/lib/telemetry/route";
import { cleanDigest, errorKind, isFrameworkSignal, scrubMessage } from "@/lib/telemetry/scrub";
import { maybePrune, recordError, type ErrorReport } from "@/lib/telemetry/store";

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

/** Records a server-side request error (see onRequestError in src/instrumentation.ts). Never throws. */
export async function recordServerError(
  error: unknown,
  request: { path: string; method: string; headers: Record<string, string | string[] | undefined> },
  context: { routerKind: string; routePath: string; routeType: string },
): Promise<void> {
  try {
    const report = serverErrorReport(error, request, context);
    if (!report) return;
    await withDeadline(
      (async () => {
        const client = await db();
        const now = Date.now();
        await recordError(client, report, now);
        await maybePrune(client, now);
      })(),
      WRITE_DEADLINE_MS,
    );
  } catch (failure) {
    warn(failure);
  }
}
