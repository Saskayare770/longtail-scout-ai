"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import { preferencesStore, usePreferences } from "@/components/providers/preferences-provider";
import { useSessionUser } from "@/components/providers/session-provider";
import { useToast } from "@/components/providers/toast-provider";
import { Switch } from "@/components/ui/controls";
import { MAX_FOLLOWED_WALLETS, MAX_WHALE_ALERT_TOKENS, usdShort } from "@/lib/alerts/whale-prefs";
import { shortAddress } from "@/lib/format";
import type { WhaleAlertPreferences } from "@/lib/types";
import { cn } from "@/lib/utils";
import { WHALE_WATCH_MAX } from "@/lib/whales";

type ListName = "wallets" | "tokens";

const RealtimeContext = createContext(false);

/**
 * Tells the follow controls below it whether followed wallets are watched in
 * real time on this site (a Helius webhook; src/lib/data/whales/realtime.ts),
 * so their words say what really happens. Rendered by the server pages.
 */
export function WhaleRealtimeProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

/** Whether followed wallets are watched in real time here. */
export function useWhaleRealtime(): boolean {
  return useContext(RealtimeContext);
}

/** What following a wallet gets (for toasts and the settings list). */
export function followedWalletReach(realtime: boolean): string {
  return realtime ? "in any token, usually within a minute" : "in a token the tracker follows";
}

/**
 * Whale alert settings plus follow / unfollow helpers. Changes are read from
 * the store at the moment of the click (never a render's copy), so two quick
 * clicks never undo each other; they sync to the account like every other
 * preference.
 */
export function useWhaleAlerts() {
  const { preferences, updateSection } = usePreferences();
  const set = useCallback(
    (patch: Partial<WhaleAlertPreferences>) => {
      const current = preferencesStore.get().alerts.whales;
      updateSection("alerts", { whales: { ...current, ...patch } });
    },
    [updateSection],
  );
  /** Adds or removes an address; adding turns whale alerts on. Returns false when the list is full. */
  const toggle = useCallback(
    (list: ListName, address: string): "added" | "removed" | "full" => {
      const current = preferencesStore.get().alerts.whales;
      const items = current[list];
      if (items.includes(address)) {
        updateSection("alerts", { whales: { ...current, [list]: items.filter((item) => item !== address) } });
        return "removed";
      }
      if (items.length >= (list === "wallets" ? MAX_FOLLOWED_WALLETS : MAX_WHALE_ALERT_TOKENS)) return "full";
      updateSection("alerts", { whales: { ...current, enabled: true, [list]: [...items, address] } });
      return "added";
    },
    [updateSection],
  );
  return { whales: preferences.alerts.whales, alertsOn: preferences.alerts.enabled, set, toggle };
}

function BellIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 11.2V7.4a4 4 0 0 1 8 0v3.8l1.2 1.3H2.8z" />
      <path d="M6.6 13.6a1.5 1.5 0 0 0 2.8 0" fill="none" />
    </svg>
  );
}

/** The sentence a toast adds after following: what the account will get, or why it will not get it yet. */
function deliveryNote(signedIn: boolean, alertsOn: boolean): string {
  if (!signedIn) return "Sign in so the server can send these alerts to you; the choice is kept in this browser until then.";
  if (!alertsOn) return "Alerts are switched off in Settings → Alerts, so nothing is sent until you turn them on.";
  return "Alerts arrive in the Alerts list and as notifications on devices where you turned them on.";
}

/**
 * Follow / unfollow a wallet for whale alerts. `compact` is a bell icon for
 * table rows (stops the click from reaching a surrounding row link); the
 * full button names the action.
 */
