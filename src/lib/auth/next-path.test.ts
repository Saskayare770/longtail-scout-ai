import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/auth/next-path";

describe("safeNextPath", () => {
  it("keeps same-site paths", () => {
    expect(safeNextPath("/watchlist")).toBe("/watchlist");
    expect(safeNextPath("/token/bonk?tab=risk")).toBe("/token/bonk?tab=risk");
  });

  it("refuses other origins, odd input and loops", () => {
    for (const bad of ["//evil.example", "https://evil.example", "/\\evil.example", "evil", "/login", "/api/me", "/a\nb", 42, null]) {
      expect(safeNextPath(bad)).toBe("/");
    }
    expect(safeNextPath(`/${"a".repeat(300)}`)).toBe("/");
  });
});
