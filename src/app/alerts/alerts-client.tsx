"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { isWhaleAlert, markAlertsRead, useAlertsFeed, type AlertEvent } from "@/components/alerts/alerts-feed";
import { PushToggle } from "@/components/alerts/push-toggle";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useSessionUser } from "@/components/providers/session-provider";
import { useWatchlist } from "@/components/providers/watchlist-provider";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageIntro } from "@/components/ui/page-intro";
import { usdShort } from "@/lib/alerts/whale-prefs";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

function KindIcon({ event }: { event: AlertEvent }) {
  const down = event.direction === "down";
  if (isWhaleAlert(event.kind)) {
    // A wave with a drop: a large trade, buy (mint) or sell (rose).
    return (
      <span
        aria-hidden
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg ring-1 ring-inset",
          down ? "bg-rose/10 text-rose ring-rose/25" : "bg-mint/10 text-mint ring-mint/25",
        )}
      >
        <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 10.5c1.2 0 1.8-1 3-1s1.8 1 3 1 1.8-1 3-1 1.8 1 3 1" />
          <path d="M2 13.5c1.2 0 1.8-1 3-1s1.8 1 3 1 1.8-1 3-1 1.8 1 3 1" />
          <path d="M8 2.5c1.4 1.6 2 2.7 2 3.6a2 2 0 0 1-4 0c0-.9.6-2 2-3.6z" />
        </svg>
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-lg ring-1 ring-inset",
        down ? "bg-rose/10 text-rose ring-rose/25" : "bg-mint/10 text-mint ring-mint/25",
      )}
    >
      <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {down ? <path d="M8 3v10M4 9l4 4 4-4" /> : <path d="M8 13V3M4 7l4-4 4 4" />}
      </svg>
    </span>
  );
}

/**
 * `liveAvailable`: the server has live market data configured, so its alert
 * check runs (whatever this visitor views). `viewingDemo`: this visitor chose
 * the simulated dataset.
 */
export function AlertsClient({ liveAvailable, viewingDemo }: { liveAvailable: boolean; viewingDemo: boolean }) {
  const user = useSessionUser();
  const router = useRouter();
  const feed = useAlertsFeed(user?.id ?? null);
  const { preferences } = usePreferences();
  const { items } = useWatchlist();
  const withLevels = items.filter((item) => item.alertAbove !== null || item.alertBelow !== null).length;

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Alerts"
        title="Price and whale alerts"
        description="Get a notification when a token on your watchlist crosses a price you set or moves sharply in 24 hours, and, if you turn them on, when a whale trades a token you follow or a wallet you follow trades. Alerts are checked on the server every few minutes, so they reach your phone and laptop even when the app is closed."
        actions={
          user && feed.unread > 0 ? (
            <Button size="sm" variant="secondary" onClick={() => void markAlertsRead("all")}>
              Mark all as read
            </Button>
          ) : null
        }
      />

      {!liveAvailable ? (
        <p className="rounded-lg border border-amber/20 bg-amber/[0.06] px-3 py-2 text-[11px] leading-relaxed text-amber">
          Alerts are off on this server: it has no live market data configured, and alerts never fire on simulated data.
        </p>
      ) : viewingDemo ? (
        <p className="rounded-lg border border-line bg-glass/[0.03] px-3 py-2 text-[11px] leading-relaxed text-muted">
          You are viewing simulated demo data. Alerts still run on live prices on the server, so they fire on real market moves.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="flex flex-col gap-3 p-4">
          <CardHeader title="Recent alerts" hint={user ? "Newest first · the last 50" : "Sign in to see alerts"} />
          {!user ? (
            <p className="py-6 text-center text-[12px] text-muted">
              Alerts belong to your account.{" "}
              <Link href="/login?next=/alerts" className="text-accent hover:underline">
                Sign in
              </Link>{" "}
              with an email code or a Solana wallet to turn them on.
            </p>
          ) : feed.events === null ? (
            <p className="py-6 text-center text-[12px] text-dim">{feed.error ? "Alerts could not be loaded. Retrying…" : "Loading…"}</p>
          ) : feed.events.length === 0 ? (
            <div className="py-6 text-center text-[12px] leading-relaxed text-muted">
              <p>No alerts yet.</p>
              <p className="mt-1">
                Set a price above or below for a token on your{" "}
                <Link href="/watchlist" className="text-accent hover:underline">
                  Watchlist
                </Link>
                , or a 24-hour move in{" "}
                <Link href="/settings" className="text-accent hover:underline">
                  Settings
                </Link>
                .
              </p>
            </div>
          ) : (
            <ul className="flex flex-col divide-y divide-line/70">
              {feed.events.map((event) => (
                <li key={event.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!event.read) void markAlertsRead([event.id]);
                      router.push(event.url);
                    }}
                    className="flex w-full items-start gap-3 rounded-lg px-1.5 py-2.5 text-left transition-colors hover:bg-glass/[0.04] pointer-coarse:min-h-12"
                  >
                    <KindIcon event={event} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className={cn("truncate text-[12.5px]", event.read ? "text-muted" : "font-semibold text-ink")}>{event.title}</span>
                        {!event.read ? (
                          <>
                            <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
                            <span className="sr-only">New</span>
                          </>
                        ) : null}
                      </span>
                      {event.body ? <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">{event.body}</span> : null}
                    </span>
                    <time dateTime={event.createdAt} className="num shrink-0 font-mono text-[10px] text-dim">
                      {event.createdAt ? formatRelativeTime(event.createdAt) : ""}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="flex flex-col gap-4">
          <PushToggle />
          <Card className="flex flex-col gap-2.5 p-4">
            <CardHeader title="Your alert rules" hint={user ? "Saved to your account" : "Saved in this browser"} />
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[11.5px]">
              <dt className="text-muted">Alerts</dt>
              <dd className={cn("text-right font-medium", preferences.alerts.enabled ? "text-mint" : "text-dim")}>
                {preferences.alerts.enabled ? "On" : "Off"}
              </dd>
              <dt className="text-muted">Tokens with a price level</dt>
              <dd className="num text-right font-mono text-ink">{withLevels}</dd>
              <dt className="text-muted">24-hour move alert</dt>
              <dd className="num text-right font-mono text-ink">
                {preferences.alerts.priceMovePct > 0 ? `±${preferences.alerts.priceMovePct}%` : "Off"}
              </dd>
              <dt className="text-muted">Whale alerts</dt>
              <dd className={cn("text-right font-medium", preferences.alerts.whales.enabled ? "text-mint" : "text-dim")}>
                {preferences.alerts.whales.enabled ? `On · ${usdShort(preferences.alerts.whales.minUsd)}+` : "Off"}
              </dd>
              <dt className="text-muted">Followed wallets</dt>
              <dd className="num text-right font-mono text-ink">{preferences.alerts.whales.wallets.length}</dd>
            </dl>
            <div className="flex flex-wrap gap-2 pt-1">
              {/* inline-flex so pointer-coarse:min-h-9 actually gives touch screens a 36px target. */}
              <Link href="/watchlist" className="inline-flex items-center text-[11.5px] text-accent hover:underline pointer-coarse:min-h-9">
                Set price levels on the Watchlist →
              </Link>
              <Link href="/settings" className="inline-flex items-center text-[11.5px] text-accent hover:underline pointer-coarse:min-h-9">
                Alert settings →
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
