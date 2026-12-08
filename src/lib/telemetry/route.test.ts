import { describe, expect, it } from "vitest";
import { normaliseRoute, OTHER_ROUTE, routeFromRoutePath } from "@/lib/telemetry/route";

describe("normaliseRoute", () => {
  it("keeps known static pages and strips trailing slashes", () => {
    expect(normaliseRoute("/")).toBe("/");
    expect(normaliseRoute("/explorer")).toBe("/explorer");
    expect(normaliseRoute("/explorer/")).toBe("/explorer");
    expect(normaliseRoute("//scanner//")).toBe("/scanner");
    expect(normaliseRoute("/alerts")).toBe("/alerts");
    expect(normaliseRoute("/alerts")).toBe("/alerts");
  });

  it("turns token pages into the template, whatever the slug", () => {
    expect(normaliseRoute("/token/bonk")).toBe("/token/[slug]");
    expect(normaliseRoute("/token/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263")).toBe("/token/[slug]");
    expect(normaliseRoute("/token/[slug]")).toBe("/token/[slug]");
    expect(normaliseRoute("/token")).toBe(OTHER_ROUTE);
    expect(normaliseRoute("/token/a/b")).toBe(OTHER_ROUTE);
  });

  it("drops query strings and fragments, and reduces full URLs to their path", () => {
    expect(normaliseRoute("/research?tokens=abc&email=a@b.co")).toBe("/research");
    expect(normaliseRoute("/new#top")).toBe("/new");
    expect(normaliseRoute("https://example.com/token/xyz?ref=1")).toBe("/token/[slug]");
    expect(normaliseRoute("http://example.com")).toBe("/");
  });

  it("maps unknown or malformed input to (other)", () => {
    expect(normaliseRoute("/wp-admin/setup.php")).toBe(OTHER_ROUTE);
    expect(normaliseRoute("/Explorer")).toBe(OTHER_ROUTE);
    expect(normaliseRoute("explorer")).toBe(OTHER_ROUTE);
    expect(normaliseRoute("")).toBe(OTHER_ROUTE);
    expect(normaliseRoute(42)).toBe(OTHER_ROUTE);
    expect(normaliseRoute(null)).toBe(OTHER_ROUTE);
    expect(normaliseRoute("javascript:alert(1)")).toBe(OTHER_ROUTE);
    expect(normaliseRoute(`/${"a/".repeat(20)}`)).toBe(OTHER_ROUTE);
  });

  it("knows the API routes for server errors", () => {
    expect(normaliseRoute("/api/research")).toBe("/api/research");
    expect(normaliseRoute("/api/avatar/u_123")).toBe("/api/avatar/[id]");
    expect(normaliseRoute("/api/unknown")).toBe(OTHER_ROUTE);
  });
});

describe("routeFromRoutePath", () => {
  it("reads Next's routePath into a template", () => {
    expect(routeFromRoutePath("/token/[slug]/page")).toBe("/token/[slug]");
    expect(routeFromRoutePath("/(overview)/page")).toBe("/");
    expect(routeFromRoutePath("/api/research/route")).toBe("/api/research");
    expect(routeFromRoutePath("/explorer")).toBe("/explorer");
    expect(routeFromRoutePath("/@modal/(.)photo/page")).toBe("/(.)photo");
  });

  it("refuses anything that does not look like a file-system template", () => {
    expect(routeFromRoutePath("")).toBeNull();
    expect(routeFromRoutePath("token/[slug]")).toBeNull();
    expect(routeFromRoutePath("/token/abc?x=1")).toBeNull();
    expect(routeFromRoutePath("/a b")).toBeNull();
    expect(routeFromRoutePath(undefined)).toBeNull();
    expect(routeFromRoutePath(`/${"x".repeat(300)}`)).toBeNull();
  });
});
