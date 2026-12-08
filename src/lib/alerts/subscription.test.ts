import { createECDH, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { cleanLabel, isAllowedPushEndpoint, isValidAuthSecret, isValidP256dh, parseSubscriptionBody } from "@/lib/alerts/subscription";

function browserKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}

describe("push endpoint allow-list (SSRF guard)", () => {
  it("accepts the browser vendors' push services", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/dGVzdA:APA91bHtest",
      "https://fcm.googleapis.com/wp/dGVzdA",
      "https://android.googleapis.com/gcm/send/abc123",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAAABtest",
      "https://updates-autopush.stage.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QGuQyavXutnMH2BV2Kk3mYw",
      "https://api.push.apple.com/3/device/abc",
      "https://wns2-by3p.notify.windows.com/w/?token=BQYAAAB",
      "https://fcm.googleapis.com:443/fcm/send/abc",
    ]) {
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(true);
    }
  });

  it("rejects anything else", () => {
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://example.com/fcm/send/abc",
      "https://fcm.googleapis.com.evil.example/fcm/send/abc",
      "https://evilgoogleapis.com/fcm/send/abc",
      "https://storage.googleapis.com/bucket/object",
      // Only Google's two push hosts, even with a push-like path.
      "https://storage.googleapis.com/fcm/send/abc",
      "https://evil.googleapis.com/wp/abc",
      "https://firebase.googleapis.com/fcm/send/abc",
      "https://android.googleapis.com/upload/storage/v1/b",
      "https://googleapis.com/fcm/send/abc",
      "https://user:pass@fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://fcm.googleapis.com./fcm/send/abc",
      "https://fcm.googleapis.com/",
      "https://127.0.0.1/fcm/send/abc",
      "https://[::1]/fcm/send/abc",
      "https://localhost/wpush/v2/abc",
      "https://push.apple.com/abc",
      "https://notify.windows.com.attacker.example/w/abc",
      "https://web.push.apple.com.attacker.example/abc",
      "https://fcm.googleapis.com/fcm/send/a b",
      "https://fcm.googleapis.com\\@evil.example/fcm/send/abc",
      "javascript:alert(1)",
      "file:///etc/passwd",
      `https://fcm.googleapis.com/fcm/send/${"a".repeat(2_100)}`,
      "",
      42,
      null,
    ]) {
      expect(isAllowedPushEndpoint(endpoint), String(endpoint)).toBe(false);
    }
  });
});

describe("subscription keys", () => {
  it("accepts real browser keys, with or without padding", () => {
    const keys = browserKeys();
    expect(isValidP256dh(keys.p256dh)).toBe(true);
    expect(isValidAuthSecret(keys.auth)).toBe(true);
    expect(isValidAuthSecret(`${keys.auth}==`)).toBe(true);
  });

  it("rejects wrong lengths, compressed points and non-base64url text", () => {
    const keys = browserKeys();
    const compressed = Buffer.from(keys.p256dh, "base64url");
    compressed[0] = 0x02;
    expect(isValidP256dh(compressed.toString("base64url"))).toBe(false);
    expect(isValidP256dh(keys.p256dh.slice(0, 40))).toBe(false);
    expect(isValidP256dh(Buffer.from(keys.p256dh, "base64url").toString("base64").replace(/=+$/, "") + "+/")).toBe(false);
    expect(isValidAuthSecret(randomBytes(32).toString("base64url"))).toBe(false);
    expect(isValidAuthSecret("not base64!")).toBe(false);
    expect(isValidAuthSecret(undefined)).toBe(false);
  });
});

describe("parseSubscriptionBody", () => {
  it("reads PushSubscription.toJSON() plus an optional label", () => {
    const keys = browserKeys();
    const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
    const parsed = parseSubscriptionBody({ subscription: { endpoint, expirationTime: null, keys: { ...keys, auth: `${keys.auth}==` } }, label: "  Chrome on   Windows " });
    expect(parsed).toEqual({ ok: true, subscription: { endpoint, p256dh: keys.p256dh, auth: keys.auth }, label: "Chrome on Windows", applicationServerKey: null });
  });

  it("reads the optional server key the browser subscribed with", () => {
    const keys = browserKeys();
    const serverKey = browserKeys().p256dh;
    const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys };
    expect(parseSubscriptionBody({ subscription, applicationServerKey: `${serverKey}=` })).toMatchObject({ ok: true, applicationServerKey: serverKey });
    expect(parseSubscriptionBody({ subscription, applicationServerKey: null })).toMatchObject({ ok: true, applicationServerKey: null });
    expect(parseSubscriptionBody({ subscription, applicationServerKey: "not a key" })).toEqual({ ok: false, reason: "invalid_keys" });
    expect(parseSubscriptionBody({ subscription, applicationServerKey: 42 })).toEqual({ ok: false, reason: "invalid_keys" });
  });

  it("says why a body is refused", () => {
    const keys = browserKeys();
    expect(parseSubscriptionBody(null)).toEqual({ ok: false, reason: "invalid" });
    expect(parseSubscriptionBody({ subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/abc" } })).toEqual({ ok: false, reason: "invalid" });
    expect(parseSubscriptionBody({ subscription: { endpoint: "https://evil.example/x", keys } })).toEqual({ ok: false, reason: "unsupported_endpoint" });
    expect(parseSubscriptionBody({ subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "AAAA", auth: keys.auth } } })).toEqual({
      ok: false,
      reason: "invalid_keys",
    });
  });

  it("cleans labels to plain text", () => {
    expect(cleanLabel(`<script>${String.fromCharCode(0x202e)}Phone</script>`)).toBe("script Phone/script");
    expect(cleanLabel("x".repeat(100))).toHaveLength(60);
    expect(cleanLabel("   ")).toBeNull();
    expect(cleanLabel(5)).toBeNull();
  });
});
