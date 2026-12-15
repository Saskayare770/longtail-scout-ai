"use client";

import { useEffect, useSyncExternalStore } from "react";
import { resyncPush } from "@/components/alerts/push-client";
import { useSessionUser } from "@/components/providers/session-provider";

/** One alert the server fired for the signed-in account (GET /api/me/alerts). */
export interface AlertEvent {
  id: string;
  tokenId: string;
  kind: "price_above" | "price_below" | "move_24h" | "whale_token" | "whale_wallet" | "whale_accumulation";
  /** Which way the price went, or a whale buy (up) / sell (down) (from the server; older events derive it from kind and title). */
  direction: "up" | "down";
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

/** The feed plus whose alerts it holds, so a feed loaded for one account is never shown to another. */
interface FeedState extends AlertsFeed {
  user: string | null;
}

const KINDS = new Set(["price_above", "price_below", "move_24h", "whale_token", "whale_wallet", "whale_accumulation"]);

/** Whale alerts (a large trade, a followed wallet, several wallets buying) rather than price alerts. */
export function isWhaleAlert(kind: AlertEvent["kind"]): boolean {
  return kind === "whale_token" || kind === "whale_wallet" || kind === "whale_accumulation";
}
const EMPTY: AlertsFeed = { events: null, unread: 0, error: false };
const POLL_MS = 60_000;

const INITIAL: FeedState = { ...EMPTY, user: null };

let state: FeedState = INITIAL;
/** Bumped on every account switch; answers to requests made before it are dropped. */
let generation = 0;
const listeners = new Set<() => void>();

function set(next: FeedState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Starts an empty feed for another account (sign-in, or a different account in the same tab). */
function switchUser(userId: string | null) {
  if (state.user === userId) return;
  generation += 1;
  set({ ...EMPTY, user: userId });
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

const LINK_BASE = "https://x.invalid";

/**
 * A same-site path for an alert link, or null. Parsed the way the browser
 * will, so "//evil.example", "/\evil.example" and absolute URLs are rejected.
 */
export function safeAlertPath(value: string): string | null {
  if (!value.startsWith("/")) return null;
  try {
    const url = new URL(value, LINK_BASE);
    if (url.origin !== LINK_BASE || !url.pathname.startsWith("/") || url.pathname.startsWith("//")) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

/** Direction for events stored before the server sent one: a 24h move is down when its title shows a minus before the number. */
function directionOf(item: Record<string, unknown>, kind: AlertEvent["kind"], title: string): AlertEvent["direction"] {
  if (item.direction === "up" || item.direction === "down") return item.direction;
  if (kind === "price_above") return "up";
  if (kind === "price_below") return "down";
  if (kind !== "move_24h") return "up";
  return /(?:^|\s)[−-]\s?\d/.test(title) ? "down" : "up";
}

/** Defensive parse: anything malformed is dropped; links stay on this site. */
export function parseAlertEvents(value: unknown): AlertEvent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw): AlertEvent[] => {
    if (typeof raw !== "object" || raw === null) return [];
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.tokenId !== "string" || !KINDS.has(item.kind as string)) return [];
    const kind = item.kind as AlertEvent["kind"];
    const title = text(item.title, 160) || (isWhaleAlert(kind) ? "Whale alert" : "Price alert");
    return [
      {
        id: item.id,
        tokenId: item.tokenId.slice(0, 200),
        kind,
        direction: directionOf(item, kind, title),
        title,
        body: text(item.body, 400),
        url: safeAlertPath(text(item.url, 300)) ?? `/token/${encodeURIComponent(item.tokenId)}`,
        price: numberOrNull(item.price),
        threshold: numberOrNull(item.threshold),
        createdAt: text(item.createdAt, 40),
        read: item.read === true,
      },
    ];
  });
}

export async function refreshAlerts(): Promise<void> {
  const { user } = state;
  if (user === null) return;
  const started = generation;
  try {
    const response = await fetch("/api/me/alerts?limit=50", { cache: "no-store" });
    if (started !== generation) return;
    if (response.status === 401) {
      // The session ended (signed out elsewhere, expired or deleted): keep nothing of the account's alerts.
      set({ ...EMPTY, user, error: true });
      return;
    }
    if (!response.ok) throw new Error(String(response.status));
    const data = (await response.json()) as { events?: unknown; unread?: unknown };
    if (started !== generation) return;
    const events = parseAlertEvents(data.events);
    set({ user, events, unread: typeof data.unread === "number" ? data.unread : events.filter((event) => !event.read).length, error: false });
  } catch {
    if (started === generation) set({ ...state, error: true });
  }
}

/** Marks alerts as read (all of them, or the given ids); the list updates at once and is confirmed by the server. */
export async function markAlertsRead(ids: string[] | "all"): Promise<void> {
  if (state.user === null) return;
  const started = generation;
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
    if (started === generation && typeof data.unread === "number") set({ ...state, unread: data.unread });
  } catch {
    if (started === generation) void refreshAlerts();
  }
}

// One poller per tab, however many components read the feed.
let pollers = 0;
let stopPolling: (() => void) | null = null;
/** The user id the push subscription was last checked for (undefined: not yet on this page load). */
let resyncedFor: string | null | undefined;

/** Once per page load and account: keeps this browser's push subscription tied to the person who turned it on. */
function resyncOnce(userId: string | null) {
  if (resyncedFor === userId) return;
  resyncedFor = userId;
  void resyncPush(userId).catch(() => undefined);
}

function startPolling(userId: string): () => void {
  pollers += 1;
  if (pollers === 1) {
    switchUser(userId);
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

/**
 * The signed-in account's alerts, kept fresh while the page is visible.
 * Signed out: always empty. Pass the signed-in user's id (null when signed
 * out); a boolean (older call sites) reads the id from the session instead.
 * Also checks this browser's push subscription once per page load, signed in
 * or not, so it is never kept for someone who is no longer here.
 */
export function useAlertsFeed(user?: string | null | boolean): AlertsFeed {
  const sessionUserId = useSessionUser()?.id ?? null;
  const userId = typeof user === "string" || user === null ? user : sessionUserId;
  const feed = useSyncExternalStore(subscribe, () => state, () => INITIAL);
  useEffect(() => {
    resyncOnce(userId);
    if (userId === null) {
      switchUser(null);
      return undefined;
    }
    return startPolling(userId);
  }, [userId]);
  return userId !== null && feed.user === userId ? feed : EMPTY;
}
