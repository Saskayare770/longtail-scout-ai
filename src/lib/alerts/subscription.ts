/**
 * Validation for browser push subscriptions (pure).
 *
 * The server later POSTs to the subscription's endpoint, so an endpoint is a
 * URL chosen by the visitor: accepting any URL would let anyone make this
 * server send requests to hosts of their choice (SSRF). Only https URLs on
 * the browser vendors' push services are accepted, on the default port,
 * without credentials. The same check runs again before every send.
 */

import { cleanPlainText } from "@/lib/alerts/text";

export const MAX_ENDPOINT_LENGTH = 2_048;
export const LABEL_MAX = 60;

/** Google's web-push paths (FCM / legacy GCM) on android.googleapis.com. */
const GOOGLE_PUSH_PATH = /^\/(?:fcm\/send|wp|gcm\/send)\/[^/]/;

function isSubdomainOf(host: string, domain: string): boolean {
  return host.endsWith(`.${domain}`) && host.length > domain.length + 1;
}

/** Is this an https endpoint on a known browser push service? */
export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length < 12 || endpoint.length > MAX_ENDPOINT_LENGTH) return false;
  if (/[\s\\]/.test(endpoint)) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  if (url.port !== "" && url.port !== "443") return false;
  if (url.pathname.length < 2) return false;
  const host = url.hostname.toLowerCase();
  // Chrome, Edge (Chromium), Opera, Samsung Internet, Android. Only Google's two push
  // hosts: other googleapis.com hosts (storage, APIs) must never receive our requests.
  if (host === "fcm.googleapis.com") return true;
  if (host === "android.googleapis.com") return GOOGLE_PUSH_PATH.test(url.pathname);
  // Firefox.
  if (host === "updates.push.services.mozilla.com" || isSubdomainOf(host, "push.services.mozilla.com")) return true;
  // Safari (macOS, iOS/iPadOS home-screen apps): web.push.apple.com and regional hosts.
  if (isSubdomainOf(host, "push.apple.com")) return true;
  // Legacy Edge / Windows (WNS).
  if (isSubdomainOf(host, "notify.windows.com")) return true;
  return false;
}

/** Host part only, for log lines (the endpoint path is a capability token and is never logged). */
export function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return "invalid";
  }
}

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** Decoded byte length of a base64url string, or null when it is not base64url. */
function decodedBytes(value: unknown, maxChars: number): Buffer | null {
  if (typeof value !== "string" || value.length === 0 || value.length > maxChars || !BASE64URL.test(value)) return null;
  return Buffer.from(value.replace(/=+$/, ""), "base64url");
}

/** The browser's P-256 public key: 65 bytes, uncompressed point (0x04 …). */
export function isValidP256dh(value: unknown): value is string {
  const bytes = decodedBytes(value, 100);
  return bytes !== null && bytes.length === 65 && bytes[0] === 0x04;
}

/** The browser's auth secret: 16 bytes. */
export function isValidAuthSecret(value: unknown): value is string {
  const bytes = decodedBytes(value, 32);
  return bytes !== null && bytes.length === 16;
}

/** A device label for the settings list: plain text, ≤ 60 chars, or null. */
export function cleanLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return cleanPlainText(value, LABEL_MAX) || null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type ParsedSubscription =
  | {
      ok: true;
      subscription: PushSubscriptionInput;
      label: string | null;
      /** The VAPID public key the browser subscribed with (unpadded base64url), when it sent one. */
      applicationServerKey: string | null;
    }
  | { ok: false; reason: "invalid" | "unsupported_endpoint" | "invalid_keys" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads `{ subscription: { endpoint, keys: { p256dh, auth } }, label?,
 * applicationServerKey? }` (the subscription is PushSubscription.toJSON();
 * `applicationServerKey` is the base64url VAPID public key the browser
 * subscribed with). Keys are stored without padding.
 */
export function parseSubscriptionBody(body: unknown): ParsedSubscription {
  if (!isRecord(body) || !isRecord(body.subscription)) return { ok: false, reason: "invalid" };
  const { endpoint, keys } = body.subscription;
  if (typeof endpoint !== "string" || !isRecord(keys)) return { ok: false, reason: "invalid" };
  if (!isAllowedPushEndpoint(endpoint)) return { ok: false, reason: "unsupported_endpoint" };
  if (!isValidP256dh(keys.p256dh) || !isValidAuthSecret(keys.auth)) return { ok: false, reason: "invalid_keys" };
  const serverKey = body.applicationServerKey;
  // Same format as the browser's own key: a P-256 point, 65 bytes uncompressed.
  if (serverKey !== undefined && serverKey !== null && !isValidP256dh(serverKey)) return { ok: false, reason: "invalid_keys" };
  return {
    ok: true,
    subscription: { endpoint, p256dh: keys.p256dh.replace(/=+$/, ""), auth: keys.auth.replace(/=+$/, "") },
    label: cleanLabel(body.label),
    applicationServerKey: typeof serverKey === "string" ? serverKey.replace(/=+$/, "") : null,
  };
}
