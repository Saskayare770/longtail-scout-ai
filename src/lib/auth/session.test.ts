import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ cookie: null as string | null, db: (() => new Promise(() => undefined)) as () => Promise<unknown> }));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (state.cookie ? { name, value: state.cookie } : undefined) }),
}));
vi.mock("@/lib/db/client", () => ({ db: () => state.db() }));

import { createClient, type Client } from "@libsql/client";
import { devCodesAllowed, mailFailureSummary, SMTP_TIMEOUTS } from "@/lib/auth/mailer";
import { getCurrentUser, SESSION_LOOKUP_DEADLINE_MS, sessionCookieName, withDeadline } from "@/lib/auth/session";
import { createSession, signInWith } from "@/lib/auth/store";
import { migrate } from "@/lib/db/schema";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("session lookup deadline", () => {
  it("treats a session query that never answers as signed out", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    state.cookie = "t".repeat(43);
    const stuck = { execute: () => new Promise(() => undefined), batch: () => new Promise(() => undefined) } as unknown as Client;
    state.db = async () => stuck;
    const pending = getCurrentUser();
    await vi.advanceTimersByTimeAsync(SESSION_LOOKUP_DEADLINE_MS + 10);
    expect(await pending).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0])).not.toContain("t".repeat(43));
  });

  it("does not count a slow database opening (cold start, migration) against the session deadline", async () => {
    vi.useFakeTimers();
    const client = createClient({ url: ":memory:" });
    await migrate(client);
    const account = await signInWith(client, { email: "a@example.com" }, null);
    if (!account.ok) throw new Error("expected an account");
    state.cookie = (await createSession(client, account.user.id)).token;
    // Opening takes 4 s (longer than the session deadline); the query itself is quick.
    state.db = () => new Promise((resolve) => setTimeout(() => resolve(client), 4_000));
    const pending = getCurrentUser();
    await vi.advanceTimersByTimeAsync(4_100);
    expect((await pending)?.email).toBe("a@example.com");
    client.close();
  });

  it("treats a failing database as signed out", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    state.cookie = "t".repeat(43);
    state.db = () => Promise.reject(new Error("down"));
    expect(await getCurrentUser()).toBeNull();
  });

  it("passes results and errors through when in time", async () => {
    await expect(withDeadline(Promise.resolve(7), 50)).resolves.toBe(7);
    await expect(withDeadline(Promise.reject(new Error("boom")), 50)).rejects.toThrow("boom");
  });
});

describe("session cookie name", () => {
  it("uses the __Host- prefix in production only", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookieName()).toBe("__Host-ltsai_session");
    vi.stubEnv("NODE_ENV", "development");
    expect(sessionCookieName()).toBe("ltsai_session");
  });
});

describe("mail failures", () => {
  it("log only nodemailer's code and SMTP status, never the message (it can quote the recipient)", () => {
    const error = Object.assign(new Error("Message failed: 550 5.1.1 <someone@example.com> does not exist"), { code: "EENVELOPE", responseCode: 550 });
    expect(mailFailureSummary(error)).toBe("code EENVELOPE, SMTP 550");
    expect(mailFailureSummary(Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }))).toBe("code ETIMEDOUT");
    expect(mailFailureSummary(Object.assign(new Error("x"), { code: "<someone@example.com>" }))).toBe("code unknown");
    expect(mailFailureSummary("boom")).toBe("code unknown");
  });

  it("have SMTP timeouts that fit the route's 30 s", () => {
    expect(SMTP_TIMEOUTS).toEqual({ connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 15_000 });
  });
});

describe("terminal sign-in codes", () => {
  it("are allowed only for opt-in local development", () => {
    vi.stubEnv("SITE_URL", "");
    vi.stubEnv("AUTH_DEV_CODES", "true");
    vi.stubEnv("NODE_ENV", "development");
    expect(devCodesAllowed()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(devCodesAllowed()).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SITE_URL", "https://longtail.example");
    expect(devCodesAllowed()).toBe(false);
    vi.stubEnv("SITE_URL", "");
    vi.stubEnv("AUTH_DEV_CODES", "");
    expect(devCodesAllowed()).toBe(false);
  });
});
