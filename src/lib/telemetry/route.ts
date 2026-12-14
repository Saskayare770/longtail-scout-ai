/**
 * Route templates for telemetry. Pure (no Node, no server-only): the browser
 * normalises before sending and the server normalises again, so only a known
 * template or "(other)" is ever stored — never a token slug, a query string or
 * a full URL.
 */

export const OTHER_ROUTE = "(other)";

/** Pages the app serves (keep in sync with the screens in src/app). */
export const PAGE_ROUTES = [
  "/",
  "/explorer",
  "/bubbles",
  "/scanner",
  "/new",
  "/research",
  "/watchlist",
  "/alerts",
  "/settings",
  "/login",
  "/profile",
  "/token/[slug]",
] as const;

/** API routes, so server errors in them are grouped under a readable template. */
const API_ROUTES = [
  "/api/me",
  "/api/me/data",
  "/api/me/avatar",
  "/api/research",
  "/api/auth/logout",
  "/api/auth/email/start",
  "/api/auth/email/verify",
  "/api/auth/wallet/nonce",
  "/api/auth/wallet/verify",
  "/api/telemetry/view",
  "/api/telemetry/error",
];

const STATIC_ROUTES = new Set<string>([...PAGE_ROUTES.filter((route) => !route.includes("[")), ...API_ROUTES]);

/** Dynamic templates: a fixed prefix followed by exactly one free segment. */
const DYNAMIC_ROUTES: ReadonlyArray<{ prefix: readonly string[]; template: string }> = [
  { prefix: ["token"], template: "/token/[slug]" },
  { prefix: ["api", "avatar"], template: "/api/avatar/[id]" },
];

const MAX_SEGMENTS = 8;

/**
 * "/token/AbC…?x=1" → "/token/[slug]", "/explorer/" → "/explorer",
 * "https://host/new" → "/new"; anything that is not a known route → "(other)".
 */
export function normaliseRoute(input: unknown): string {
  if (typeof input !== "string" || input.length === 0) return OTHER_ROUTE;
  let path = input.length > 2_048 ? input.slice(0, 2_048) : input;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return OTHER_ROUTE;
    }
  }
  const cut = path.search(/[?#]/);
  if (cut >= 0) path = path.slice(0, cut);
  if (path.charAt(0) !== "/") return OTHER_ROUTE;
  const segments = path.split("/").filter((segment) => segment.length > 0);
  if (segments.length === 0) return "/";
  if (segments.length > MAX_SEGMENTS) return OTHER_ROUTE;
  const joined = `/${segments.join("/")}`;
  if (STATIC_ROUTES.has(joined)) return joined;
  for (const { prefix, template } of DYNAMIC_ROUTES) {
    if (segments.length === prefix.length + 1 && prefix.every((part, index) => segments[index] === part)) return template;
  }
  return OTHER_ROUTE;
}

/**
 * Next's `routePath` from onRequestError ("/token/[slug]/page",
 * "/(overview)/page", "/api/research/route") → the route template, or null
 * when it does not look like one. It comes from the file system, never from
 * the visitor, so a template not in the lists above is still safe to keep.
 */
export function routeFromRoutePath(routePath: unknown): string | null {
  if (typeof routePath !== "string" || routePath.length === 0 || routePath.length > 200) return null;
  if (!/^\/[A-Za-z0-9_[\]().@/-]*$/.test(routePath)) return null;
  const segments = routePath.split("/").filter((segment) => segment.length > 0);
  const last = segments[segments.length - 1];
  if (last === "page" || last === "route") segments.pop();
  const kept = segments.filter((segment) => !/^\(.*\)$/.test(segment) && segment.charAt(0) !== "@");
  return `/${kept.join("/")}`;
}

