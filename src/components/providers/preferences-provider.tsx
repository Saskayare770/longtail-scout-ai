"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { whaleAlertPrefsFrom } from "@/lib/alerts/whale-prefs";
import { DEFAULT_PREFERENCES } from "@/lib/mock/defaults";
import { resolveWeights } from "@/lib/score";
import type { Preferences, Sector } from "@/lib/types";

/** Also read by the pre-paint theme script in app/layout.tsx; keep the two in sync. */
export const STORAGE_KEY = "ltsai.preferences.v1";

let state: Preferences = DEFAULT_PREFERENCES;
let hydrated = false;
const listeners = new Set<() => void>();

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const SECTOR_VALUES = ["Other", "DeFi", "Meme", "AI", "Infra", "RWA", "Gaming", "LST", "DePIN", "Oracle", "Payments", "NFT"] as const satisfies readonly Sector[];

function oneOf<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}

/**
 * Field-by-field validation of saved preferences (this browser's or the
 * account's, which another device wrote): anything missing, unknown or out of
 * range falls back to its default, so one corrupt value can never break a
 * screen on every synced device.
 */
export function mergePreferences(saved: unknown): Preferences {
  if (!isObject(saved)) return DEFAULT_PREFERENCES;
  const d = DEFAULT_PREFERENCES;
  const scanner = isObject(saved.scanner) ? saved.scanner : {};
  const alerts = isObject(saved.alerts) ? saved.alerts : {};
  const ai = isObject(saved.ai) ? saved.ai : {};
  return {
    theme: saved.theme === "light" ? "light" : "dark",
    dataSource: oneOf(saved.dataSource, ["mock", "coingecko"] as const, d.dataSource),
    currency: oneOf(saved.currency, ["USD", "EUR", "GBP", "SOL"] as const, d.currency),
    density: oneOf(saved.density, ["compact", "cozy"] as const, d.density),
    showSparklines: flag(saved.showSparklines, d.showSparklines),
    compactNumbers: flag(saved.compactNumbers, d.compactNumbers),
    reducedMotion: flag(saved.reducedMotion, d.reducedMotion),
    scanner: {
      minLiquidity: bounded(scanner.minLiquidity, d.scanner.minLiquidity, 0, 1e12),
      maxAgeDays: bounded(scanner.maxAgeDays, d.scanner.maxAgeDays, 0, 100_000),
      minHolders: bounded(scanner.minHolders, d.scanner.minHolders, 0, 1e10),
      minScore: bounded(scanner.minScore, d.scanner.minScore, 0, 100),
      sectors: Array.isArray(scanner.sectors)
        ? [...new Set(scanner.sectors.filter((sector): sector is Sector => SECTOR_VALUES.includes(sector as Sector)))]
        : d.scanner.sectors,
      includeHighRisk: flag(scanner.includeHighRisk, d.scanner.includeHighRisk),
      requireVerified: flag(scanner.requireVerified, d.scanner.requireVerified),
    },
    alerts: {
      enabled: flag(alerts.enabled, d.alerts.enabled),
      scoreThreshold: bounded(alerts.scoreThreshold, d.alerts.scoreThreshold, 0, 100),
      priceMovePct: bounded(alerts.priceMovePct, d.alerts.priceMovePct, 0, 10_000),
      liquidityDropPct: bounded(alerts.liquidityDropPct, d.alerts.liquidityDropPct, 0, 100),
      channel: oneOf(alerts.channel, ["in-app", "email", "webhook"] as const, d.alerts.channel),
      whales: whaleAlertPrefsFrom(alerts.whales),
    },
    ai: { language: oneOf(ai.language, ["en", "so"] as const, d.ai.language) },
    // Never trust stored weights: an edited or corrupted set falls back to defaults.
    scoreWeights: resolveWeights(saved.scoreWeights),
  };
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

/** Account sync: read, replace and watch preferences outside React (see components/account/account-sync.tsx). */
export const preferencesStore = {
  get: (): Preferences => getSnapshot(),
  /** Validates like stored preferences (unknown or invalid fields fall back to defaults). */
  replace: (saved: unknown): void => commit(mergePreferences(saved)),
  watch: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
