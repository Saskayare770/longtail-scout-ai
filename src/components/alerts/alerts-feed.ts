"use client";

import { useEffect, useSyncExternalStore } from "react";
import { resyncPush } from "@/components/alerts/push-client";

/** One alert the server fired for the signed-in account (GET /api/me/alerts). */
export interface AlertEvent {
  id: string;
  tokenId: string;
  kind: "price_above" | "price_below" | "move_24h";
  title: string;
  body: string;
  url: string;
  price: number | null;
  threshold: number | null;
  createdAt: string;
  read: boolean;
}

export interface AlertsFeed {
  /** null until the first load. */
  events: AlertEvent[] | null;
  unread: number;
  error: boolean;
}

const KINDS = new Set(["price_above", "price_below", "move_24h"]);
const EMPTY: AlertsFeed = { events: null, unread: 0, error: false };
const POLL_MS = 60_000;

let state: AlertsFeed = EMPTY;
const listeners = new Set<() => void>();

function set(next: AlertsFeed) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Defensive parse: anything malformed is dropped; links stay on this site. */
export function parseAlertEvents(value: unknown): AlertEvent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw): AlertEvent[] => {
    if (typeof raw !== "object" || raw === null) return [];
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.tokenId !== "string" || !KINDS.has(item.kind as string)) return [];
    const url = text(item.url, 300);
    return [
      {
        id: item.id,
        tokenId: item.tokenId.slice(0, 200),
        kind: item.kind as AlertEvent["kind"],
        title: text(item.title, 160) || "Price alert",
        body: text(item.body, 400),
        url: url.startsWith("/") && !url.startsWith("//") ? url : `/token/${encodeURIComponent(item.tokenId)}`,
        price: numberOrNull(item.price),
        threshold: numberOrNull(item.threshold),
        createdAt: text(item.createdAt, 40),
        read: item.read === true,
      },
    ];
  });
}

export async function refreshAlerts(): Promise<void> {
  try {
    const response = await fetch("/api/me/alerts?limit=50", { cache: "no-store" });
    if (!response.ok) throw new Error(String(response.status));
    const data = (await response.json()) as { events?: unknown; unread?: unknown };
    const events = parseAlertEvents(data.events);
    set({ events, unread: typeof data.unread === "number" ? data.unread : events.filter((event) => !event.read).length, error: false });
  } catch {
    set({ ...state, error: true });
  }
}

/** Marks alerts as read (all of them, or the given ids); the list updates at once and is confirmed by the server. */
export async function markAlertsRead(ids: string[] | "all"): Promise<void> {
  const chosen = ids === "all" ? null : new Set(ids);
  const events = state.events?.map((event) => (chosen === null || chosen.has(event.id) ? { ...event, read: true } : event)) ?? null;
  set({ ...state, events, unread: events ? events.filter((event) => !event.read).length : 0 });
  try {
    const response = await fetch("/api/me/alerts/read", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ids === "all" ? { all: true } : { ids }),
    });
    if (!response.ok) throw new Error(String(response.status));
    const data = (await response.json()) as { unread?: unknown };
    if (typeof data.unread === "number") set({ ...state, unread: data.unread });
  } catch {
    void refreshAlerts();
  }
}

// One poller per tab, however many components read the feed.
let pollers = 0;
let stopPolling: (() => void) | null = null;
let resynced = false;

function startPolling(): () => void {
  pollers += 1;
  if (pollers === 1) {
    if (!resynced) {
      resynced = true;
      // Once per page load: make sure the account still knows this device.
      void resyncPush().catch(() => undefined);
    }
    const tick = () => {
      if (document.visibilityState === "visible") void refreshAlerts();
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    // The service worker posts a message when a notification arrives while the app is open.
    const onMessage = (event: MessageEvent) => {
      if ((event.data as { type?: unknown } | null)?.type === "ltsai:alert") void refreshAlerts();
    };
    const worker = "serviceWorker" in navigator ? navigator.serviceWorker : null;
    worker?.addEventListener("message", onMessage);
    stopPolling = () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      worker?.removeEventListener("message", onMessage);
    };
  }
  return () => {
    pollers -= 1;
    if (pollers === 0) {
      stopPolling?.();
      stopPolling = null;
    }
  };
}

/** The signed-in account's alerts, kept fresh while the page is visible. Signed out: always empty. */
export function useAlertsFeed(signedIn: boolean): AlertsFeed {
  const feed = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  useEffect(() => (signedIn ? startPolling() : undefined), [signedIn]);
  return signedIn ? feed : EMPTY;
}
