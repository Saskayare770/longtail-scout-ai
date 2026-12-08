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

/** Asks for permission (must run from a click), subscribes this device and registers it with the account. */
export async function enablePush(): Promise<void> {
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
  if (subscription && !sameKey(subscription.options.applicationServerKey, serverKey)) {
    // Subscribed with an older server key: start over.
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });

  const response = await fetch("/api/me/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ subscription: subscription.toJSON(), label: deviceLabel() }),
  });
  if (!response.ok) {
    await subscription.unsubscribe().catch(() => undefined);
    throw new PushError(await readError(response, "This device could not be registered for alerts."));
  }
}

/**
 * Stops notifications on this device. With `tellServer` (the default) the
 * account forgets the device too; sign-out and account deletion pass false
 * when the server side is already handled.
 */
export async function disablePush({ tellServer = true }: { tellServer?: boolean } = {}): Promise<void> {
  if (!pushSupported()) return;
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription) return;
  const { endpoint } = subscription;
  await subscription.unsubscribe().catch(() => undefined);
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
 * Re-registers this device's existing subscription with the signed-in account
 * (idempotent on the server). Keeps the account's device list right after a
 * sign-out elsewhere or a server reset. Never asks for permission.
 */
export async function resyncPush(): Promise<void> {
  if (!pushSupported() || Notification.permission !== "granted") return;
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription) return;
  await fetch("/api/me/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ subscription: subscription.toJSON(), label: deviceLabel() }),
  }).catch(() => undefined);
}
