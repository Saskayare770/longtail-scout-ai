import { describe, expect, it } from "vitest";
import {
  cleanDigest,
  errorKind,
  fingerprintMessage,
  isFrameworkSignal,
  MAX_MESSAGE_LENGTH,
  scrubMessage,
} from "@/lib/telemetry/scrub";

describe("scrubMessage", () => {
  it("removes emails", () => {
    expect(scrubMessage("No account for Jane.Doe+x@mail.example.org, try again")).toBe("No account for [email], try again");
  });

  it("keeps only the host of URLs (no path, query or credentials)", () => {
    expect(scrubMessage("fetch https://user:pw@api.example.com/v1/coins/abc?key=SECRET failed")).toBe(
      "fetch https://api.example.com/… failed",
    );
    expect(scrubMessage("GET http://example.com done")).toBe("GET http://example.com done");
  });

  it("removes query strings on paths but leaves ordinary question marks", () => {
    expect(scrubMessage("bad request /research?tokens=abc&x=1 rejected")).toBe("bad request /research?[query] rejected");
    expect(scrubMessage("Is this valid? yes")).toBe("Is this valid? yes");
    expect(scrubMessage("Really?!")).toBe("Really?!");
  });

  it("removes IP addresses", () => {
    expect(scrubMessage("connect ECONNREFUSED 10.0.12.7:5432")).toBe("connect ECONNREFUSED [ip]:5432");
    expect(scrubMessage("from 2001:db8:85a3::8a2e:370:7334 refused")).toBe("from [ip] refused");
    expect(scrubMessage("at 12:30:45 it failed")).toBe("at 12:30:45 it failed");
  });

  it("removes long hex, base58 and token-like strings", () => {
    expect(scrubMessage("session 9f86d081884c7d659a2feaa0c55ad015 expired")).toBe("session [hex] expired");
    expect(scrubMessage("mint DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 unknown")).toBe("mint [token] unknown");
    expect(scrubMessage("Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc")).toBe("Bearer [token].[token].abc");
    expect(scrubMessage("user 550e8400-e29b-41d4-a716-446655440000 missing")).toBe("user [token] missing");
    // Ordinary words survive.
    expect(scrubMessage("Cannot read properties of undefined (reading 'internationalization')")).toBe(
      "Cannot read properties of undefined (reading 'internationalization')",
    );
  });

  it("collapses whitespace and truncates to the maximum", () => {
    expect(scrubMessage("  a \n\t b  ")).toBe("a b");
    const long = scrubMessage("word ".repeat(200));
    expect(long.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(long.endsWith("…")).toBe(true);
    expect(scrubMessage("x".repeat(10_000)).length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  });

  it("returns an empty string for non-strings", () => {
    expect(scrubMessage(undefined)).toBe("");
    expect(scrubMessage({ toString: () => "a@b.co" })).toBe("");
  });
});

describe("fingerprintMessage", () => {
  it("collapses digits so varying numbers group together", () => {
    expect(fingerprintMessage("timed out after 1500 ms")).toBe(fingerprintMessage("timed out after 2100 ms"));
    expect(fingerprintMessage("Timed out")).toBe("timed out");
  });
});

describe("errorKind / cleanDigest / isFrameworkSignal", () => {
  it("accepts plain class names only", () => {
    expect(errorKind("TypeError")).toBe("TypeError");
    expect(errorKind("CoinGeckoError")).toBe("CoinGeckoError");
    expect(errorKind("Error: a@b.co")).toBe("Error");
    expect(errorKind(undefined)).toBe("Error");
    expect(errorKind("x".repeat(80))).toBe("Error");
  });

  it("accepts Next-style digests only", () => {
    expect(cleanDigest("2453126789")).toBe("2453126789");
    expect(cleanDigest("abc_DEF-123")).toBe("abc_DEF-123");
    expect(cleanDigest("NEXT_HTTP_ERROR_FALLBACK;404")).toBeNull();
    expect(cleanDigest("a".repeat(65))).toBeNull();
    expect(cleanDigest(42)).toBeNull();
  });

  it("recognises Next's control-flow errors", () => {
    expect(isFrameworkSignal("NEXT_HTTP_ERROR_FALLBACK;404", "NEXT_HTTP_ERROR_FALLBACK;404")).toBe(true);
    expect(isFrameworkSignal("NEXT_REDIRECT;replace;/login;307;", undefined)).toBe(true);
    expect(isFrameworkSignal(undefined, "DYNAMIC_SERVER_USAGE")).toBe(true);
    expect(isFrameworkSignal("12345", "boom")).toBe(false);
  });
});
