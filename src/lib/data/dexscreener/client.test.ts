import { describe, expect, it, vi } from "vitest";
import { createDexScreenerClient, DexScreenerError } from "@/lib/data/dexscreener/client";

function setup(responses: Array<Response | Error>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  const sleeps: number[] = [];
  const client = createDexScreenerClient({
    fetchImpl,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => Date.parse("2026-12-07T12:00:00.000Z"),
  });
  return { client, calls, sleeps };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("createDexScreenerClient", () => {
  it("calls the fixed DexScreener host without any credentials and caches", async () => {
    const { client, calls } = setup([json(200, [])]);
    const result = await client.get("/token-profiles/latest/v1", { revalidateSeconds: 120 });
    expect(result).toEqual({ data: [], fetchedAt: "2026-12-07T12:00:00.000Z" });
    expect(calls[0].url).toBe("https://api.dexscreener.com/token-profiles/latest/v1");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(Object.keys(headers)).toEqual(["accept"]);
    expect((calls[0].init as RequestInit & { next?: { revalidate?: number } }).next).toEqual({ revalidate: 120 });
  });

  it("retries once on 5xx, then reports a stable error", async () => {
    const { client, calls, sleeps } = setup([json(502, {}), json(503, {})]);
    const error = await client.get("/tokens/v1/solana/x").catch((e) => e);
    expect(error).toBeInstanceOf(DexScreenerError);
    expect(error.kind).toBe("upstream");
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([750]);
  });

  it("does not retry a 429, so a rate limit never doubles the load", async () => {
    const { client, calls, sleeps } = setup([json(429, {})]);
    const error = await client.get("/token-boosts/latest/v1").catch((e) => e);
    expect(error.kind).toBe("rate_limited");
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("recovers when the retry succeeds", async () => {
    const { client, calls } = setup([json(500, {}), json(200, [{ ok: true }])]);
    expect((await client.get("/x")).data).toEqual([{ ok: true }]);
    expect(calls).toHaveLength(2);
  });

  it("does not retry a 404 and rejects non-JSON bodies", async () => {
    const notFound = setup([json(404, {})]);
    expect((await notFound.client.get("/x").catch((e) => e)).kind).toBe("not_found");
    expect(notFound.calls).toHaveLength(1);
    const html = setup([new Response("<html>", { status: 200 })]);
    expect((await html.client.get("/x").catch((e) => e)).kind).toBe("invalid_response");
  });

  it("refuses a path without a leading slash", async () => {
    const { client } = setup([]);
    expect((await client.get("token-profiles").catch((e) => e)).kind).toBe("bad_request");
  });
});
