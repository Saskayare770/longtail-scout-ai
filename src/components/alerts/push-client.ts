"use client";

/**
 * Browser side of alert notifications (Web Push): registers /sw.js, asks for
 * permission, subscribes with the server's public key and tells the server
 * where to send. Works on desktop browsers and Android; on iPhone/iPad only
 * after "Add to Home Screen" (iOS 16.4+). Push needs a secure origin: https,
 * or http://localhost while developing.
 */

export type PushState =
  /** This browser has no Web Push (or the page is not on https). */
  | "unsupported"
  /** iPhone/iPad Safari: install the app on the home screen first. */
  | "needs-install"
  /** The person blocked notifications for this site in the browser. */
  | "denied"
  | "off"
  | "on";

export class PushError extends Error {}

/**
 * Whose account turned notifications on in this browser (a user id). The push
 * subscription belongs to the browser, not to a session, so without this a
 * second person signing in on a shared computer would silently re-register
 * the first person's device for their own alerts.
 */
export const PUSH_OWNER_KEY = "ltsai.push.owner.v1";

function readOwner(): string | null {
  try {
    return window.localStorage.getItem(PUSH_OWNER_KEY);
  } catch {
    return null;
  }
}

function writeOwner(userId: string | null): void {
  try {
    if (userId) window.localStorage.setItem(PUSH_OWNER_KEY, userId);
    else window.localStorage.removeItem(PUSH_OWNER_KEY);
  } catch {
    // Storage blocked: the next resync then treats the subscription as nobody's and turns it off.
  }
}

function isAppleMobile(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  return navigator.serviceWorker.getRegistration("/");
}

export async function currentPushState(): Promise<PushState> {
  if (!pushSupported()) return isAppleMobile() && !isStandalone() ? "needs-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  try {
    const subscription = await (await registration())?.pushManager.getSubscription();
    return subscription && Notification.permission === "granted" ? "on" : "off";
  } catch {
    return "off";
  }
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.byteLength) return false;
  const view = new Uint8Array(a);
  return view.every((byte, index) => byte === b[index]);
}

/** A short, non-identifying name for this device ("Chrome on Android"), shown nowhere but the account's own list. */
export function deviceLabel(userAgent = navigator.userAgent): string {
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "Browser";
  const system = /Android/.test(userAgent)
    ? "Android"
    : /iPhone|iPad|iPod/.test(userAgent)
      ? "iOS"
      : /Windows/.test(userAgent)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(userAgent)
          ? "macOS"
          : /Linux/.test(userAgent)
            ? "Linux"
            : "device";
  return `${browser} on ${system}`;
}

async function readError(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? fallback;
}

/** The server's current VAPID public key, or null when it can't be read (never throws). */
async function fetchServerKey(): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const response = await fetch("/api/push/key", { cache: "no-store" });
    if (!response.ok) return null;
    const { publicKey } = (await response.json()) as { publicKey?: unknown };
    return typeof publicKey === "string" && publicKey ? base64UrlToBytes(publicKey) : null;
  } catch {
    return null;
  }
}

function bytesToBase64Url(buffer: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Registers the subscription with the signed-in session. Sends the server key
 * the browser subscribed with, so the server can answer 409 `stale_key` when
 * that key is no longer current.
 */
function registerWithAccount(subscription: PushSubscription): Promise<Response> {
  const key = subscription.options.applicationServerKey;
  return fetch("/api/me/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      subscription: subscription.toJSON(),
      label: deviceLabel(),
      ...(key ? { applicationServerKey: bytesToBase64Url(key) } : {}),
    }),
  });
}

async function isStaleKey(response: Response): Promise<boolean> {
  if (response.status !== 409) return false;
  const data = (await response.clone().json().catch(() => null)) as { code?: unknown } | null;
  return data?.code === "stale_key";
}

/** Ends this browser's subscription; true only when the browser confirmed it. */
async function unsubscribeLocally(subscription: PushSubscription): Promise<boolean> {
  return subscription.unsubscribe().then(
    (done) => done === true,
    () => false,
  );
}

/**
 * Asks for permission (must run from a click), subscribes this device and
 * registers it with the account of `userId` (the signed-in user), who is
 * remembered as the owner of this browser's subscription.
 */
