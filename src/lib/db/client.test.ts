import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { remoteDatabaseSettings } = await import("@/lib/db/client");

describe("remoteDatabaseSettings", () => {
  it("uses the app's own names first", () => {
    expect(
      remoteDatabaseSettings({ LIBSQL_URL: "libsql://a.turso.io", LIBSQL_AUTH_TOKEN: "t1", TURSO_DATABASE_URL: "libsql://b.turso.io", TURSO_AUTH_TOKEN: "t2" }),
    ).toEqual({ url: "libsql://a.turso.io", authToken: "t1" });
  });

  it("accepts the names the Turso integration on Vercel sets", () => {
    expect(remoteDatabaseSettings({ TURSO_DATABASE_URL: " libsql://b.turso.io ", TURSO_AUTH_TOKEN: "t2" })).toEqual({
      url: "libsql://b.turso.io",
      authToken: "t2",
    });
  });

  it("never pairs one database URL with the other pair's token", () => {
    expect(remoteDatabaseSettings({ LIBSQL_URL: "libsql://a.example", TURSO_AUTH_TOKEN: "t2" })).toEqual({ url: "libsql://a.example", authToken: undefined });
    expect(remoteDatabaseSettings({ TURSO_DATABASE_URL: "libsql://b.turso.io", LIBSQL_AUTH_TOKEN: "t1" })).toEqual({ url: "libsql://b.turso.io", authToken: undefined });
  });

  it("is null without a remote database (the local file is used)", () => {
    expect(remoteDatabaseSettings({})).toBeNull();
    expect(remoteDatabaseSettings({ LIBSQL_URL: "  " })).toBeNull();
  });
});
