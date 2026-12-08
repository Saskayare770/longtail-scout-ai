"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo } from "react";
import { clearSyncedBrowserData, flushAccountSync, pauseAccountSync } from "@/components/account/sync-control";
import { disablePush } from "@/components/alerts/push-client";
import type { SessionUser } from "@/lib/auth/types";

interface SessionContextValue {
  /** The signed-in user, resolved on the server for every request; null when signed out. */
  user: SessionUser | null;
  /** Re-renders the page from the server (after sign-in, profile changes…). */
  refresh: () => void;
  /**
   * Saves pending changes, ends the session (on every device with
   * `everywhere`), removes the account's data from this browser and reloads
   * the overview. Throws when the server could not end the session, in which
   * case nothing is cleared.
   */
  signOut: (options?: { everywhere?: boolean }) => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** Ends the browser side of a session that the server already ended (sign-out or account deletion). */
export function leaveAccount(): void {
  pauseAccountSync();
  clearSyncedBrowserData();
  // A full page load (not a client-side navigation) drops every in-memory copy of the account's data.
  window.location.assign(new URL("/", window.location.origin));
}

/**
 * Provides the current user. The user comes from the server (root layout reads
 * the session cookie), so there is no client-side token and nothing to
 * hydrate from storage.
 */
export function SessionProvider({ user, children }: { user: SessionUser | null; children: React.ReactNode }) {
  const router = useRouter();
  const refresh = useCallback(() => router.refresh(), [router]);
  const signOut = useCallback(async (options: { everywhere?: boolean } = {}) => {
    // Push unsaved changes while the session still exists, then stop saving.
    await flushAccountSync();
    const resume = pauseAccountSync();
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(options.everywhere ? { everywhere: true } : {}),
    }).catch(() => null);
    if (!response?.ok) {
      // Still signed in: sync resumes and alert notifications stay on.
      resume();
      throw new Error("Could not sign out. Check your connection and try again.");
    }
    // The server deleted this device's push subscription with the session; end the browser's copy too
    // (a shared computer must not keep the account's alerts). If the browser refuses, the next page
    // load retries, because nobody is signed in then.
    await disablePush({ tellServer: false }).catch(() => undefined);
    leaveAccount();
  }, []);
  const value = useMemo(() => ({ user, refresh, signOut }), [user, refresh, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside SessionProvider");
  return context;
}

/** Just the signed-in user (null when signed out). Also null outside a SessionProvider, e.g. in isolated component tests. */
export function useSessionUser(): SessionUser | null {
  return useContext(SessionContext)?.user ?? null;
}
