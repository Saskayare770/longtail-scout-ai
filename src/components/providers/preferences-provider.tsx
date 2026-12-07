"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { DEFAULT_PREFERENCES } from "@/lib/mock/defaults";
import { resolveWeights } from "@/lib/score";
import type { Preferences } from "@/lib/types";

/** Also read by the pre-paint theme script in app/layout.tsx; keep the two in sync. */
export const STORAGE_KEY = "ltsai.preferences.v1";

let state: Preferences = DEFAULT_PREFERENCES;
let hydrated = false;
const listeners = new Set<() => void>();

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Shallow-per-section merge so new defaults survive older saved payloads. */
function mergePreferences(saved: unknown): Preferences {
  if (!isObject(saved)) return DEFAULT_PREFERENCES;
  return {
    ...DEFAULT_PREFERENCES,
    ...saved,
    scanner: { ...DEFAULT_PREFERENCES.scanner, ...(isObject(saved.scanner) ? saved.scanner : {}) },
    alerts: { ...DEFAULT_PREFERENCES.alerts, ...(isObject(saved.alerts) ? saved.alerts : {}) },
    ai: { ...DEFAULT_PREFERENCES.ai, ...(isObject(saved.ai) ? saved.ai : {}) },
    theme: saved.theme === "light" ? "light" : "dark",
    // Never trust stored weights: an edited or corrupted set falls back to defaults.
    scoreWeights: resolveWeights(saved.scoreWeights),
  } as Preferences;
}

function applyDomChrome(preferences: Preferences) {
  const root = document.documentElement;
  root.dataset.theme = preferences.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", preferences.theme === "light" ? "#eceefa" : "#121430");
  root.dataset.density = preferences.density;
  root.dataset.reducedMotion = String(preferences.reducedMotion);
}

function emit() {
  for (const listener of listeners) listener();
}

function readStored(): Preferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? mergePreferences(JSON.parse(raw)) : DEFAULT_PREFERENCES;
  } catch {
    // Corrupt payloads or blocked storage fall back to defaults.
    return DEFAULT_PREFERENCES;
  }
}

/** Server render and first hydration pass use defaults — no mismatch. */
function getServerSnapshot(): Preferences {
  return DEFAULT_PREFERENCES;
}

function getSnapshot(): Preferences {
  if (!hydrated) {
    hydrated = true;
    state = readStored();
    applyDomChrome(state);
  }
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    hydrated = false;
    getSnapshot();
    emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function commit(next: Preferences) {
  state = next;
  hydrated = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable in private mode; preferences stay in memory.
  }
  applyDomChrome(next);
  emit();
}

interface PreferencesContextValue {
  preferences: Preferences;
  /** Values are resolved during the hydration render, so the UI is ready immediately. */
  ready: boolean;
  update: (patch: Partial<Preferences>) => void;
  updateSection: <K extends keyof Preferences>(key: K, patch: Partial<Preferences[K]>) => void;
  reset: () => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const preferences = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const update = useCallback((patch: Partial<Preferences>) => {
    commit({ ...getSnapshot(), ...patch });
  }, []);

  const updateSection = useCallback(
    <K extends keyof Preferences>(key: K, patch: Partial<Preferences[K]>) => {
      const current = getSnapshot();
      commit({
        ...current,
        [key]: { ...(current[key] as object), ...(patch as object) },
      });
    },
    [],
  );

  const reset = useCallback(() => commit(DEFAULT_PREFERENCES), []);

  const value = useMemo(
    () => ({ preferences, ready: true, update, updateSection, reset }),
    [preferences, update, updateSection, reset],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error("usePreferences must be used inside PreferencesProvider");
  return context;
}