export function FollowWalletButton({ address, compact = false, className }: { address: string; compact?: boolean; className?: string }) {
  const { whales, alertsOn, toggle } = useWhaleAlerts();
  const user = useSessionUser();
  const realtime = useWhaleRealtime();
  const { push } = useToast();
  const following = whales.wallets.includes(address);
  const label = `${following ? "Unfollow" : "Follow"} wallet ${shortAddress(address)}`;

  const onClick = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const result = toggle("wallets", address);
    if (result === "full") {
      push({ title: `You follow ${MAX_FOLLOWED_WALLETS} wallets already`, description: "Unfollow one in Settings → Alerts first.", tone: "warning" });
    } else if (result === "added") {
      push({
        title: `Following ${shortAddress(address)}`,
        description: `You get an alert when it makes a whale trade ($10K or more) ${followedWalletReach(realtime)}. ${deliveryNote(Boolean(user), alertsOn)}`,
        tone: "success",
      });
    } else {
      push({ title: `Stopped following ${shortAddress(address)}`, tone: "info" });
    }
  };

  if (compact) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={following}
        aria-label={label}
        title={following ? "Following: whale alerts for this wallet's trades" : "Follow this wallet: get an alert for its whale trades"}
        className={cn(
          "inline-grid size-6 shrink-0 place-items-center rounded transition-colors hover:bg-glass/[0.08] pointer-coarse:size-9",
          following ? "text-accent" : "text-dim hover:text-ink",
          className,
        )}
      >
        <BellIcon on={following} />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={following}
      aria-label={label}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium ring-1 ring-inset transition-colors pointer-coarse:min-h-9",
        following ? "bg-accent/10 text-accent ring-accent/30 hover:bg-accent/15" : "bg-glass/[0.04] text-ink ring-line hover:bg-glass/[0.08]",
        className,
      )}
    >
      <BellIcon on={following} />
      {following ? "Following" : "Follow wallet"}
    </button>
  );
}

/**
 * "Notify me about whale trades" for one token (its mint). `followed` says
 * whether the whale tracker follows the token now (null while unknown):
 * alerts only come from the tokens it reads, and turning this on asks it to
 * follow the token (src/lib/data/whales/refresh.ts, at most WHALE_WATCH_MAX
 * such tokens across the site, the most watched first).
 */
export function WhaleNotifyToggle({ mint, symbol, onWatchlist, followed }: { mint: string; symbol: string; onWatchlist: boolean; followed: boolean | null }) {
  const { whales, alertsOn, set, toggle } = useWhaleAlerts();
  const user = useSessionUser();
  const { push } = useToast();
  const listed = whales.tokens.includes(mint);
  const viaWatchlist = whales.watchlist && onWatchlist;
  const checked = whales.enabled && (listed || viaWatchlist);

  const notes: string[] = [];
  if (checked && !listed) notes.push("On through your watchlist.");
  notes.push(`Single trades of ${usdShort(whales.minUsd)} or more (change it in Settings → Alerts).`);
  if (followed === false) {
    notes.push(
      checked
        ? `The whale tracker starts following ${symbol} within minutes (up to ${WHALE_WATCH_MAX} tokens with alerts across the site, the most watched first; never stablecoins or staked SOL).`
        : `The whale tracker does not follow ${symbol} right now; turning this on asks it to.`,
    );
  }
  if (!user) notes.push("Sign in to get them.");
  else if (!alertsOn) notes.push("Alerts are switched off in Settings.");

  return (
    <div className="rounded-lg border border-line bg-glass/[0.02] px-3">
      <Switch
        checked={checked}
        onChange={(value) => {
          if (value) {
            if (listed || viaWatchlist) set({ enabled: true });
            else if (toggle("tokens", mint) === "full") {
              push({ title: `Whale alerts are on for ${MAX_WHALE_ALERT_TOKENS} tokens already`, description: "Remove one in Settings → Alerts first.", tone: "warning" });
              return;
            }
            push({ title: `Whale alerts on for ${symbol}`, description: deliveryNote(Boolean(user), alertsOn), tone: "success" });
            return;
          }
          if (listed) toggle("tokens", mint);
          if (viaWatchlist) {
            push({
              title: `${symbol} is on your watchlist`,
              description: "Its whale alerts come from your watchlist: turn off “Tokens on my watchlist” in Settings → Alerts, or remove it from the watchlist.",
              tone: "info",
            });
          }
        }}
        label={`Notify me about whale trades in ${symbol}`}
        description={notes.join(" ")}
      />
    </div>
  );
}

/** One followed address in Settings, with a remove button. */
export function FollowedRow({ address, href, onRemove }: { address: string; href: string; onRemove: () => void }) {
  return (
    <li className="flex items-center justify-between gap-2 py-1">
      <Link href={href} className="num font-mono text-[11.5px] text-accent hover:underline pointer-coarse:min-h-9 pointer-coarse:inline-flex pointer-coarse:items-center">
        {shortAddress(address)}
      </Link>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${shortAddress(address)}`}
        className="rounded px-2 py-0.5 text-[11px] text-dim transition-colors hover:bg-glass/[0.06] hover:text-rose pointer-coarse:min-h-9"
      >
        Remove
      </button>
    </li>
  );
}
