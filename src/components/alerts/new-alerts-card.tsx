"use client";

import Link from "next/link";
import { useAlertsFeed } from "@/components/alerts/alerts-feed";
import { useSessionUser } from "@/components/providers/session-provider";

/** A short "N new alerts" strip with the latest titles; renders nothing when there is nothing new. */
export function NewAlertsCard() {
  const feed = useAlertsFeed(useSessionUser()?.id ?? null);
  const unread = feed.events?.filter((event) => !event.read) ?? [];
  if (feed.unread === 0 || unread.length === 0) return null;
  return (
    <Link
      href="/alerts"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-accent/30 bg-accent/[0.07] px-3.5 py-2.5 transition-colors hover:bg-accent/[0.11]"
    >
      <span className="flex items-center gap-2 text-[12px] font-semibold text-ink">
        <span className="size-2 rounded-full bg-rose" aria-hidden />
        {feed.unread} new {feed.unread === 1 ? "alert" : "alerts"}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">
        {unread
          .slice(0, 3)
          .map((event) => event.title)
          .join(" · ")}
      </span>
      <span className="text-[11.5px] text-accent">Open alerts →</span>
    </Link>
  );
}
