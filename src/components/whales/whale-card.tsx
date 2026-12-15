"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { TokenMark } from "@/components/market/token-mark";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useWhaleFeed } from "@/components/whales/whale-feed";
import { formatAgo, formatMoneyCompact } from "@/lib/format";
import type { DataSourceId } from "@/lib/types";
import { DEFAULT_WHALE_MIN, minLabel, whaleFeedUrl } from "@/lib/whales";

const ROWS = 5;

/**
 * The Overview's way into the Whales screen (the phone's bottom bar has no room for it): the newest few
 * whale trades, loaded after render from GET /api/whales, the whole card one link. Hidden on the simulated
 * dataset, which has no whale trades.
 */
export function WhaleCard({ source }: { source: DataSourceId }) {
  const { preferences } = usePreferences();
  const [nowMs] = useState(() => Date.now());
  const { feed, failed } = useWhaleFeed(source === "mock" ? null : whaleFeedUrl(source, { limit: ROWS }));
  if (source === "mock" || feed?.liveOnly) return null;

  const symbols = new Map((feed?.tokens ?? []).map((token) => [token.mint, token]));
  const trades = (feed?.trades ?? []).slice(0, ROWS);

  return (
    <Link
      href="/whales"
      className="card card-hover reveal group block p-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label="Whale trades: open the list of large buys and sells"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[12.5px] font-semibold text-ink">Whale trades</p>
          <p className="mt-0.5 text-[10.5px] text-dim">
            {minLabel(DEFAULT_WHALE_MIN)} buys and sells · most traded Solana tokens · last 24h
          </p>
        </div>
        <span className="text-[11px] font-medium text-accent group-hover:underline">
          Open <span aria-hidden>→</span>
        </span>
      </div>

      <div className="mt-2.5">
        {!feed ? (
          failed ? (
            <p className="py-4 text-[11px] text-muted">Whale trades could not be loaded right now.</p>
          ) : (
            <div className="space-y-1.5" role="status" aria-label="Loading whale trades">
              {Array.from({ length: ROWS }, (_, index) => (
                <div key={index} className="shimmer h-6 rounded-md" />
              ))}
            </div>
          )
        ) : trades.length === 0 ? (
          <p className="py-4 text-[11px] text-muted">
            {feed.updatedAt === null ? "The first whale check runs within about 10 minutes." : `No trades of ${minLabel(DEFAULT_WHALE_MIN)} in the last 24 hours.`}
          </p>
        ) : (
          <ul className="divide-y divide-line/50">
            {trades.map((trade) => {
              const token = symbols.get(trade.mint);
              return (
                <li key={trade.id} className="flex items-center gap-2 py-1.5">
                  <Badge tone={trade.side === "buy" ? "mint" : "rose"} size="xs" mono className="w-9 justify-center">
                    {trade.side}
                  </Badge>
                  {token ? <TokenMark symbol={token.symbol} accent="var(--color-accent)" size={18} image={token.image} /> : null}
                  <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink">{token?.symbol ?? "—"}</span>
                  <span className="num font-mono text-[11px] font-semibold text-ink">{formatMoneyCompact(trade.volumeUsd, preferences.currency)}</span>
                  <span className="num w-14 text-right font-mono text-[10px] text-dim">{formatAgo(Math.max(0.1, (nowMs - trade.at) / 60_000))}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Link>
  );
}
