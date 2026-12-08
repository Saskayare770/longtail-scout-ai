import { createClient, type Client } from "@libsql/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown, dbFails: false }));

vi.mock("@/lib/db/client", () => ({
  db: async () => {
    if (state.dbFails) throw new Error("database down");
    return state.client;
  },
}));

import { POST as postError } from "@/app/api/telemetry/error/route";
import { POST as postView } from "@/app/api/telemetry/view/route";
import { VIEW_GLOBAL_LIMIT } from "@/lib/telemetry/limits";
import { migrateTelemetry } from "@/lib/telemetry/schema";
import { recordServerError, serverErrorReport } from "@/lib/telemetry/server";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

let ipCounter = 0;
function post(path: string, body: unknown, headers: Record<string, string> = {}, contentType = "application/json") {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  ipCounter += 1;
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      host: "localhost:3000",
      "content-type": contentType,
      "content-length": String(Buffer.byteLength(text)),
      "user-agent": CHROME,
      "x-forwarded-for": `203.0.113.${ipCounter % 250}`,
      ...headers,
    },
    body: text,
  });
}

const client = () => state.client as Client;

async function rows(sql: string) {
  return (await client().execute(sql)).rows;
}

beforeEach(async () => {
  const fresh = createClient({ url: ":memory:" });
  await migrateTelemetry(fresh);
  state.client = fresh;
  state.dbFails = false;
  vi.stubEnv("SITE_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  client().close();
});

describe("POST /api/telemetry/view", () => {
  it("counts a normalised route with the mobile flag and answers 204", async () => {
    const response = await postView(post("/api/telemetry/view", { route: "/token/SoMeMint123?ref=x", mobile: true }));
    expect(response.status).toBe(204);
    await postView(post("/api/telemetry/view", { route: "/token/[slug]", mobile: false }));
    await postView(post("/api/telemetry/view", { route: "/nope/nothing" }));
    const stored = await rows("SELECT route, views, mobile FROM telemetry_views ORDER BY route");
    expect(stored.map((row) => [row.route, Number(row.views), Number(row.mobile)])).toEqual([
      ["(other)", 1, 0],
      ["/token/[slug]", 2, 1],
    ]);
  });

  it("accepts a sendBeacon Blob body (application/json) and still requires same origin", async () => {
    const blob = new Blob([JSON.stringify({ route: "/explorer", mobile: false })], { type: "application/json" });
    const request = new NextRequest("http://localhost:3000/api/telemetry/view", {
      method: "POST",
      headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": blob.type, "content-length": String(blob.size) },
      body: blob,
    });
    expect((await postView(request)).status).toBe(204);
    expect(await rows("SELECT route FROM telemetry_views")).toHaveLength(1);

    const crossSite = await postView(post("/api/telemetry/view", { route: "/" }, { origin: "https://evil.example" }));
    expect(crossSite.status).toBe(403);
    const noOrigin = await postView(post("/api/telemetry/view", { route: "/" }, { origin: "" }));
    expect(noOrigin.status).toBe(403);
  });

  it("refuses other content types, oversized bodies and malformed reports", async () => {
    expect((await postView(post("/api/telemetry/view", "route=/", {}, "text/plain"))).status).toBe(415);
    expect((await postView(post("/api/telemetry/view", { route: "/", pad: "x".repeat(600) }))).status).toBe(413);
    expect((await postView(post("/api/telemetry/view", { mobile: true }))).status).toBe(400);
    expect((await postView(post("/api/telemetry/view", "{not json"))).status).toBe(400);
    expect(await rows("SELECT * FROM telemetry_views")).toHaveLength(0);
  });

  it("skips bots, Do Not Track and Global Privacy Control", async () => {
    const skipped = [
      post("/api/telemetry/view", { route: "/" }, { "user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" }),
      post("/api/telemetry/view", { route: "/" }, { dnt: "1" }),
      post("/api/telemetry/view", { route: "/" }, { "sec-gpc": "1" }),
    ];
    for (const request of skipped) expect((await postView(request)).status).toBe(204);
    expect(await rows("SELECT * FROM telemetry_views")).toHaveLength(0);
  });

  it("rate-limits per network", async () => {
    const headers = { "x-forwarded-for": "198.51.100.77" };
    for (let index = 0; index < 120; index += 1) {
      expect((await postView(post("/api/telemetry/view", { route: "/new" }, headers))).status).toBe(204);
    }
    const limited = await postView(post("/api/telemetry/view", { route: "/new" }, headers));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    const [row] = await rows("SELECT views FROM telemetry_views");
    expect(Number(row.views)).toBe(120);
  });

  it("still answers 204 when the database is down", async () => {
    state.dbFails = true;
    expect((await postView(post("/api/telemetry/view", { route: "/" }))).status).toBe(204);
  });

  it("caps views from everyone together, whatever the number of networks", async () => {
    vi.resetModules();
    const { POST: freshView } = await import("@/app/api/telemetry/view/route");
    const statuses: number[] = [];
    for (let index = 0; index < VIEW_GLOBAL_LIMIT + 5; index += 1) {
      const headers = { "x-forwarded-for": `10.${Math.floor(index / 250)}.${index % 250}.1` };
      statuses.push((await freshView(post("/api/telemetry/view", { route: "/new" }, headers))).status);
    }
    expect(statuses.filter((status) => status === 204)).toHaveLength(VIEW_GLOBAL_LIMIT);
    expect(statuses.slice(VIEW_GLOBAL_LIMIT)).toEqual([429, 429, 429, 429, 429]);
    const [row] = await rows("SELECT views FROM telemetry_views");
    expect(Number(row.views)).toBe(VIEW_GLOBAL_LIMIT);
  });
});

describe("POST /api/telemetry/error", () => {
  it("stores a scrubbed client error with a route template and browser family only", async () => {
    const response = await postError(
      post("/api/telemetry/error", {
        kind: "TypeError",
        message: "failed for jane@example.com at https://api.example.com/x?key=SECRET mint DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        digest: "3141592653",
        route: "/token/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263?tab=risk",
      }),
    );
    expect(response.status).toBe(204);
    const [row] = await rows("SELECT * FROM telemetry_errors");
    expect(row).toMatchObject({
      source: "client",
      kind: "TypeError",
      route: "/token/[slug]",
      digest: "3141592653",
      agent: "Chrome · desktop",
      message: "failed for [email] at https://api.example.com/… mint [token]",
    });
    const all = JSON.stringify(row);
    expect(all).not.toContain("jane");
    expect(all).not.toContain("SECRET");
    expect(all).not.toContain("203.0.113");
  });

  it("aggregates repeats and ignores Next's control-flow errors", async () => {
    const body = { kind: "Error", message: "boom 1", route: "/explorer" };
    await postError(post("/api/telemetry/error", body));
    await postError(post("/api/telemetry/error", { ...body, message: "boom 2" }));
    await postError(post("/api/telemetry/error", { message: "NEXT_REDIRECT", digest: "NEXT_REDIRECT;replace;/login;307;" }));
    const stored = await rows("SELECT count FROM telemetry_errors");
    expect(stored.map((row) => Number(row.count))).toEqual([2]);
  });

  it("enforces same origin, JSON, the 4 KB cap and per-network limits", async () => {
    expect((await postError(post("/api/telemetry/error", { message: "x" }, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await postError(post("/api/telemetry/error", "message=x", {}, "text/plain"))).status).toBe(415);
    expect((await postError(post("/api/telemetry/error", { message: "x".repeat(5_000) }))).status).toBe(413);
    expect((await postError(post("/api/telemetry/error", [1, 2]))).status).toBe(400);

    const headers = { "x-forwarded-for": "198.51.100.200" };
    for (let index = 0; index < 30; index += 1) {
      expect((await postError(post("/api/telemetry/error", { message: `e${index}` }, headers))).status).toBe(204);
    }
    expect((await postError(post("/api/telemetry/error", { message: "one more" }, headers))).status).toBe(429);
  });
});

describe("server errors", () => {
  const request = { path: "/token/abc?email=a@b.co", method: "GET", headers: { "user-agent": CHROME, cookie: "session=secret" } };

  it("builds a report from Next's onRequestError arguments", () => {
    const error = Object.assign(new RangeError("limit for owner@example.com exceeded"), { digest: "2718281828" });
    expect(serverErrorReport(error, request, { routerKind: "App Router", routePath: "/token/[slug]/page", routeType: "render" })).toEqual({
      source: "server",
      kind: "RangeError",
      message: "limit for [email] exceeded",
      route: "/token/[slug]",
      digest: "2718281828",
      agent: "Chrome · desktop",
    });
  });

  it("falls back to the normalised path, and skips notFound()/redirect()", () => {
    const fromPath = serverErrorReport(new Error("x"), request, { routerKind: "App Router", routePath: "", routeType: "render" });
    expect(fromPath?.route).toBe("/token/[slug]");
    const notFound = Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(serverErrorReport(notFound, request, { routerKind: "App Router", routePath: "/x/page", routeType: "render" })).toBeNull();
    expect(serverErrorReport("plain string", request, { routerKind: "App Router", routePath: "/x/page", routeType: "render" })?.message).toBe(
      "plain string",
    );
  });

  it("records into the database and never throws", async () => {
    const context = { routerKind: "App Router", routePath: "/api/research/route", routeType: "route" };
    await recordServerError(new Error("upstream 503"), request, context);
    await recordServerError(new Error("upstream 503"), request, context);
    const [row] = await rows("SELECT source, route, count, agent FROM telemetry_errors");
    expect(row).toMatchObject({ source: "server", route: "/api/research", agent: "Chrome · desktop" });
    expect(Number(row.count)).toBe(2);

    state.dbFails = true;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(recordServerError(new Error("x"), request, context)).resolves.toBeUndefined();
  });
});
