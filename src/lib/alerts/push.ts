import { createHash } from "node:crypto";
import type { Client } from "@libsql/client";
import { generateVAPIDKeys, sendNotification, type PushSubscription, type RequestOptions } from "web-push";
import {
  deleteSubscriptionById,
  getAppSecret,
  listSubscriptions,
  markPushDelivered,
  putAppSecretOnce,
  recordPushFailure,
} from "@/lib/alerts/store";
import { endpointHost, isAllowedPushEndpoint } from "@/lib/alerts/subscription";
import { siteUrl } from "@/lib/site";

/**
 * Web Push delivery (VAPID). Keys come from VAPID_PUBLIC_KEY /
 * VAPID_PRIVATE_KEY when both are set and valid, otherwise from a pair
 * generated once and kept in app_secrets. The private key is never logged
 * or returned; only the public key leaves the server (GET /api/push/key).
 *
 * Endpoints are re-checked against the push-service allow-list before every
 * send. 404/410 from the push service means the browser dropped the
 * subscription, so the row is deleted; other failures are counted and the
 * row is dropped after MAX_PUSH_FAILURES.
 */

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Same-origin path the notification opens. */
  url: string;
  /** Notification tag (a newer notification with the same tag replaces the older one). */
  tag: string;
}

export type PushSender = (subscription: PushSubscription, payload: string, options: RequestOptions) => Promise<unknown>;

export const PUSH_TTL_SECONDS = 3_600;
const PUSH_TIMEOUT_MS = 10_000;
const VAPID_SECRET_NAME = "vapid_keys";
const FALLBACK_SUBJECT = "mailto:alerts@localhost.invalid";

function base64urlBytes(value: string | undefined): number {
  if (!value || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return -1;
  return Buffer.from(value.replace(/=+$/, ""), "base64url").length;
}

function isKeyPair(keys: Partial<VapidKeys> | null | undefined): keys is VapidKeys {
  return !!keys && base64urlBytes(keys.publicKey) === 65 && base64urlBytes(keys.privateKey) === 32;
}

let warnedEnv = false;

/** VAPID keys from the environment, when both are set and well-formed; null otherwise. */
export function vapidKeysFromEnv(env: Record<string, string | undefined> = process.env): VapidKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey && !privateKey) return null;
  const keys = { publicKey: publicKey ?? "", privateKey: privateKey ?? "" };
  if (isKeyPair(keys)) return keys;
  if (!warnedEnv) {
    warnedEnv = true;
    console.warn("[alerts] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY must both be set to a valid key pair; using the generated keys instead.");
  }
  return null;
}

const storedKeys = new WeakMap<Client, Promise<VapidKeys>>();

async function loadOrCreateKeys(client: Client): Promise<VapidKeys> {
  const parse = (raw: string | null): VapidKeys | null => {
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as Partial<VapidKeys>;
      return isKeyPair(value) ? { publicKey: value.publicKey, privateKey: value.privateKey } : null;
    } catch {
      return null;
    }
  };
  const existing = parse(await getAppSecret(client, VAPID_SECRET_NAME));
  if (existing) return existing;
  const fresh = generateVAPIDKeys();
  // First writer wins, so parallel processes all end up with the same pair.
  const stored = parse(await putAppSecretOnce(client, VAPID_SECRET_NAME, JSON.stringify({ publicKey: fresh.publicKey, privateKey: fresh.privateKey })));
  if (!stored) throw new Error("stored VAPID keys are unreadable");
  return stored;
}

/** The VAPID key pair in use (environment first, else generated once and stored). */
export function getVapidKeys(client: Client, env: Record<string, string | undefined> = process.env): Promise<VapidKeys> {
  const fromEnv = vapidKeysFromEnv(env);
  if (fromEnv) return Promise.resolve(fromEnv);
  let pending = storedKeys.get(client);
  if (!pending) {
    pending = loadOrCreateKeys(client);
    storedKeys.set(client, pending);
    pending.catch(() => storedKeys.delete(client));
  }
  return pending;
}

/**
 * Contact for push services (VAPID `sub`): VAPID_SUBJECT (https: or mailto:),
 * else the public SITE_URL, else mailto:SMTP_USER, else a placeholder.
 */
