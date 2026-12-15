"use client";

import { TokenMark, trendColor } from "@/components/market/token-mark";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { KpiTile } from "@/components/market/kpi-tile";
import { Card, CardHeader } from "@/components/ui/card";
import { CapChart } from "@/components/charts/cap-chart";
import { SectorBars } from "@/components/charts/sector-bars";
import { SectorHeatmap } from "@/components/market/sector-heatmap";
import { SignalFeed } from "@/components/market/signal-feed";
import { ResearchBrief } from "@/components/market/research-brief";
import { SolanaNetworkCard } from "@/components/market/solana-network";
import { TokenTable } from "@/components/market/token-table";
import { changeTone } from "@/components/market/token-mark";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented";
import { ScoreRing } from "@/components/ui/meter";
import { Sparkline } from "@/components/ui/sparkline";
import { formatCompact, formatCompactInt, formatMoneyCompact, formatPct, formatPrice, orDash, formatScanTime } from "@/lib/format";
import { marketWindow } from "@/lib/mock/market";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useWatchlist } from "@/components/providers/watchlist-provider";
import { useScoredTokens } from "@/components/providers/use-scored-tokens";
import { useTokenList } from "@/components/providers/token-list";
import { BubblePreview } from "@/components/bubbles/bubble-preview";
import { WhaleCard } from "@/components/whales/whale-card";
import { averageScore, scoreSortValue } from "@/lib/score";
import { largestCoins, scannerPicks, sectorsIn, topMovers, unverifiedChecks } from "@/lib/selectors";
import { cn } from "@/lib/utils";
import { delayedText } from "@/lib/data/status-text";
import type { StaleReason } from "@/lib/data/source";
import type {
  ChartGranularity,
  DataSourceId,
  MarketSnapshot,
  NewListing,
  OverviewToken,
  ResearchRun,
  Signal,
  SolanaNetworkStatus,
} from "@/lib/types";
import { unpackOverview, type PackedOverview } from "@/lib/data/wire";
import { OVERVIEW_LAGGARDS, OVERVIEW_LARGEST, OVERVIEW_MOVERS, OVERVIEW_SIGNALS, type ListSummary } from "@/lib/data/list-seed";

/** Shown where a figure waits for the full list (never "—", which means the value is unknown). */
const PENDING = "…";

interface OverviewProps {
  market: MarketSnapshot;
  /** Data source the page was rendered with; the full list loads from it after the first screen. */
  source: DataSourceId;
  /**
   * The tokens of the cards that do not depend on the user's settings (largest, movers, under pressure,
   * signals; `overviewSeed`), packed. Scored here with the user's weights like the full list.
   */
  seed: PackedOverview;
  summary: ListSummary;
  signals: Signal[];
  research: ResearchRun[];
  /** Newest launches (live only); null when the feed could not be loaded. */
  launches: NewListing[] | null;
  launchCount: number | null;
  /** Fetch time of the launch feed, so a cached feed is never shown as current. */
  launchesAsOf: string | null;
  /** Freshness of live data (ignored on the simulated dataset). */
  freshness: { stale: boolean; partial: boolean; staleReason: StaleReason | null; staleAsOf: string | null };
  /** Live Solana network status; null when it could not be read, undefined when not shown (simulated data, RPC off). */
  network?: SolanaNetworkStatus | null;
}

