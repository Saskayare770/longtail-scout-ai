import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Client } from "@libsql/client";
import { generateVAPIDKeys, sendNotification, type PushSubscription, type RequestOptions } from "web-push";
import {
  deleteSubscriptionById,
  getAppSecret,
  listSubscriptions,
  markPushDelivered,
  pruneUndeliverable,
  putAppSecretOnce,
  recordPushFailure,
} from "@/lib/alerts/store";
import { endpointHost, isAllowedPushEndpoint } from "@/lib/alerts/subscription";
import packageJson from "../../../package.json";

/**
 * Web Push delivery (VAPID). Keys come from VAPID_PUBLIC_KEY /
 * VAPID_PRIVATE_KEY when both are set and valid, otherwise from a pair
 * generated once and kept in app_secrets. The private key is never logged
 * or returned; only the public key leaves the server (GET /api/push/key).
 *
 * Only devices bound to a live session and subscribed with the current
 * public key are sent to (others are deleted first). Endpoints are re-checked
 * against the push-service allow-list before every send. 404/410 from the
 * push service means the browser dropped the subscription, so the row is
 * deleted; other permanent refusals (4xx except 429) are counted, at most
 * once per device per run, and the row is dropped after MAX_PUSH_FAILURES.
 * Network errors, timeouts, 429 and 5xx are the push service's problem and
 * never count against the device.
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

/** Shared by every send of one alert run: devices that already failed in this run are not tried (or counted) again. */
export interface PushRun {
  failed: Set<string>;
}

export function newPushRun(): PushRun {
  return { failed: new Set() };
}

export const PUSH_TTL_SECONDS = 3_600;
const PUSH_TIMEOUT_MS = 10_000;
const VAPID_SECRET_NAME = "vapid_keys";
const TOPIC_SECRET_NAME = "push_topic_key";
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
  if (isKeyPair(keys)) return { publicKey: keys.publicKey.replace(/=+$/, ""), privateKey: keys.privateKey.replace(/=+$/, "") };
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

/** Caches one promise per database client; a failed load is forgotten so the next call retries. */
function memoPerClient<T>(cache: WeakMap<Client, Promise<T>>, client: Client, load: () => Promise<T>): Promise<T> {
  let pending = cache.get(client);
  if (!pending) {
    pending = load();
    cache.set(client, pending);
    pending.catch(() => cache.delete(client));
  }
  return pending;
}

/** The VAPID key pair in use (environment first, else generated once and stored). */
export function getVapidKeys(client: Client, env: Record<string, string | undefined> = process.env): Promise<VapidKeys> {
  const fromEnv = vapidKeysFromEnv(env);
  if (fromEnv) return Promise.resolve(fromEnv);
  return memoPerClient(storedKeys, client, () => loadOrCreateKeys(client));
}

function httpsUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/** The project's public repository page (package.json `homepage`, else `repository`), https only. */
export function projectUrl(pkg: { homepage?: unknown; repository?: unknown } = packageJson): string | null {
  const repository = typeof pkg.repository === "string" ? pkg.repository : (pkg.repository as { url?: unknown } | undefined)?.url;
  for (const raw of [pkg.homepage, typeof repository === "string" ? repository.replace(/^git\+/, "").replace(/\.git$/, "") : null]) {
    const url = httpsUrl(raw);
    if (url) return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  }
  return null;
}

/**
 * Contact for push services (VAPID `sub`): VAPID_SUBJECT (https: or mailto:),
 * else the public SITE_URL (https), else the project's public repository URL,
 * else a placeholder. Never a mailbox taken from other settings (SMTP_USER is
 * the sign-in mailer, not a public contact).
 */
export function vapidSubject(env: Record<string, string | undefined> = process.env, project: string | null = projectUrl()): string {
  const explicit = env.VAPID_SUBJECT?.trim();
  if (explicit) {
    if (/^mailto:[^\s@]+@[^\s@]+$/.test(explicit)) return explicit;
    if (httpsUrl(explicit)) return explicit;
  }
  const site = httpsUrl(env.SITE_URL);
  if (site) return site.origin;
  return project ?? FALLBACK_SUBJECT;
}

const topicKeys = new WeakMap<Client, Promise<string>>();

/** Server secret for push topics, generated once and kept in app_secrets (first writer wins). */
function topicKey(client: Client): Promise<string> {
  return memoPerClient(topicKeys, client, async () => {
    const existing = await getAppSecret(client, TOPIC_SECRET_NAME);
    if (existing && existing.length >= 32) return existing;
    return putAppSecretOnce(client, TOPIC_SECRET_NAME, randomBytes(32).toString("base64url"));
  });
}

/**
 * Push-service topic (≤ 32 base64url chars), so queued messages for the same
 * alert collapse. Push services can read it, so it is a keyed hash: without
 * the server secret nobody can tell which token or alert kind it stands for.
 */
