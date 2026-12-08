"use client";

import { useEffect } from "react";
import {
  readSyncMeta,
  registerActiveSync,
  setSyncStatus,
  SYNC_KINDS,
  writeSyncMeta,
  type SyncKind,
} from "@/components/account/sync-control";
import { preferencesStore } from "@/components/providers/preferences-provider";
import { researchHistoryStore } from "@/components/providers/research-history-provider";
import { useSession } from "@/components/providers/session-provider";
import { watchlistStore } from "@/components/providers/watchlist-provider";
import type { AiResearchRun } from "@/lib/ai/types";
import type { WatchItem } from "@/lib/types";

const HISTORY_MAX = 10;
const SAVE_DELAY_MS = 1_200;
/** Browsers drop keepalive requests above 64 KB; bigger saves stay marked unsaved and go next visit. */
const KEEPALIVE_MAX_BYTES = 60_000;

/** Watchlist union: the account's entry wins for a token both sides have; this browser's extra tokens are kept. */
export function mergeWatchlists(account: WatchItem[], local: WatchItem[]): WatchItem[] {
  const ids = new Set(account.map((item) => item.tokenId));
  return [...account, ...local.filter((item) => !ids.has(item.tokenId))];
}

/** Research union by run id, newest first, capped like the local history. */
export function mergeHistories(account: AiResearchRun[], local: AiResearchRun[]): AiResearchRun[] {
  const byId = new Map<string, AiResearchRun>();
  for (const run of [...account, ...local]) if (!byId.has(run.id)) byId.set(run.id, run);
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, HISTORY_MAX);
}

/**
 * Whose data this browser holds:
 * - "anonymous": saved while signed out (or before any account used it) → merged into the account once;
 * - "own": this account's data from an earlier visit → the account copy is the truth, except kinds changed here and not saved yet;
 * - "foreign": another account's leftovers (e.g. a session that expired on a shared computer) → never uploaded, replaced by the account copy.
 */
export type Ownership = "anonymous" | "own" | "foreign";

export function ownershipOf(owner: string | null, userId: string): Ownership {
  if (owner === null) return "anonymous";
  return owner === userId ? "own" : "foreign";
}

/** What to do with one kind of data when a signed-in page loads. */
export function reconcileKind(ownership: Ownership, unsavedHere: boolean, accountHasCopy: boolean): "merge" | "upload" | "adopt" {
  if (ownership === "anonymous") return "merge";
  if (ownership === "foreign") return "adopt";
  if (unsavedHere || !accountHasCopy) return "upload";
  return "adopt";
}

