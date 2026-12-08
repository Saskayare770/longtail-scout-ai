"use client";

import { useSyncExternalStore } from "react";
import { preferencesStore } from "@/components/providers/preferences-provider";
import { researchHistoryStore } from "@/components/providers/research-history-provider";
import { watchlistStore } from "@/components/providers/watchlist-provider";

/**
 * Shared state between AccountSync (which keeps this browser and the account
 * in step) and the places that end a session (sign-out, account deletion).
 */

export type SyncKind = "preferences" | "watchlist" | "research";
export const SYNC_KINDS: readonly SyncKind[] = ["preferences", "watchlist", "research"];

/**
 * Whose data this browser holds and which kinds changed here without being
 * saved to the account yet. Persisted, so a closed tab or a failed save is
 * retried on the next visit instead of being overwritten by the account copy.
 */
export interface SyncMeta {
  owner: string | null;
  dirty: SyncKind[];
}

export const SYNC_META_KEY = "ltsai.sync.v1";

export function readSyncMeta(): SyncMeta {
  try {
    const value = JSON.parse(window.localStorage.getItem(SYNC_META_KEY) ?? "null") as Partial<SyncMeta> | null;
    return {
      owner: typeof value?.owner === "string" ? value.owner : null,
      dirty: Array.isArray(value?.dirty) ? SYNC_KINDS.filter((kind) => value.dirty?.includes(kind)) : [],
    };
  } catch {
    return { owner: null, dirty: [] };
  }
}

export function writeSyncMeta(meta: SyncMeta | null): void {
  try {
    if (meta) window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
    else window.localStorage.removeItem(SYNC_META_KEY);
  } catch {
    // Blocked storage: sync still works for this tab, it just can't remember pending saves.
  }
}

// ------------------------------------------------------------- status for the UI

export type SyncStatus = "idle" | "syncing" | "synced" | "error";

let status: SyncStatus = "idle";
const statusListeners = new Set<() => void>();

export function setSyncStatus(next: SyncStatus): void {
  if (status === next) return;
  status = next;
  for (const listener of statusListeners) listener();
}

function subscribeStatus(listener: () => void) {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

/** "synced" once this browser and the account match; "error" while saving keeps failing. */
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeStatus, () => status, () => "idle" as const);
}

// ------------------------------------------------------------- control

interface ActiveSync {
  /** Sends every unsaved change now; resolves true when all were saved. */
  flush: () => Promise<boolean>;
  /** Stops saving; returns a function that resumes. */
  pause: () => () => void;
}

let active: ActiveSync | null = null;

export function registerActiveSync(sync: ActiveSync | null): void {
  active = sync;
}

export function flushAccountSync(): Promise<boolean> {
  return active ? active.flush() : Promise.resolve(true);
}

export function pauseAccountSync(): () => void {
  return active ? active.pause() : () => undefined;
}

/**
 * Removes the account's synced data from this browser (watchlist, research
 * history, preferences) so the next person on a shared computer starts
 * clean. Call only after saving has been paused or the session has ended.
 */
export function clearSyncedBrowserData(): void {
  watchlistStore.replace([]);
  researchHistoryStore.replace([]);
  preferencesStore.replace({});
  writeSyncMeta(null);
}
