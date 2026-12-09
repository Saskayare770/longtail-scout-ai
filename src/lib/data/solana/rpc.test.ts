import { describe, expect, it, vi } from "vitest";
import { createSolanaRpc, PUBLIC_SOLANA_RPC, rpcUrlFrom, SolanaRpcError } from "@/lib/data/solana/rpc";

/** Fake fetch only; never a real RPC call. */

const ENDPOINT = new URL("https://rpc.example.test/?api-key=secret-key");

function respond(status: number, body: unknown) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { date: "Wed, 09 Dec 2026 10:00:00 GMT" } });
}

function client(responses: Array<() => Response | Promise<Response>>) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next();
  });
  const rpc = createSolanaRpc(ENDPOINT, { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async () => undefined, now: () => Date.parse("2026-12-09T10:00:05.000Z") });
  return { rpc, requests };
}

describe("rpcUrlFrom", () => {
  it("uses the public endpoint when unset, and refuses anything but plain https", () => {
    expect(rpcUrlFrom(undefined)?.toString()).toBe(`${PUBLIC_SOLANA_RPC}/`);
    expect(rpcUrlFrom("  ")?.toString()).toBe(`${PUBLIC_SOLANA_RPC}/`);
    expect(rpcUrlFrom("https://mainnet.helius-rpc.com/?api-key=abc")?.hostname).toBe("mainnet.helius-rpc.com");
    expect(rpcUrlFrom("off")).toBeNull();
    expect(rpcUrlFrom("OFF")).toBeNull();
    expect(rpcUrlFrom("http://rpc.example.test")).toBeNull();
    expect(rpcUrlFrom("https://user:pass@rpc.example.test")).toBeNull();
    expect(rpcUrlFrom("not a url")).toBeNull();
  });
});

describe("createSolanaRpc", () => {
  it("posts a JSON-RPC request without following redirects or caching, and returns the result", async () => {
    const { rpc, requests } = client([() => respond(200, { jsonrpc: "2.0", id: 1, result: { value: 42 } })]);
    const answer = await rpc.call("getAccountInfo", ["abc", { encoding: "jsonParsed" }]);
    expect(answer).toEqual({ result: { value: 42 }, fetchedAt: "2026-12-09T10:00:00.000Z" });
    expect(requests[0].url).toBe(ENDPOINT.toString());
    expect(requests[0].init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect(JSON.parse(String(requests[0].init.body))).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: ["abc", { encoding: "jsonParsed" }],
    });
    expect(rpc.isPublic).toBe(false);
  });

  it("does not retry rate limits, whether sent as HTTP 429 or as a JSON-RPC error", async () => {
    const http = client([() => respond(429, "slow down")]);
    await expect(http.rpc.call("getEpochInfo")).rejects.toMatchObject({ kind: "rate_limited", code: 429 });
    expect(http.requests).toHaveLength(1);
    const json = client([() => respond(200, { jsonrpc: "2.0", id: 1, error: { code: 429, message: "Too many requests" } })]);
    await expect(json.rpc.call("getEpochInfo")).rejects.toMatchObject({ kind: "rate_limited" });
    expect(json.requests).toHaveLength(1);
  });

  it("retries a server error once", async () => {
    const { rpc, requests } = client([() => respond(503, "down"), () => respond(200, { jsonrpc: "2.0", id: 1, result: 7 })]);
    await expect(rpc.call("getEpochInfo")).resolves.toMatchObject({ result: 7 });
    expect(requests).toHaveLength(2);
  });

  it("maps auth failures, other RPC errors and bad bodies, and never puts the URL in a message", async () => {
    const cases: Array<[() => Response, string]> = [
      [() => respond(401, "no"), "unauthorized"],
      [() => respond(200, { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Invalid param" } }), "rpc_error"],
      [() => respond(200, "<html>"), "invalid_response"],
      [() => respond(200, { jsonrpc: "2.0", id: 1 }), "invalid_response"],
    ];
    for (const [response, kind] of cases) {
      const { rpc } = client([response]);
      const error = await rpc.call("getEpochInfo").catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(SolanaRpcError);
      expect(error).toMatchObject({ kind });
      expect(String((error as Error).message)).not.toContain("secret-key");
      expect(String((error as Error).message)).not.toContain("rpc.example.test");
    }
  });

  it("lets a call set its own timeout and retries", async () => {
    const fetchImpl = vi.fn(async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    });
    const rpc = createSolanaRpc(ENDPOINT, { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async () => undefined });
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    await expect(rpc.call("getTokenLargestAccounts", ["abc"], { timeoutMs: 10_000, maxRetries: 0 })).rejects.toMatchObject({ kind: "timeout" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(timeoutSpy).toHaveBeenLastCalledWith(10_000);
    await expect(rpc.call("getEpochInfo")).rejects.toMatchObject({ kind: "timeout" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(timeoutSpy).toHaveBeenLastCalledWith(6_000);
    timeoutSpy.mockRestore();
  });

  it("rejects method names that are not plain words", async () => {
    const { rpc, requests } = client([]);
    await expect(rpc.call("get/../x")).rejects.toMatchObject({ kind: "rpc_error" });
    expect(requests).toHaveLength(0);
  });

  it("knows the public endpoint", () => {
    expect(createSolanaRpc(new URL(PUBLIC_SOLANA_RPC)).isPublic).toBe(true);
  });
});