export function OverviewClient({
  market,
  source,
  seed,
  summary,
  signals,
  research,
  launches,
  launchCount,
  launchesAsOf,
  freshness,
  network,
}: OverviewProps) {
  const seedTokens = useMemo(() => unpackOverview(seed), [seed]);
  // The first screen comes from the seed; cards that rank or average the whole list with the user's
  // settings wait for the full list (loaded once, shared with the Explorer and Scanner).
  const list = useTokenList(source);
  const loading = list.tokens === null;
  const baseTokens: readonly OverviewToken[] = list.tokens ?? seedTokens;
  const tokens = useScoredTokens(baseTokens);
  const sectorCount = loading ? summary.sectors.length : sectorsIn(tokens).length;
  // Averaged over the scored tokens with the active weights (null if none could be scored, undefined while loading).
  const avgScore = useMemo(() => {
    if (loading) return undefined;
    const avg = averageScore(tokens);
    return avg === null ? null : Number(avg.toFixed(1));
  }, [loading, tokens]);
  const { preferences } = usePreferences();
  const { items } = useWatchlist();
  const [granularity, setGranularity] = useState<ChartGranularity>("30D");
  const [metric, setMetric] = useState<"cap" | "volume">("cap");

  const isMock = market.source === "mock";
  // Never plain "live" when the last rebuild failed or some sources are missing (AGENTS.md).
  const degraded = !isMock && (freshness.stale || freshness.partial);
  const sourceLabel = isMock ? "simulation" : freshness.stale ? "live · delayed" : freshness.partial ? "live · partial" : "live";
  // The same reason the top bar's label gives (a hint on hover), never a failure that did not happen.
  const sourceHint = isMock
    ? "Simulated demo dataset"
    : freshness.stale
      ? delayedText(freshness.staleReason, freshness.staleAsOf).title
      : freshness.partial
        ? "Live data is partial: some sources are still loading"
        : "Live market data";
  // Simulated data builds its windows locally; live data arrives pre-sampled from the provider.
  const chartData = useMemo(
    () => (isMock ? marketWindow(granularity) : (market.capWindows?.[granularity] ?? [])),
    [isMock, market.capWindows, granularity],
  );
  // The live series label names USD, but the chart shows the display currency.
  const chartSeries = isMock
    ? market.capSeriesLabel
    : `${metric === "cap" ? "SOL price" : "SOL 24h volume"} (${preferences.currency})`;

  // Thinly traded tokens are left out: a few dollars of volume can move a price by hundreds of percent.
  // The seed holds exactly these tokens, so the cards are the same before and after the full list arrives.
  const movers = useMemo(() => topMovers(tokens, "up", OVERVIEW_MOVERS), [tokens]);
  const laggards = useMemo(() => topMovers(tokens, "down", OVERVIEW_LAGGARDS), [tokens]);

  // Ranked like the Scanner (best score first) before cutting, or the biggest coins that pass would fill the card.
  const scannerHighlights = useMemo(() => scannerPicks(tokens, preferences.scanner, 6), [tokens, preferences.scanner]);
  // Six (three rows on wide screens) roughly fills the column beside the two sector cards.
  const largest = useMemo(() => largestCoins(tokens, OVERVIEW_LARGEST), [tokens]);
  // Highlights that passed only because a threshold value was missing (see "Require verified data").
  const highlightsUnverified = useMemo(
    () => scannerHighlights.filter((token) => unverifiedChecks(token, preferences.scanner).length > 0).length,
    [scannerHighlights, preferences.scanner],
  );

  // Saved tokens that are in the Overview list (with figures); the card's count is every saved token, like the top-bar star.
  const watchedTokens = useMemo(
    () => items.flatMap((item) => tokens.find((token) => token.id === item.tokenId) ?? []),
    [items, tokens],
  );
  const bestWatched = useMemo(
    () => [...watchedTokens].sort((a, b) => scoreSortValue(b.score) - scoreSortValue(a.score))[0] ?? null,
    [watchedTokens],
  );

  const topSignals = signals.slice(0, OVERVIEW_SIGNALS);
  const brief = research[0];

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        glow
        eyebrow="Market overview"
        title="The long tail is where the asymmetry lives"
        description={
          <>
            {formatCompact(market.tokensTracked)} tokens tracked across Solana.
            {market.newPools24h !== null ? ` ${market.newPools24h} new pools in the last 24 hours,` : ""}{" "}
            {market.rotation.length} sectors in rotation.
          </>
        }
        actions={
          <>
            <Badge tone="outline" size="sm" mono title={sourceHint}>
              <ToneDot tone={isMock || degraded ? "amber" : "mint"} pulse />
              {sourceLabel}
            </Badge>
            <Link
              href="/bubbles"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-glass/[0.05] px-3 text-[12px] font-medium text-ink ring-1 ring-inset ring-line-strong transition hover:bg-glass/[0.08] pointer-coarse:h-9"
            >
              Bubbles
            </Link>
            {isMock ? null : (
              <Link
                href="/whales"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-glass/[0.05] px-3 text-[12px] font-medium text-ink ring-1 ring-inset ring-line-strong transition hover:bg-glass/[0.08] pointer-coarse:h-9"
              >
                Whales
              </Link>
            )}
            <Link
              href="/scanner"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg btn-brand px-3 text-[12px] font-semibold transition hover:brightness-105"
            >
              Open scanner
              <span aria-hidden>→</span>
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <KpiTile
          label={isMock ? "Total market cap" : "Tracked tokens cap"}
          value={orDash(market.totalMarketCap, (cap) => formatMoneyCompact(cap, preferences.currency))}
          change={market.change24h ?? undefined}
          changeLabel="vs 24h"
          accent="var(--color-orange)"
          accentTo="var(--color-rose)"
          index={0}
        />
        <KpiTile
          label="24h volume"
          value={orDash(market.volume24h, (volume) => formatMoneyCompact(volume, preferences.currency))}
          change={market.change7d ?? undefined}
          changeLabel="7d change"
          accent="var(--color-cyan)"
          accentTo="var(--color-brand)"
          index={1}
        />
        <KpiTile
          label="Avg longtail score"
          value={avgScore === undefined ? PENDING : avgScore === null ? "—" : `${avgScore}`}
          change={isMock ? 3.4 : undefined}
          changeLabel={isMock ? "week over week" : "no history yet"}
          accent="var(--color-brand)"
          accentTo="var(--color-violet)"
          index={2}
        />
        <KpiTile
          label="Longtail heat"
          value={orDash(market.longtailHeat, (heat) => `${heat}`)}
          change={isMock ? 2.1 : undefined}
          changeLabel={
            isMock
              ? "greed · rising"
              : market.heat
                ? `${market.heat.band} · ${market.heat.up24h} of ${market.heat.movers24h} up 24h`
                : "too few price moves"
          }
          accent="var(--color-amber)"
          accentTo="var(--color-orange)"
          index={3}
          footer={
            market.longtailHeat === null ? undefined : (
              <div className="mt-2 flex items-center gap-1.5">
                <div className="flex h-1 flex-1 overflow-hidden rounded-full bg-glass/[0.07]">
                  <span
                    className="h-full rounded-full bg-[linear-gradient(90deg,var(--color-brand),var(--color-cyan))]"
                    style={{ width: `${market.longtailHeat}%` }}
                  />
                </div>
                <span className="text-[9px] text-dim" title={isMock ? undefined : "Share of tracked tokens that moved up: 60% last 24h, 40% last 7 days. Moves under 0.5% are left out."}>
                  {market.longtailHeat}/100{isMock ? "" : " · price breadth"}
                </span>
              </div>
            )
          }
        />
      </div>

      {/* The way into the Bubbles screen, large enough to see on a phone (the bottom bar has no room for it). */}
      <BubblePreview tokens={baseTokens} />

      {/* The way into the Whales screen (the bottom bar has no room for it either). Live data only. */}
      <WhaleCard source={source} />

      {/* The chart keeps its own height; "Largest coins" below it fills the column next to the two sector cards. */}
      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-2.5">
          <Card className="min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-2 p-3.5 pb-0">
              <CardHeader
                title={metric === "cap" ? (isMock ? "Market capitalisation" : "SOL price") : "Traded volume"}
                hint={`${chartSeries} · ${granularity} window · ${isMock ? "simulated" : "live"}`}
              />
              <div className="flex items-center gap-1.5">
                <SegmentedControl
                  options={[
                    // Live data has no ecosystem-cap history: this series is the SOL price, so the option says so.
                    { value: "cap", label: isMock ? "Cap" : "Price" },
                    { value: "volume", label: "Volume" },
                  ]}
                  value={metric}
                  onChange={setMetric}
                  size="xs"
                  ariaLabel="Chart metric"
                />
                <SegmentedControl
                  options={[
                    { value: "24H", label: "24H" },
                    { value: "7D", label: "7D" },
                    { value: "30D", label: "30D" },
                    { value: "90D", label: "90D" },
                  ]}
                  value={granularity}
                  onChange={setGranularity}
                  size="xs"
                  ariaLabel="Chart window"
                />
              </div>
            </div>
            <div className="px-2 pb-2 pt-1">
              <CapChart
                data={chartData}
                currency={preferences.currency}
                valueKind={metric === "cap" && !isMock ? "price" : "money"}
                metric={metric}
                color={metric === "cap" ? "var(--color-brand)" : "var(--color-cyan)"}
                colorTo={metric === "cap" ? "var(--color-cyan)" : "var(--color-brand)"}
                // Live data charts SOL itself (there is no ecosystem-cap history), so the tooltip says so.
                seriesLabel={metric === "cap" ? (isMock ? "Market cap" : "SOL price") : isMock ? "24h volume" : "SOL 24h volume"}
                height={214}
              />
            </div>
            <div className="flex items-center justify-between border-t border-line px-3.5 py-2">
              <span className="num font-mono text-[10px] text-dim">
                SOL {orDash(market.solPrice, (price) => formatPrice(price, preferences.currency))}{" "}
                <span className={changeTone(market.solChange24h)}>{orDash(market.solChange24h, (change) => formatPct(change))}</span>
              </span>
              <span className="num font-mono text-[10px] text-dim">
                {market.solDominance === null ? `as of ${formatScanTime(market.asOf)}` : `dominance ${market.solDominance}%`}
              </span>
            </div>
          </Card>

          {largest.length > 0 ? (
            <Card className="min-w-0 flex-1">
              <div className="p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <CardHeader title="Largest coins" hint="By market cap · stablecoins and pegged tokens left out" />
                  <Link
                    href="/explorer"
                    className="shrink-0 text-[10.5px] text-muted hover:text-accent pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
                  >
                    All tokens →
                  </Link>
                </div>
                <ul className="mt-1.5 grid gap-x-6 sm:grid-cols-2">
                  {largest.map((token) => (
                    <li key={token.id} className="border-t border-line/60 first:border-t-0 sm:[&:nth-child(2)]:border-t-0">
                      <Link href={`/token/${token.slug}`} className="flex items-center gap-2.5 py-2 transition-opacity hover:opacity-85">
                        <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={24} name={token.name} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11.5px] font-medium text-ink">{token.symbol}</span>
                          <span className="block truncate text-[9.5px] text-dim">{token.name}</span>
                        </span>
                        <span className="text-right">
                          <span className="num block font-mono text-[11px] text-ink">
                            {orDash(token.metrics.price, (price) => formatPrice(price, preferences.currency))}
                          </span>
                          <span className="num block font-mono text-[9.5px] text-dim">
                            {orDash(token.metrics.marketCap, (cap) => formatMoneyCompact(cap, preferences.currency))}
                          </span>
                        </span>
                        <span className={cn("num w-14 text-right font-mono text-[11px]", changeTone(token.metrics.change24h))}>
                          {orDash(token.metrics.change24h, (change) => formatPct(change))}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-2.5">
          <Card>
            <div className="p-3.5">
              <CardHeader title="Sector rotation" hint="24h change by sector, colour = direction" />
              <div className="mt-2.5">
                <SectorHeatmap rotation={market.rotation} />
              </div>
            </div>
          </Card>
          <Card className="min-w-0">
            <div className="p-3.5">
              <CardHeader title="Sector momentum" hint="Average 24h change, top 8 sectors" />
              <div className="mt-1">
                <SectorBars rotation={market.rotation} height={132} />
              </div>
            </div>
          </Card>
        </div>
      </div>

      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <div className="flex items-center justify-between p-3.5 pb-2">
            <CardHeader
              title="Scanner signals"
              hint={isMock ? "Ranked by strength · simulated feed" : "Derived from live market metrics"}
            />
            <div className="flex items-center gap-1.5" title={sourceHint}>
              <ToneDot tone={isMock || degraded ? "amber" : "mint"} pulse={!isMock} />
              <span className={cn("text-[9.5px] font-medium uppercase tracking-[0.12em]", isMock || degraded ? "text-amber" : "text-mint")}>
                {isMock ? "simulated" : sourceLabel}
              </span>
            </div>
          </div>
          <SignalFeed signals={topSignals} tokens={tokens} />
          <div className="border-t border-line px-3.5 py-2">
            <Link
              href="/scanner"
              className="text-[10.5px] font-medium text-muted hover:text-accent pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
            >
              Open scanner ({signals.length} signals) →
            </Link>
          </div>
        </Card>

        <div className="flex min-w-0 flex-col gap-2.5">
          {brief ? <ResearchBrief run={brief} compact /> : null}
          {network !== undefined ? <SolanaNetworkCard status={network} /> : null}
          <Card>
            <div className="p-3.5">
              <CardHeader
                title="Sector breadth"
                hint="Share of tracked tokens green over 24h"
                action={<Badge tone="outline" size="xs" mono>{sectorCount} sectors</Badge>}
              />
              <div className="mt-3 space-y-2">
                {market.rotation.slice(0, 5).map((item) => (
                  <div key={item.sector} className="flex items-center gap-2.5">
                    <span className="w-14 shrink-0 truncate text-[10.5px] text-muted">{item.sector}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-glass/[0.06]">
                      <div
                        className="h-full rounded-full bg-[linear-gradient(90deg,var(--color-brand),var(--color-mint))]"
                        style={{ width: `${item.breadth ?? 0}%` }}
                      />
                    </div>
                    <span className="num w-8 text-right font-mono text-[10px] text-dim">
                      {orDash(item.breadth, (breadth) => `${breadth}%`)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>
      </div>

      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <div className="flex min-w-0 flex-col gap-2.5">
          <Card>
            <div className="p-3.5">
              <CardHeader title="Top movers" hint="24h price change · thinly traded tokens left out" />
              <ul className="mt-2 divide-y divide-line/60">
                {movers.map((token) => (
                  <li key={token.id}>
                    <Link
                      href={`/token/${token.slug}`}
                      className="flex items-center gap-2.5 py-2 transition-opacity hover:opacity-85"
                    >
                      <span
                        className="grid size-6 shrink-0 place-items-center rounded-full font-mono text-[9.5px] font-bold"
                        style={{ backgroundColor: `color-mix(in srgb, ${token.accent} 13%, transparent)`, color: `color-mix(in srgb, ${token.accent} var(--mark-mix), var(--color-ink))` }}
                      >
                        {token.symbol.slice(0, 2)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11.5px] font-medium text-ink">{token.symbol}</span>
                        <span className="block text-[9.5px] text-dim">{token.sector}</span>
                      </span>
                      <Sparkline
                        data={token.sparkline}
                        width={52}
                        height={20}
                        color={trendColor(token.metrics.change7d ?? token.metrics.change24h)}
                        fill={false}
                      />
                      <span className={cn("num w-14 text-right font-mono text-[11px]", changeTone(token.metrics.change24h))}>
                        {orDash(token.metrics.change24h, (change) => formatPct(change))}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </Card>
          <Card>
            <div className="p-3.5">
              <CardHeader title="Under pressure" hint="Weakest 24h performance · thinly traded tokens left out" />
              <ul className="mt-2 divide-y divide-line/60">
                {laggards.map((token) => (
                  <li key={token.id}>
                    <Link
                      href={`/token/${token.slug}`}
                      className="flex items-center gap-2.5 py-2 transition-opacity hover:opacity-85"
                    >
                      <span
                        className="grid size-6 shrink-0 place-items-center rounded-full font-mono text-[9.5px] font-bold"
                        style={{ backgroundColor: `color-mix(in srgb, ${token.accent} 13%, transparent)`, color: `color-mix(in srgb, ${token.accent} var(--mark-mix), var(--color-ink))` }}
                      >
                        {token.symbol.slice(0, 2)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11.5px] font-medium text-ink">{token.symbol}</span>
                        <span className="block text-[9.5px] text-dim">{token.risk} risk</span>
                      </span>
                      <span className={cn("num w-14 text-right font-mono text-[11px]", changeTone(token.metrics.change24h))}>
                        {orDash(token.metrics.change24h, (change) => formatPct(change))}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        </div>

        <Card className="min-w-0">
          <div className="flex items-center justify-between p-3.5 pb-2">
            <CardHeader
              title="Scanner highlights"
              hint={
                !loading && highlightsUnverified > 0
                  ? `Passing your saved scanner defaults · ${highlightsUnverified} not checked for liquidity, age or holders`
                  : "Passing your saved scanner defaults"
              }
            />
            <Link
              href="/scanner"
              className="text-[10.5px] text-muted hover:text-accent pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
            >
              Tune →
            </Link>
          </div>
          {loading ? (
            list.failed ? (
              <div className="flex flex-col items-center gap-2 px-3.5 pb-6 pt-2 text-center">
                <p className="text-[11.5px] text-muted">The token list could not be loaded right now.</p>
                <Button size="sm" variant="secondary" onClick={list.retry}>
                  Try again
                </Button>
              </div>
            ) : (
              <div className="space-y-2 px-3.5 pb-3.5" aria-busy="true" aria-label="Loading highlights">
                {Array.from({ length: 5 }).map((_, index) => (
                  <div key={index} className="h-9 animate-pulse rounded-lg bg-glass/[0.03]" />
                ))}
              </div>
            )
          ) : (
            <TokenTable tokens={scannerHighlights} symbolCountsFrom={tokens} pageSize={5} dense initialSort="score" />
          )}
        </Card>
      </div>

      <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-4">
        <Card className="md:col-span-2">
          <div className="flex items-center gap-3 p-3.5">
            <ScoreRing value={avgScore ?? null} size={72} stroke={5} sublabel="avg" color="var(--color-brand)" colorTo="var(--color-cyan)" />
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-ink">Average longtail quality</p>
              <p className="mt-0.5 text-[10.5px] leading-relaxed text-muted">
                Composite score across {loading ? summary.total : tokens.length} tracked assets.
                {isMock ? " Above 55 historically marks a risk-on regime (simulated)." : " A research indicator, not a forecast."}
              </p>
              <div className="mt-1.5 flex gap-2">
                <Badge tone="mint" size="xs" mono>
                  A-tier {loading ? PENDING : tokens.filter((token) => token.score.grade === "A").length}
                </Badge>
                <Badge tone="rose" size="xs" mono>
                  D-tier {loading ? PENDING : tokens.filter((token) => token.score.grade === "D").length}
                </Badge>
              </div>
            </div>
          </div>
        </Card>

        <Card>
          <div className="p-3.5">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">Watching</p>
            <p className="num mt-1 text-[20px] font-semibold text-ink">{items.length}</p>
            <p className="mt-0.5 text-[10px] text-dim">
              {items.length === 0
                ? "Star tokens to track them"
                : loading
                  ? PENDING
                  : [
                    watchedTokens.length !== items.length ? `${watchedTokens.length} in the current list` : null,
                    bestWatched ? `Best: ${bestWatched.symbol}` : null,
                  ]
                    .filter((part) => part !== null)
                    .join(" · ")}
            </p>
            <Link
              href="/watchlist"
              className="mt-2 inline-block text-[10.5px] text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
            >
              Review watchlist →
            </Link>
          </div>
        </Card>

        <Card>
          <div className="p-3.5">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">{isMock ? "New pools" : "New"}</p>
            {isMock ? (
              <>
                <p className="num mt-1 text-[20px] font-semibold text-ink">{orDash(market.newPools24h, formatCompactInt)}</p>
                <p className="mt-0.5 text-[10px] text-dim">last 24h · simulated</p>
                <div className={cn("mt-2 flex items-center gap-1.5 text-[10px] text-mint")}>
                  <span aria-hidden>▲</span> 12.4% vs 7d average
                </div>
              </>
            ) : launches === null ? (
              <p className="mt-1 text-[10.5px] text-dim">Launch feed unavailable right now.</p>
            ) : (
              <>
                <p className="num mt-1 text-[20px] font-semibold text-ink">{launchCount ?? 0}</p>
                <p className="mt-0.5 text-[10px] text-dim">
                  tokens in the launch feed
                  {launchesAsOf ? ` · as of ${formatScanTime(launchesAsOf)}` : ""}
                </p>
                <ul className="mt-2 space-y-1">
                  {launches.map((listing) => (
                    <li key={listing.address}>
                      <Link
                        href={`/token/${listing.address}`}
                        className="flex items-center justify-between gap-2 text-[10.5px] hover:text-accent pointer-coarse:min-h-9"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-ink">{listing.symbol}</span>
                          {listing.sources.includes("boosted") ? (
                            <span title="Someone paid to promote this token — not a sign that it is safe">
                              <Badge tone="amber" size="xs">
                                paid boost
                              </Badge>
                            </span>
                          ) : null}
                        </span>
                        <span className={cn("num font-mono", changeTone(listing.change1h))}>
                          {orDash(listing.change1h, (change) => formatPct(change, { decimals: 1 }))}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link
                  href="/new"
                  className="mt-2 inline-block text-[10.5px] text-muted hover:text-accent pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
                >
                  See all new tokens →
                </Link>
              </>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