function payloadOf(kind: SyncKind): unknown {
  if (kind === "preferences") return preferencesStore.get();
  if (kind === "watchlist") return watchlistStore.get();
  return researchHistoryStore.get();
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Keeps this browser's preferences, watchlist and research history in step
 * with the signed-in account, so the same data appears on every device.
 *
 * On each signed-in page load the account copy is fetched and reconciled
 * (see `ownershipOf` / `reconcileKind`), so a token removed on the phone is
 * also gone on the laptop. Afterwards every local change is saved (debounced),
 * retried with backoff on failure, and remembered as unsaved in localStorage
 * until the server confirms it. Signed out, nothing leaves the browser.
 */
export function AccountSync() {
  const { user } = useSession();
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    const uid = userId;
    let cancelled = false;
    let ready = false;
    let paused = false;
    let applying = false;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    const timers = new Map<SyncKind, ReturnType<typeof setTimeout>>();
    const failures = new Map<SyncKind, number>();
    const versions: Record<SyncKind, number> = { preferences: 0, watchlist: 0, research: 0 };
    /** Changes made before the account copy arrived. */
    const earlyChanges = new Set<SyncKind>();

    const markUnsaved = (kind: SyncKind, unsaved: boolean) => {
      const meta = readSyncMeta();
      if (meta.owner !== uid) return; // another tab switched accounts; leave its bookkeeping alone
      const dirty = new Set(meta.dirty);
      if (unsaved) dirty.add(kind);
      else dirty.delete(kind);
      writeSyncMeta({ owner: uid, dirty: SYNC_KINDS.filter((item) => dirty.has(item)) });
    };

    const settleStatus = () => {
      if (timers.size === 0 && readSyncMeta().dirty.length === 0) setSyncStatus("synced");
    };

    async function send(kind: SyncKind, keepalive = false): Promise<boolean> {
      clearTimeout(timers.get(kind));
      timers.delete(kind);
      if (paused || cancelled || !ready) return false;
      const version = versions[kind];
      const body = JSON.stringify({ kind, data: payloadOf(kind) });
      setSyncStatus("syncing");
      let status = 0;
      try {
        const response = await fetch("/api/me/data", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body,
          keepalive: keepalive && body.length < KEEPALIVE_MAX_BYTES,
        });
        status = response.status;
        if (response.ok) {
          failures.delete(kind);
          if (versions[kind] === version) markUnsaved(kind, false);
          settleStatus();
          return true;
        }
      } catch {
        // Offline or the request was cut off: retried below.
      }
      setSyncStatus("error");
      // 401: the session ended (signed out in another tab); 413: too large to ever fit. Neither improves with retries.
      if (status !== 401 && status !== 413 && !paused && !cancelled && !keepalive) {
        const attempt = failures.get(kind) ?? 0;
        failures.set(kind, attempt + 1);
        timers.set(kind, setTimeout(() => void send(kind), Math.min(60_000, 2_000 * 2 ** attempt)));
      }
      return false;
    }

    function changed(kind: SyncKind) {
      if (applying || paused) return;
      versions[kind] += 1;
      if (!ready) {
        earlyChanges.add(kind);
        return;
      }
      markUnsaved(kind, true);
      clearTimeout(timers.get(kind));
      timers.set(kind, setTimeout(() => void send(kind), SAVE_DELAY_MS));
      setSyncStatus("syncing");
    }

    async function load(attempt: number) {
      setSyncStatus("syncing");
      try {
        const response = await fetch("/api/me/data", { cache: "no-store" });
        if (!response.ok) throw new Error(`status ${response.status}`);
        const { data } = (await response.json()) as { data: Partial<Record<SyncKind, { data: unknown }>> };
        if (cancelled) return;

        const stored = readSyncMeta();
        const ownership = ownershipOf(stored.owner, uid);
        const unsaved = new Set<SyncKind>(ownership === "own" ? [...stored.dirty, ...earlyChanges] : ownership === "anonymous" ? [...earlyChanges] : []);
        const uploads: SyncKind[] = [];

        applying = true;
        try {
          const accountPreferences = data.preferences?.data;
          const preferencesPlan = reconcileKind(ownership, unsaved.has("preferences"), accountPreferences !== undefined);
          if (preferencesPlan === "upload" || (preferencesPlan === "merge" && accountPreferences === undefined)) uploads.push("preferences");
          else preferencesStore.replace(accountPreferences ?? {});

          const accountWatchlist = data.watchlist ? (watchlistStore.parse(data.watchlist.data) ?? []) : null;
          const watchlistPlan = reconcileKind(ownership, unsaved.has("watchlist"), accountWatchlist !== null);
          if (watchlistPlan === "upload") uploads.push("watchlist");
          else if (watchlistPlan === "adopt") watchlistStore.replace(accountWatchlist ?? []);
          else {
            const merged = mergeWatchlists(accountWatchlist ?? [], watchlistStore.get());
            watchlistStore.replace(merged);
            if (accountWatchlist === null ? merged.length > 0 : !sameJson(merged, accountWatchlist)) uploads.push("watchlist");
          }

          const accountHistory = data.research ? researchHistoryStore.parse(data.research.data) : null;
          const historyPlan = reconcileKind(ownership, unsaved.has("research"), accountHistory !== null);
          if (historyPlan === "upload") uploads.push("research");
          else if (historyPlan === "adopt") researchHistoryStore.replace(accountHistory ?? []);
          else {
            const merged = mergeHistories(accountHistory ?? [], researchHistoryStore.get());
            researchHistoryStore.replace(merged);
            if (accountHistory === null ? merged.length > 0 : !sameJson(merged, accountHistory)) uploads.push("research");
          }
        } finally {
          applying = false;
        }

        writeSyncMeta({ owner: uid, dirty: uploads });
        ready = true;
        for (const kind of uploads) void send(kind);
        if (uploads.length === 0) setSyncStatus("synced");
      } catch {
        if (cancelled) return;
        // Saving stays off until the account copy has been read, so a blip can never overwrite it with this browser's data.
        setSyncStatus("error");
        loadTimer = setTimeout(() => void load(attempt + 1), Math.min(60_000, 2_000 * 2 ** attempt));
      }
    }

    const stops = [
      preferencesStore.watch(() => changed("preferences")),
      watchlistStore.watch(() => changed("watchlist")),
      researchHistoryStore.watch(() => changed("research")),
    ];

    // Leaving the page: send what is still waiting (small payloads survive the unload; the rest stays marked unsaved).
    const onHidden = () => {
      if (document.visibilityState !== "hidden" || !ready || paused) return;
      for (const kind of [...timers.keys()]) void send(kind, true);
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onHidden);

    registerActiveSync({
      flush: async () => {
        if (!ready) return earlyChanges.size === 0;
        const pending = new Set<SyncKind>([...timers.keys(), ...readSyncMeta().dirty]);
        const results = await Promise.all([...pending].map((kind) => send(kind)));
        return results.every(Boolean);
      },
      pause: () => {
        paused = true;
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
        return () => {
          paused = false;
        };
      },
    });

    void load(0);

    return () => {
      cancelled = true;
      clearTimeout(loadTimer);
      for (const stop of stops) stop();
      for (const timer of timers.values()) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onHidden);
      registerActiveSync(null);
      setSyncStatus("idle");
    };
  }, [userId]);

  return null;
}