export async function enablePush(userId: string): Promise<void> {
  if (!pushSupported()) throw new PushError("This browser can't show notifications from websites.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new PushError(
      permission === "denied"
        ? "Notifications are blocked for this site. Allow them in the browser's site settings, then try again."
        : "Notifications were not allowed.",
    );
  }
  const keyResponse = await fetch("/api/push/key", { cache: "no-store" });
  if (!keyResponse.ok) throw new PushError(await readError(keyResponse, "Notifications are not available on this server yet."));
  const { publicKey } = (await keyResponse.json()) as { publicKey?: string };
  if (!publicKey) throw new PushError("Notifications are not available on this server yet.");
  const serverKey = base64UrlToBytes(publicKey);

  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  const ready = await navigator.serviceWorker.ready;
  let subscription = await ready.pushManager.getSubscription();
  if (subscription && (!sameKey(subscription.options.applicationServerKey, serverKey) || readOwner() !== userId)) {
    // Subscribed with an older server key, or for someone else: start over with a fresh endpoint.
    if (!(await unsubscribeLocally(subscription))) throw new PushError("This device could not be registered for alerts. Try again.");
    subscription = null;
  }
  subscription ??= await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
  // Recorded before the server call so another tab's resync never mistakes the new subscription for someone else's.
  writeOwner(userId);

  const response = await registerWithAccount(subscription);
  if (!response.ok) {
    if (await unsubscribeLocally(subscription)) writeOwner(null);
    throw new PushError(await readError(response, "This device could not be registered for alerts."));
  }
}

/**
 * Stops notifications on this device. The account forgets the device (with
 * `tellServer`, the default) only after the browser confirmed the
 * unsubscribe; if the browser refuses, this throws a PushError and nothing on
 * the server changes. Sign-out and account deletion pass `tellServer: false`:
 * the server already deleted the subscription together with the session.
 */
export async function disablePush({ tellServer = true }: { tellServer?: boolean } = {}): Promise<void> {
  if (!pushSupported()) return;
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription) return;
  const { endpoint } = subscription;
  if (!(await unsubscribeLocally(subscription))) {
    throw new PushError("Notifications could not be turned off on this device. Try again, or block them in the browser's site settings.");
  }
  writeOwner(null);
  if (tellServer) {
    await fetch("/api/me/push", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint }),
    }).catch(() => undefined);
  }
}

export async function sendTestPush(): Promise<{ sent: number; failed: number }> {
  const response = await fetch("/api/me/push/test", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (!response.ok) throw new PushError(await readError(response, "The test notification could not be sent."));
  return (await response.json()) as { sent: number; failed: number };
}

/**
 * Runs once per page load with the signed-in user's id (null when signed out).
 *
 * - Nobody signed in, or the subscription was turned on by someone else: the
 *   browser's subscription is ended locally (the server dropped it with that
 *   person's session) and never registered for the current account.
 * - The owner is signed in: if the server's key changed, the device
 *   resubscribes silently (permission is already granted), then the
 *   subscription is registered again (idempotent on the server), which keeps
 *   the account's device list right after a server reset.
 *
 * Never asks for permission and never throws.
 */
/** The signed-in user id according to the server: a string, null when signed out, undefined when it can't be told. */
async function currentUserId(): Promise<string | null | undefined> {
  try {
    const response = await fetch("/api/me", { cache: "no-store" });
    if (!response.ok) return undefined;
    const data = (await response.json()) as { user?: { id?: unknown } | null };
    if (data.user === null) return null;
    return typeof data.user?.id === "string" ? data.user.id : undefined;
  } catch {
    return undefined;
  }
}

export async function resyncPush(userId: string | null): Promise<void> {
  if (!pushSupported()) return;
  try {
    const reg = await registration();
    let subscription = (await reg?.pushManager.getSubscription()) ?? null;
    if (!reg || !subscription) return;

    if (userId === null && readOwner() !== null) {
      // The page can render signed out when the account lookup was merely slow (it gives up after
      // 1.5 s). Ask again before dropping the owner's device: only a confirmed sign-out unsubscribes.
      const confirmed = await currentUserId();
      if (confirmed === undefined) return; // couldn't tell (offline / server error): leave it alone
      if (confirmed !== null) userId = confirmed;
    }
    if (userId === null || readOwner() !== userId) {
      if (await unsubscribeLocally(subscription)) writeOwner(null);
      return;
    }
    if (Notification.permission !== "granted") return;

    const serverKey = await fetchServerKey();
    const currentKey = subscription.options.applicationServerKey;
    // A browser that doesn't report the key is left alone (the server drops mismatched subscriptions itself).
    if (serverKey && currentKey && !sameKey(currentKey, serverKey)) {
      if (!(await unsubscribeLocally(subscription))) return;
      try {
        subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
      } catch {
        writeOwner(null);
        return;
      }
    }
    const response = await registerWithAccount(subscription);
    if (serverKey && (await isStaleKey(response))) {
      // The server moved to a new key the browser didn't report: subscribe again with it, once.
      if (!(await unsubscribeLocally(subscription))) return;
      try {
        subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
      } catch {
        writeOwner(null);
        return;
      }
      await registerWithAccount(subscription);
    }
  } catch {
    // Best effort: the toggle shows the real state and can turn notifications on again.
  }
}