export function topicFor(secret: string, tag: string): string {
  return createHmac("sha256", secret).update(`push-topic:${tag}`).digest("base64url").slice(0, 32);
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

/**
 * - gone: 404/410, the browser dropped the subscription → delete now.
 * - refused: another 4xx except 429 (bad keys, VAPID mismatch, payload refused) → counts against the device.
 * - transient: network error, timeout, 429, 5xx → the push service's problem, never counted.
 */
export function pushFailureKind(error: unknown): "gone" | "refused" | "transient" {
  const status = statusOf(error);
  if (status === 404 || status === 410) return "gone";
  if (status !== null && status >= 400 && status < 500 && status !== 429) return "refused";
  return "transient";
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
  /** The alert run this send belongs to (a device that failed earlier in the run is skipped). */
  run?: PushRun;
}

/** Sends one notification to every deliverable device of the user. Never throws for a single device's failure. */
export function pushToUser(client: Client, userId: string, payload: PushPayload, options: PushOptions = {}): Promise<{ sent: number; failed: number }> {
  return pushManyToUser(client, userId, [payload], options);
}

/** The worst failure among one device's sends: gone beats refused beats transient. */
function worstFailure(errors: readonly unknown[]): { kind: "gone" | "refused" | "transient"; error: unknown } {
  let worst: { kind: "gone" | "refused" | "transient"; error: unknown } = { kind: "transient", error: errors[0] };
  for (const error of errors) {
    const kind = pushFailureKind(error);
    if (kind === "gone") return { kind, error };
    if (kind === "refused" && worst.kind === "transient") worst = { kind, error };
  }
  return worst;
}

/**
 * Sends several notifications to every deliverable device of the user, all at
 * once (every device, every payload in parallel), so one account's alerts
 * take one push round trip, not one per alert. Devices are pruned and listed
 * once; a failing device is counted at most once per run and its bookkeeping
 * is written once; a delivered device is marked once. `sent` / `failed`
 * count deliveries (device × payload). Never throws for a single device's
 * failure.
 */
export async function pushManyToUser(
  client: Client,
  userId: string,
  payloads: readonly PushPayload[],
  options: PushOptions = {},
): Promise<{ sent: number; failed: number }> {
  if (payloads.length === 0) return { sent: 0, failed: 0 };
  const env = options.env ?? process.env;
  const send = options.send ?? sendNotification;
  const now = options.now ?? Date.now();
  const run = options.run ?? newPushRun();
  const keys = await getVapidKeys(client, env);
  // Devices of ended/expired sessions or of another server key are removed, never contacted.
  await pruneUndeliverable(client, userId, keys.publicKey, now);
  const subscriptions = (await listSubscriptions(client, userId)).filter((subscription) => !run.failed.has(subscription.id));
  if (subscriptions.length === 0) return { sent: 0, failed: 0 };
  const topicSecret = await topicKey(client);
  const vapidDetails = { subject: vapidSubject(env), publicKey: keys.publicKey, privateKey: keys.privateKey };
  const messages = payloads.map((payload) => {
    const clean = cleanPayload(payload);
    const requestOptions: RequestOptions = {
      vapidDetails,
      TTL: PUSH_TTL_SECONDS,
      urgency: "normal",
      topic: topicFor(topicSecret, clean.tag),
      timeout: PUSH_TIMEOUT_MS,
    };
    return { body: JSON.stringify(clean), requestOptions };
  });

  const outcomes = await Promise.all(
    subscriptions.map(async (subscription) => {
      if (!isAllowedPushEndpoint(subscription.endpoint)) {
        await deleteSubscriptionById(client, subscription.id);
        return { sent: 0, failed: messages.length };
      }
      const target = { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } };
      const errors = (
        await Promise.all(
          messages.map(async ({ body, requestOptions }) => {
            try {
              await send(target, body, requestOptions);
              return null;
            } catch (error) {
              return { error };
            }
          }),
        )
      ).filter((result): result is { error: unknown } => result !== null);
      const delivered = messages.length - errors.length;
      const worst = errors.length > 0 ? worstFailure(errors.map((item) => item.error)) : null;
      if (worst) {
        logPushFailure(subscription.endpoint, worst.error, now);
        // Not tried again in this run, so it is counted at most once per run.
        const firstThisRun = !run.failed.has(subscription.id);
        run.failed.add(subscription.id);
        if (firstThisRun) {
          try {
            if (worst.kind === "gone") await deleteSubscriptionById(client, subscription.id);
            else if (worst.kind === "refused") await recordPushFailure(client, subscription.id);
          } catch {
            // Bookkeeping is best effort; the next send tries again.
          }
        }
      }
      // A partial delivery never resets a refusal just counted (or revives a deleted device).
      if (delivered > 0 && (!worst || worst.kind === "transient")) {
        try {
          await markPushDelivered(client, subscription.id, now);
        } catch {
          // Delivered anyway.
        }
      }
      return { sent: delivered, failed: errors.length };
    }),
  );
  return outcomes.reduce((total, outcome) => ({ sent: total.sent + outcome.sent, failed: total.failed + outcome.failed }), { sent: 0, failed: 0 });
}
