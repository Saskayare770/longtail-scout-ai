import { afterEach, describe, expect, it, vi } from "vitest";
import { GROQ_MODEL, GroqError, generateGroqJson, groqConfigured, toStrictSchema } from "@/lib/ai/groq";
import { RESPONSE_SCHEMA } from "@/lib/ai/prompt";

// Stubbed fetch only: these tests never call Groq.

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

const answer = (content: unknown, finish_reason: unknown = "stop") => reply(200, { choices: [{ finish_reason, message: { role: "assistant", content } }] });

type FetchMock = { mock: { calls: [string, RequestInit][] } };

const run = (fetchImpl: typeof fetch, schema: unknown = {}) =>
  generateGroqJson({ system: "s", user: "u", schema, fetchImpl, sleep: async () => {} }).catch((error: unknown) => error);

describe("groq client", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("sends the key only in the Authorization header, with the pinned model and strict json_schema output", async () => {
    vi.stubEnv("GROQ_API_KEY", "gsk-test-456");
    const fetchImpl = vi.fn(async () => answer('{"summary":"ok"}')) as unknown as typeof fetch;
    const text = await generateGroqJson({ system: "the rules", user: "the facts", schema: RESPONSE_SCHEMA, fetchImpl });
    expect(text).toBe('{"summary":"ok"}');

    const [url, init] = (fetchImpl as unknown as FetchMock).mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(url).not.toContain("gsk-test-456");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer gsk-test-456");
    expect(Object.entries(headers).filter(([, value]) => value.includes("gsk-test-456")).map(([name]) => name)).toEqual(["authorization"]);
    expect(init.body as string).not.toContain("gsk-test-456");

    const body = JSON.parse(init.body as string);
    expect(body.model).toBe(GROQ_MODEL);
    expect(GROQ_MODEL).toBe("openai/gpt-oss-120b");
    expect(body.messages).toEqual([
      { role: "system", content: "the rules" },
      { role: "user", content: "the facts" },
    ]);
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.response_format.json_schema.name).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(body.response_format.json_schema.schema).toEqual(toStrictSchema(RESPONSE_SCHEMA));
    expect(body.temperature).toBe(0.2);
    expect(body.max_completion_tokens).toBe(1_500);
    expect(body.reasoning_effort).toBe("low");
    expect(body.stream).toBe(false);
    expect(body.tools).toBeUndefined();
  });

  it("reports a missing key without calling out", async () => {
    vi.stubEnv("GROQ_API_KEY", "  ");
    expect(groqConfigured()).toBe(false);
    const none = vi.fn() as unknown as typeof fetch;
    const error = await run(none);
    expect(error).toBeInstanceOf(GroqError);
    expect((error as GroqError).kind).toBe("not_configured");
    expect(none).not.toHaveBeenCalled();
  });

  it("maps 429 to a rate limit with Retry-After and never retries it", async () => {
    vi.stubEnv("GROQ_API_KEY", "k");
    const fetchImpl = vi.fn(async () => reply(429, { error: { message: "Rate limit reached" } }, { "retry-after": "17" })) as unknown as typeof fetch;
    const error = (await run(fetchImpl)) as GroqError;
    expect(error.kind).toBe("rate_limited");
    expect(error.retryAfterSeconds).toBe(17);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const noHeader = vi.fn(async () => reply(429, {})) as unknown as typeof fetch;
    expect(((await run(noHeader)) as GroqError).retryAfterSeconds).toBeNull();
  });

  it("maps 401/403 to not_configured and 400 to bad_request, without retrying or echoing the key", async () => {
    vi.stubEnv("GROQ_API_KEY", "gsk-secret-789");
    for (const status of [401, 403]) {
      const fetchImpl = vi.fn(async () => reply(status, { error: { message: "Invalid API Key gsk-secret-789" } })) as unknown as typeof fetch;
      const error = (await run(fetchImpl)) as GroqError;
      expect(error.kind).toBe("not_configured");
      expect(error.message).not.toContain("gsk-secret-789");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
    const bad = vi.fn(async () => reply(400, { error: { message: "bad", code: "invalid_request" } })) as unknown as typeof fetch;
    const badError = (await run(bad)) as GroqError;
    expect(badError.kind).toBe("bad_request");
    expect(bad).toHaveBeenCalledTimes(1);

    // A generation that broke the schema is an invalid answer, not a bad request; its text is never passed on.
    const broken = vi.fn(async () => reply(400, { error: { code: "json_validate_failed", failed_generation: "{oops" } })) as unknown as typeof fetch;
    const brokenError = (await run(broken)) as GroqError;
    expect(brokenError.kind).toBe("invalid_response");
    expect(brokenError.message).not.toContain("oops");
  });

  it("retries a server error, timeout or network error once", async () => {
    vi.stubEnv("GROQ_API_KEY", "k");
    const server = vi.fn(async () => reply(503, {})) as unknown as typeof fetch;
    expect(((await run(server)) as GroqError).kind).toBe("upstream");
    expect(server).toHaveBeenCalledTimes(2);

    const flaky = vi
      .fn()
      .mockResolvedValueOnce(reply(500, {}))
      .mockResolvedValueOnce(answer('{"summary":"second try"}')) as unknown as typeof fetch;
    expect(await run(flaky)).toBe('{"summary":"second try"}');

    const timeout = vi.fn(async () => {
      throw Object.assign(new Error("The operation timed out."), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    expect(((await run(timeout)) as GroqError).kind).toBe("timeout");
    expect(timeout).toHaveBeenCalledTimes(2);

    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(((await run(offline)) as GroqError).kind).toBe("network");
    expect(offline).toHaveBeenCalledTimes(2);
  });

  it("treats a content filter, another early stop, a refusal or an empty answer as an error, but lets a length stop through", async () => {
    vi.stubEnv("GROQ_API_KEY", "k");
    const filtered = vi.fn(async () => answer(null, "content_filter")) as unknown as typeof fetch;
    expect(((await run(filtered)) as GroqError).kind).toBe("blocked");
    const tools = vi.fn(async () => answer("{}", "tool_calls")) as unknown as typeof fetch;
    expect(((await run(tools)) as GroqError).kind).toBe("blocked");
    const refused = vi.fn(async () => reply(200, { choices: [{ finish_reason: "stop", message: { content: null, refusal: "I can't help with that." } }] })) as unknown as typeof fetch;
    expect(((await run(refused)) as GroqError).kind).toBe("blocked");
    const empty = vi.fn(async () => answer("   ")) as unknown as typeof fetch;
    expect(((await run(empty)) as GroqError).kind).toBe("invalid_response");
    const noChoices = vi.fn(async () => reply(200, { choices: [] })) as unknown as typeof fetch;
    expect(((await run(noChoices)) as GroqError).kind).toBe("invalid_response");
    // Truncated output is passed on; validate.ts rejects it if the JSON is incomplete.
    const length = vi.fn(async () => answer('{"summary":"cut', "length")) as unknown as typeof fetch;
    expect(await run(length)).toBe('{"summary":"cut');
  });
});

describe("strict schema for Groq", () => {
  it("closes every object, requires every property and drops size keywords, without changing the original", () => {
    const before = JSON.stringify(RESPONSE_SCHEMA);
    const strict = toStrictSchema(RESPONSE_SCHEMA) as Record<string, unknown>;
    expect(JSON.stringify(RESPONSE_SCHEMA)).toBe(before);

    const text = JSON.stringify(strict);
    for (const keyword of ["minItems", "maxItems", "minLength", "maxLength"]) expect(text).not.toContain(keyword);

    expect(strict.additionalProperties).toBe(false);
    expect(strict.required).toEqual(["summary", "thesis", "risks"]);
    const properties = strict.properties as Record<string, Record<string, unknown>>;
    expect(properties.summary).toEqual({ type: "string", description: "At most 3 sentences." });
    for (const list of ["thesis", "risks"]) {
      const items = properties[list].items as Record<string, unknown>;
      expect(properties[list].type).toBe("array");
      expect(items.additionalProperties).toBe(false);
      expect(items.required).toEqual(["text", "facts"]);
      expect((items.properties as Record<string, unknown>).facts).toEqual({ type: "array", items: { type: "string" } });
    }
  });

  it("requires all properties even when the source schema listed fewer", () => {
    const strict = toStrictSchema({ type: "object", properties: { a: { type: "string" }, b: { type: "number", minimum: 0 } }, required: ["a"] });
    expect(strict).toEqual({
      type: "object",
      properties: { a: { type: "string" }, b: { type: "number" } },
      required: ["a", "b"],
      additionalProperties: false,
    });
  });
});
