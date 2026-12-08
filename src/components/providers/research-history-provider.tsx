"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { parseHistory, withRun } from "@/components/research/run-guard";
import type { AiResearchRun } from "@/lib/ai/types";

/**
 * The last AI research runs, kept in this browser — and, when signed in,
 * saved to the account by components/account/account-sync.tsx.
 * Same store pattern as the watchlist: a module-level snapshot read through
 * useSyncExternalStore, persisted to localStorage, validated on every read.
 */
export const RESEARCH_HISTORY_KEY = "ltsai.research.v1";

/** Stable empty list: the server snapshot, so SSR never shows someone else's runs. */
const EMPTY: AiResearchRun[] = [];

let state: AiResearchRun[] = EMPTY;
let hydrated = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function getServerSnapshot(): AiResearchRun[] {
  return EMPTY;
}

let listening = false;

/**
 * One storage listener for the module's lifetime, installed on first read, so
 * the in-memory list follows other tabs even while no research screen is
 * mounted (account sync reads and writes it from every page).
 */
function listenToOtherTabs() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("storage", (event: StorageEvent) => {
    // A null key means another tab cleared all storage.
    if (event.key !== RESEARCH_HISTORY_KEY && event.key !== null) return;
    hydrated = false;
    state = EMPTY;
    getSnapshot();
    emit();
  });
}

function getSnapshot(): AiResearchRun[] {
  listenToOtherTabs();
  if (!hydrated) {
    hydrated = true;
    try {
      const saved = parseHistory(window.localStorage.getItem(RESEARCH_HISTORY_KEY));
      state = saved.length > 0 ? saved : EMPTY;
    } catch {
      // Blocked storage: the history starts empty and lives in memory.
    }
  }
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function commit(next: AiResearchRun[]) {
  state = next;
  hydrated = true;
  try {
    if (next.length === 0) window.localStorage.removeItem(RESEARCH_HISTORY_KEY);
    else window.localStorage.setItem(RESEARCH_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Quota or private mode: the history stays in memory for this tab.
  }
  emit();
}

interface ResearchHistoryValue {
  /** Newest first, at most HISTORY_LIMIT. */
  runs: AiResearchRun[];
  add: (run: AiResearchRun) => void;
  clear: () => void;
}

const ResearchHistoryContext = createContext<ResearchHistoryValue | null>(null);

export function ResearchHistoryProvider({ children }: { children: React.ReactNode }) {
  const runs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const add = useCallback((run: AiResearchRun) => {
    commit(withRun(getSnapshot(), run));
  }, []);

  const clear = useCallback(() => {
    commit(EMPTY);
  }, []);

  const value = useMemo<ResearchHistoryValue>(() => ({ runs, add, clear }), [runs, add, clear]);

  return <ResearchHistoryContext.Provider value={value}>{children}</ResearchHistoryContext.Provider>;
}

export function useResearchHistory(): ResearchHistoryValue {
  const context = useContext(ResearchHistoryContext);
  if (!context) throw new Error("useResearchHistory must be used inside ResearchHistoryProvider");
  return context;
}

/** Account sync: read, validate, replace and watch research history outside React. */
export const researchHistoryStore = {
  get: (): AiResearchRun[] => getSnapshot(),
  /** Same validation as localStorage: malformed runs are dropped whole. */
  parse: (saved: unknown): AiResearchRun[] => parseHistory(JSON.stringify(saved ?? [])),
  replace: (runs: AiResearchRun[]): void => commit(runs),
  watch: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
