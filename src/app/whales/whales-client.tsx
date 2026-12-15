"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/controls";
import { PageIntro } from "@/components/ui/page-intro";
import { SegmentedControl } from "@/components/ui/segmented";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useWhaleFeed } from "@/components/whales/whale-feed";
import { WhaleFlows } from "@/components/whales/whale-flows";
import { WHALE_NOTE, WhaleTradeList } from "@/components/whales/whale-trades";
import { formatAgo, formatInt } from "@/lib/format";
import type { DataSourceId } from "@/lib/types";
import {
  DEFAULT_WHALE_MIN,
  minLabel,
  WHALE_MIN_OPTIONS,
  WHALE_TOKEN_COUNT,
  whaleFeedUrl,
  type WhaleFeed,
  type WhaleQuery,
  type WhaleSideFilter,
  type WhaleToken,
} from "@/lib/whales";

const SIDES: ReadonlyArray<{ value: WhaleSideFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "buy", label: "Buys" },
  { value: "sell", label: "Sells" },
];
const MIN_OPTIONS = WHALE_MIN_OPTIONS.map((min) => ({ value: String(min), label: minLabel(min) }));
const PAGE_SIZE = 50;
const TICK_MS = 60_000;

export function WhalesClient({ source }: { source: DataSourceId }) {
  const { preferences } = usePreferences();
  const [min, setMin] = useState<WhaleQuery["min"]>(DEFAULT_WHALE_MIN);
  const [side, setSide] = useState<WhaleSideFilter>("all");
  const [mint, setMint] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const url = whaleFeedUrl(source, { min, side, mint, limit: 300 });
  const { feed: current, failed, loading, retry } = useWhaleFeed(url);
  // A changed filter is a new URL: until its answer arrives the last feed stays on screen, dimmed, instead of
  // the skeleton (state set during render, React's pattern for remembering a previous value).
  const [lastFeed, setLastFeed] = useState<WhaleFeed | null>(null);
  if (current && current !== lastFeed) setLastFeed(current);
  const feed = current ?? (failed ? null : lastFeed);
  const switching = current === null && feed !== null;

  // Ages move on, and an open page picks up the refresh's new trades (the answer is cached for a minute).
  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
      if (document.visibilityState === "visible") retry();
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [retry]);

  const tokens = useMemo(() => new Map<string, WhaleToken>((feed?.tokens ?? []).map((token) => [token.mint, token])), [feed]);
  const tokenOptions = useMemo(
    () => [{ value: "", label: "All tokens" }, ...(feed?.tokens ?? []).map((token) => ({ value: token.mint, label: token.symbol }))],
    [feed],
  );
  const choose = (update: () => void) => {
    update();
    setShown(PAGE_SIZE);
  };

  const simulated = source === "mock" || feed?.liveOnly === true;
  const trades = feed?.trades ?? [];
  const selected = mint ? tokens.get(mint) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Market"
        title="Whale trades"
        description={
          <span className="hidden sm:inline">
            Single buys and sells of $10K and more in up to {WHALE_TOKEN_COUNT} of Solana&apos;s most traded tokens over the last 24 hours, with the
            wallet that sent each one. Checked every 10 minutes.
          </span>
        }
        actions={
          simulated ? (
            <Badge tone="outline" size="sm" mono>
              <ToneDot tone="amber" pulse />
              simulation
            </Badge>
          ) : null
        }
      />

      {simulated ? (
        <Card className="p-6 text-center">
          <p className="text-[12.5px] text-ink">Whale trades need live data.</p>
          <p className="mt-1 text-[11px] text-muted">The simulated dataset has none, and nothing simulated is shown as a real trade.</p>
        </Card>
      ) : (
        <>
          <Card className="p-3 sm:p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl options={SIDES} value={side} onChange={(value) => choose(() => setSide(value))} ariaLabel="Side" />
              <Select
                value={String(min)}
                onChange={(value) => choose(() => setMin(Number(value) as WhaleQuery["min"]))}
                options={MIN_OPTIONS}
                ariaLabel="Smallest trade"
                className="w-[6.5rem]"
              />
              <Select
                value={mint ?? ""}
                onChange={(value) => choose(() => setMint(value === "" ? null : value))}
                options={tokenOptions}
                ariaLabel="Token"
                className="w-[8.5rem]"
              />
              {mint ? (
                <Button size="sm" variant="ghost" onClick={() => choose(() => setMint(null))}>
                  Clear token
                </Button>
              ) : null}
            </div>
            <p className="mt-2 text-[10.5px] leading-snug text-dim" aria-live="polite">
              {!feed || switching
                ? failed
                  ? "Whale trades could not be loaded right now."
                  : "Loading whale trades…"
                : `${formatInt(trades.length)}${trades.length >= 300 ? "+" : ""} ${trades.length === 1 ? "trade" : "trades"} of ${minLabel(min)}${
                    side === "all" ? "" : side === "buy" ? " (buys)" : " (sells)"
                  }${selected ? ` in ${selected.symbol}` : ""} in the last 24h${
                    feed.updatedAt !== null ? ` · checked ${formatAgo(Math.max(0.1, (nowMs - feed.updatedAt) / 60_000))}` : ""
                  }${loading ? " · updating…" : ""}`}
            </p>
          </Card>

          {!feed && failed ? (
            <Card className="flex flex-col items-center gap-2 p-10 text-center">
              <p className="text-[12.5px] text-muted">Whale trades could not be loaded right now.</p>
              <Button size="sm" variant="secondary" onClick={retry}>
                Try again
              </Button>
            </Card>
          ) : !feed ? (
            <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_340px]">
              <div className="shimmer h-[420px] rounded-xl" role="status" aria-label="Loading whale trades" />
              <div className="shimmer hidden h-[420px] rounded-xl xl:block" aria-hidden />
            </div>
          ) : (
            <div
              className={`grid items-start gap-2.5 transition-opacity xl:grid-cols-[minmax(0,1fr)_340px] ${switching ? "opacity-60" : ""}`}
              aria-busy={switching}
            >
              <Card className="order-2 p-3 sm:p-3.5 xl:order-1">
                <CardHeader title="Latest whale trades" hint="Newest first · exact time (UTC) on hover" />
                <div className="mt-2">
                  <WhaleTradeList
                    trades={trades.slice(0, shown)}
                    tokens={tokens}
                    nowMs={nowMs}
                    currency={preferences.currency}
                    empty={
                      feed.updatedAt === null
                        ? "The first whale check has not run yet. Trades appear within about 10 minutes."
                        : `No trades of ${minLabel(min)} in the last 24 hours with these filters.`
                    }
                  />
                </div>
                {trades.length > shown ? (
                  <div className="mt-3 flex justify-center">
                    <Button size="sm" variant="secondary" onClick={() => setShown((count) => count + PAGE_SIZE)}>
                      Show {formatInt(Math.min(PAGE_SIZE, trades.length - shown))} more
                    </Button>
                  </div>
                ) : null}
              </Card>

              <Card className="order-1 p-3 sm:p-3.5 xl:order-2">
                <CardHeader title="Whale flow by token" hint={`${minLabel(min)} trades · last 24h · buys minus sells`} />
                <div className="mt-2">
                  <WhaleFlows
                    flows={feed.flows}
                    tokens={tokens}
                    currency={preferences.currency}
                    selected={mint}
                    onSelect={(next) => choose(() => setMint(next === mint ? null : next))}
                  />
                </div>
              </Card>
            </div>
          )}

          <p className="text-[10.5px] leading-snug text-dim">
            {WHALE_NOTE} Only up to {WHALE_TOKEN_COUNT} tokens are followed: those with the most 24h trading in Solana&apos;s busiest pools that
            have real liquidity and are listed on CoinGecko (stablecoins, staked and wrapped SOL left out; the choice is updated every 15
            minutes, and busy tokens are read every 10 minutes, quieter ones every 20 to 60), so a large trade in another token is not here;
            each token page lists its own.{" "}
            <Link href="/explorer" className="text-accent hover:underline">
              Find a token
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
