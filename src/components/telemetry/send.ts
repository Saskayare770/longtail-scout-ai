import { isBotAgent } from "@/lib/telemetry/agent";
import { normaliseRoute } from "@/lib/telemetry/route";
import { cleanDigest, errorKind, isFrameworkSignal, scrubMessage } from "@/lib/telemetry/scrub";

/**
 * Browser side of the app's own telemetry. Sends only to this site's
 * /api/telemetry/* routes; nothing here may ever throw into the app.
 */

/** Do Not Track, Global Privacy Control, crawlers and automated browsers are never counted. */
export function pageViewsAllowed(): boolean {
  try {
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean; webdriver?: boolean };
    if (nav.doNotTrack === "1" || nav.globalPrivacyControl === true || nav.webdriver === true) return false;
    return !isBotAgent(nav.userAgent);
  } catch {
    return false;
  }
}

/** sendBeacon with a JSON Blob (survives navigation), else fetch keepalive without cookies. */
export function postTelemetry(url: string, payload: Record<string, unknown>): void {
  let json: string;
  try {
    json = JSON.stringify(payload);
  } catch {
    return;
  }
  try {
    if (typeof navigator.sendBeacon === "function" && navigator.sendBeacon(url, new Blob([json], { type: "application/json" }))) return;
  } catch {
    // Some browsers refuse non-form Blob types in sendBeacon; fall through to fetch.
  }
  try {
    void fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: json,
      keepalive: true,
      credentials: "omit",
      cache: "no-store",
    }).catch(() => undefined);
  } catch {
    // Telemetry is best effort.
  }
}

function isMobileViewport(): boolean {
  try {
    return window.matchMedia("(max-width: 767px)").matches;
  } catch {
    return false;
  }
}

/** One page view for `pathname`, as a route template ("/token/[slug]"). */
export function sendPageView(pathname: string): void {
  if (!pageViewsAllowed()) return;
  const route = normaliseRoute(pathname);
  postTelemetry("/api/telemetry/view", { route, mobile: isMobileViewport() });
}

const reportedErrors = new WeakSet<object>();
const reportedKeys = new Set<string>();
/** A crash loop cannot send more than this many distinct reports per page load. */
const MAX_REPORTS_PER_LOAD = 10;

/** Reports an error shown by an error boundary, once per error object and once per distinct message. */
export function reportClientError(error: unknown): void {
  try {
    if (typeof error !== "object" || error === null || reportedErrors.has(error)) return;
    reportedErrors.add(error);
    const value = error as { name?: unknown; message?: unknown; digest?: unknown };
    if (isFrameworkSignal(value.digest, value.message)) return;
    const kind = errorKind(value.name);
    const message = scrubMessage(value.message);
    const digest = cleanDigest(value.digest);
    const route = normaliseRoute(window.location.pathname);
    const key = `${kind}|${message}|${digest ?? ""}|${route}`;
    if (reportedKeys.has(key) || reportedKeys.size >= MAX_REPORTS_PER_LOAD) return;
    reportedKeys.add(key);
    postTelemetry("/api/telemetry/error", { kind, message, digest, route });
  } catch {
    // Never let reporting an error cause another.
  }
}