export function vapidSubject(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.VAPID_SUBJECT?.trim();
  if (explicit) {
    if (/^mailto:[^\s@]+@[^\s@]+$/.test(explicit)) return explicit;
    try {
      if (new URL(explicit).protocol === "https:") return explicit;
    } catch {
      // fall through
    }
  }
  const site = siteUrl();
  if (site) return site.origin;
  const smtpUser = env.SMTP_USER?.trim();
  if (smtpUser && /^[^\s@:]+@[^\s@]+\.[^\s@]+$/.test(smtpUser)) return `mailto:${smtpUser}`;
  return FALLBACK_SUBJECT;
}

/** Push-service topic (≤ 32 base64url chars) derived from the tag, so queued messages for the same alert collapse. */
function topicFor(tag: string): string {
  return createHash("sha256").update(tag).digest("base64url").slice(0, 32);
}

/** Tags stay within the service worker's 64 characters; long ones keep a hash so two tokens never share a tag. */
function compactTag(tag: string): string {
  if (tag.length <= 64) return tag;
  return `${tag.slice(0, 40)}~${createHash("sha256").update(tag).digest("base64url").slice(0, 16)}`;
}

function cleanPayload(payload: PushPayload): PushPayload {
  const url = payload.url.startsWith("/") && !payload.url.startsWith("//") && !payload.url.includes("\\") ? payload.url : "/";
  return { title: payload.title.slice(0, 120), body: payload.body.slice(0, 300), url: url.slice(0, 300), tag: compactTag(payload.tag) };
}

function statusOf(error: unknown): number | null {
  const status = typeof error === "object" && error !== null ? (error as { statusCode?: unknown }).statusCode : undefined;
  return typeof status === "number" ? status : null;
}

const lastLogged = new Map<string, number>();
function logPushFailure(endpoint: string, error: unknown, now: number): void {
  const status = statusOf(error);
  const reason = status !== null ? `status ${status}` : error instanceof Error ? error.name : "error";
  const key = `${endpointHost(endpoint)}:${reason}`;
  if ((lastLogged.get(key) ?? 0) > now - 60_000) return;
  if (lastLogged.size > 200) lastLogged.clear();
  lastLogged.set(key, now);
  // Host and status only: the endpoint path is a capability token.
  console.warn(`[alerts] push to ${endpointHost(endpoint)} failed (${reason})`);
}

export interface PushOptions {
  now?: number;
  send?: PushSender;
  env?: Record<string, string | undefined>;
}

/** Sends one notification to every device of the user. Never throws for a single device's failure. */
export async function pushToUser(client: Client, userId: string, payload: PushPayload, options: PushOptions = {}): Promise<{ sent: number; failed: number }> {
  const subscriptions = await listSubscriptions(client, userId);
  if (subscriptions.length === 0) return { sent: 0, failed: 0 };
  const env = options.env ?? process.env;
  const send = options.send ?? sendNotification;
  const now = options.now ?? Date.now();
  const keys = await getVapidKeys(client, env);
  const clean = cleanPayload(payload);
  const body = JSON.stringify(clean);
  const requestOptions: RequestOptions = {
    vapidDetails: { subject: vapidSubject(env), publicKey: keys.publicKey, privateKey: keys.privateKey },
    TTL: PUSH_TTL_SECONDS,
    urgency: "normal",
    topic: topicFor(clean.tag),
    timeout: PUSH_TIMEOUT_MS,
  };

  const outcomes = await Promise.all(
    subscriptions.map(async (subscription) => {
      if (!isAllowedPushEndpoint(subscription.endpoint)) {
        await deleteSubscriptionById(client, subscription.id);
        return false;
      }
      try {
        await send({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, body, requestOptions);
      } catch (error) {
        logPushFailure(subscription.endpoint, error, now);
        const status = statusOf(error);
        try {
          if (status === 404 || status === 410) await deleteSubscriptionById(client, subscription.id);
          else await recordPushFailure(client, subscription.id);
        } catch {
          // Bookkeeping is best effort; the next send tries again.
        }
        return false;
      }
      try {
        await markPushDelivered(client, subscription.id, now);
      } catch {
        // Delivered anyway.
      }
      return true;
    }),
  );
  const sent = outcomes.filter(Boolean).length;
  return { sent, failed: outcomes.length - sent };
}
