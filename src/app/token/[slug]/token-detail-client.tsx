"use client";

import Link from "next/link";
import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented";
import { ScoreRing, Meter } from "@/components/ui/meter";
import { PriceChart } from "@/components/charts/price-chart";
import { ScoreRadar } from "@/components/charts/score-radar";
import { TokenMark, ScorePill, factorColor, gradeHint, changeTone } from "@/components/market/token-mark";
import { WatchStar } from "@/components/market/watch-star";
import { MintLine } from "@/components/market/token-identity";
import { tokenizedAsset, tokenMarketCapNote, TOKENIZED_KIND_LABEL } from "@/lib/identity";
import { useTokenList } from "@/components/providers/token-list";
import { OnchainCard } from "@/components/market/onchain-card";
import { LiquidationCalculator, liquidationLevels, useLiquidationCalc } from "@/components/market/liquidation-calculator";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useToast } from "@/components/providers/toast-provider";
import { useWatchlist } from "@/components/providers/watchlist-provider";
import { useScoredToken } from "@/components/providers/use-scored-tokens";
import { isDefaultWeights, FACTOR_META } from "@/lib/score";
import {
  formatAge,
  formatAgo,
  formatCompact,
  formatCompactInt,
  formatDate,
  formatMoneyCompact,
  formatPct,
  formatPrice,
  formatScanTime,
  orDash,
  shortAddress,
} from "@/lib/format";
import { listContext, priceSeries, type ListContext } from "@/lib/selectors";
import { cn } from "@/lib/utils";
import type {
  ChartGranularity,
  Currency,
  DataSourceId,
  LargestAccounts,
  ListToken,
  ResearchRun,
  Token,
  Trade,
  TokenProfile,
} from "@/lib/types";
import { WHALE_NOTE, WhaleTradeList } from "@/components/whales/whale-trades";
import { readTokenWhales, useWhaleResource } from "@/components/whales/whale-feed";
import { TokenWhaleLists } from "@/components/whales/token-whale-lists";
import { WhaleNotifyToggle } from "@/components/alerts/whale-follow";
import type { PriceMarker } from "@/components/charts/price-chart";
import type { WhaleTrade } from "@/lib/whales";

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "score", label: "Score model" },
  { value: "research", label: "AI thesis" },
  { value: "flows", label: "Trade flow" },
] as const;

type Tab = (typeof TABS)[number]["value"];

/** Spoken window length for the price chart's text alternative. */
const WINDOW_TEXT: Record<ChartGranularity, string> = {
  "24H": "24 hours",
  "7D": "7 days",
  "30D": "30 days",
  "90D": "90 days",
};

const METRIC_GRID = (token: Token, currency: Currency) => [
  {
    // A tokenized stock's market cap is the value of one issuer's tokens, never the company's.
    label: tokenizedAsset(token.name) ? "Token market cap" : "Market cap",
    value: orDash(token.metrics.marketCap, (cap) => formatMoneyCompact(cap, currency)),
  },
  { label: "24h volume", value: orDash(token.metrics.volume24h, (volume) => formatMoneyCompact(volume, currency)) },
  { label: "Pool liquidity", value: orDash(token.metrics.liquidity, (liquidity) => formatMoneyCompact(liquidity, currency)) },
  { label: "Holders", value: orDash(token.metrics.holders, formatCompactInt) },
  { label: "Turnover", value: orDash(token.metrics.turnover, (turnover) => `${(turnover * 100).toFixed(1)}%`) },
  // ageDays: since the first market price for indexed coins, since the main pool opened for DEX-only tokens.
  { label: token.coingeckoId ? "Age (first price)" : "Age (pool opened)", value: orDash(token.metrics.ageDays, formatAge) },
  { label: "Price", value: orDash(token.metrics.price, (price) => formatPrice(price, currency)) },
  { label: "FDV", value: orDash(token.metrics.fdv, (fdv) => formatMoneyCompact(fdv, currency)) },
];

/** A Solana address as the whale routes accept it (they check it again). */
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function TokenDetailClient({
  token: baseToken,
  context: serverContext,
  listSource,
  research,
  trades,
  whaleTrades = [],
  holders = null,
  ai = null,
}: {
  token: Token;
  /**
   * The token's sector rank, a few sector peers and the other listed tokens with its symbol, from the list
   * the server had at hand. Null when it had none: the browser then works them out from the shared list
   * (GET /api/tokens, the one the Overview, Explorer and Scanner use) of `listSource`.
   */
  context: ListContext<ListToken> | null;
  /** The data source this page was rendered with. */
  listSource: DataSourceId;
  research: ResearchRun | null;
  trades: Trade[];
  /** Live data only: the token's trades of $10K+ over the last day, across all its pools. */
  whaleTrades?: WhaleTrade[];
  /** Live data only: the largest token accounts from the Solana RPC, when it could read them. */
  /** Streams in after the page renders; null when the chain is not read for holders. */
  holders?: Promise<LargestAccounts | null> | null;
  /** Live data only: whether AI research can run on this server, and why not. */
  ai?: { available: boolean; reason: string | null } | null;
}) {
  const token = useScoredToken(baseToken);
  // Without the server's list, the rank, peers and shared symbols come from the browser's shared list.
  const sharedList = useTokenList(serverContext ? null : listSource);
  const context = useMemo(
    () => serverContext ?? (sharedList.tokens ? listContext(sharedList.tokens, baseToken) : null),
    [serverContext, sharedList.tokens, baseToken],
  );
  const contextPending = context === null && !sharedList.failed;
  const rankSector = context?.sector ?? baseToken.sector;
  const peers = context?.peers ?? [];
  const sameSymbol = context?.sameSymbol ?? [];
  const { preferences, updateSection } = usePreferences();
  const { has, add, remove } = useWatchlist();
  const { push } = useToast();
  const [tab, setTab] = useState<Tab>("overview");
  // Brand-new tokens often have only hourly candles, so open on a window that has data.
  const [granularity, setGranularity] = useState<ChartGranularity>(() => {
    if (token.source === "mock") return "30D";
    const order: ChartGranularity[] = ["30D", "7D", "24H", "90D"];
    return order.find((window) => (token.chart?.[window]?.length ?? 0) > 1) ?? "30D";
  });
  const [nowMs] = useState(() => Date.now());
  const tabsId = useId();
  const liquidation = useLiquidationCalc();
  const liquidationPanelId = `${tabsId}liquidation`;
  const tabId = (value: Tab) => `${tabsId}tab-${value}`;
  const panelId = `${tabsId}panel`;

  // Tabs pattern: arrow keys / Home / End move focus and select (automatic activation).
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const last = TABS.length - 1;
    let next: number;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    setTab(TABS[next].value);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  // Whale trades of the last 24 hours, drawn on hourly chart windows.
  const whaleMarkers = useMemo<PriceMarker[]>(
    () =>
      token.source === "mock"
        ? []
        : whaleTrades.map((trade) => ({ at: trade.at, side: trade.side, volumeUsd: trade.volumeUsd })),
    [token.source, whaleTrades],
  );
  // The token's stored top traders and holders and its whale wallets' labels, once the Trade flow tab opens.
  const whaleListsUrl =
    tab === "flows" && token.source !== "mock" && BASE58_ADDRESS.test(token.mint) ? `/api/whales/token/${token.mint}?source=${listSource}` : null;
  const { value: tokenWhales, failed: tokenWhalesFailed, retry: retryTokenWhales } = useWhaleResource(whaleListsUrl, readTokenWhales);

  // Live tokens carry real OHLCV history; the simulated dataset draws a synthetic path.
  const series = useMemo(() => {
    if (token.source !== "mock") return token.chart?.[granularity] ?? [];
    const points =
      granularity === "24H" ? 24 : granularity === "7D" ? 28 : granularity === "30D" ? 40 : 60;
    return priceSeries(token, points);
  }, [token, granularity]);

  const watched = has(token.id);
  const metrics = METRIC_GRID(token, preferences.currency);
  const asset = tokenizedAsset(token.name);

  const riskTone = token.risk === "low" ? "mint" : token.risk === "medium" ? "amber" : "rose";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={46} name={token.name} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-ink">{token.symbol}</h2>
              <span className="truncate text-[12.5px] text-muted">{token.name}</span>
              {token.verified ? (
                <span title={token.source === "mock" ? "Verified contract (simulated)" : "Listed in the main market index"}>
                  {/* The badge is an icon only: this gives screen readers the same status the tooltip shows. */}
                  <span className="sr-only">
                    {token.source === "mock" ? "Verified contract (simulated)" : "Verified: listed in the main market index"}
                  </span>
                  <svg viewBox="0 0 16 16" className="size-3.5 text-cyan" fill="currentColor" aria-hidden>
                    <path d="M8 0.6l2 1.5 2.5-.2.8 2.4 2.1 1.4-1 2.3.5 2.5-2.4.9L10.9 13l-2.5.7-1.6-2-2.5-.4L3.4 9 1.2 7.8l1.3-2.2L3 3.1l2.5.2z" opacity="0.9" />
                    <path d="M5.4 8.1l1.7 1.7 3.5-3.6" stroke="var(--color-panel)" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              ) : (
                <Badge tone="amber" size="xs" mono>
                  unverified
                </Badge>
              )}
              {/* The tracked list's sector, so the badge matches the rank line, peers and "Scan similar". */}
              <Badge tone="outline" size="xs">
                {rankSector}
              </Badge>
              <Badge tone={riskTone} size="xs" mono>
                {token.risk} risk
              </Badge>
              {asset ? (
                <Badge tone="outline" size="xs" title={`${TOKENIZED_KIND_LABEL[asset.kind]} of ${asset.underlying}, issued by ${asset.issuer}`}>
                  {TOKENIZED_KIND_LABEL[asset.kind]} · {asset.issuer}
                </Badge>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-2">
              <span className="num font-mono text-[24px] font-semibold tracking-[-0.02em] text-ink">
                {orDash(token.metrics.price, (price) => formatPrice(price, preferences.currency))}
              </span>
              <span
                className={cn(
                  "num font-mono text-[12px]",
                  changeTone(token.metrics.change24h),
                )}
              >
                {orDash(token.metrics.change24h, (change) => formatPct(change))} 24h
              </span>
              <span className="num font-mono text-[11px] text-dim">
                1h {orDash(token.metrics.change1h, (change) => formatPct(change))} · 7d{" "}
                {orDash(token.metrics.change7d, (change) => formatPct(change))}
              </span>
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9.5px] text-dim">
              <span>{token.pool}</span>
              {token.listedAt ? (
                <span>
                  {token.source === "mock" ? "listed" : "main pool since"} {formatDate(token.listedAt)}
                </span>
              ) : null}
              {context ? (
                context.rank > 0 ? (
                  <span>
                    rank #{context.rank} of {context.sectorSize} in {rankSector}
                  </span>
                ) : (
                  <span>not in the tracked list</span>
                )
              ) : contextPending ? (
                <span aria-busy="true">rank …</span>
              ) : null}
              <span>
                {token.source === "mock"
                  ? "data simulated"
                  : `${token.dataProvider === "dexscreener" ? "DEX pair data" : "live data"} as of ${formatScanTime(token.dataAsOf)}`}
              </span>
            </p>
            <MintLine
              variant="full"
              token={{ mint: token.mint, coingeckoId: token.coingeckoId, source: token.source, otherContract: token.otherContract }}
              symbol={token.symbol}
              onchainProgram={token.onchain?.program ?? null}
              className="mt-2 max-w-xl"
            />
            {sameSymbol.length > 0 ? (
              <p className="mt-1.5 max-w-xl text-[10.5px] leading-snug text-amber" role="note">
                <span aria-hidden>⚠ </span>
                {sameSymbol.length === 1 ? "Another listed token uses" : `${sameSymbol.length} other listed tokens use`} the symbol {token.symbol}:{" "}
                {sameSymbol.map((other, index) => (
                  <span key={other.slug}>
                    {index > 0 ? ", " : null}
                    <Link href={`/token/${other.slug}`} className="underline decoration-amber/40 underline-offset-2 hover:decoration-amber">
                      {other.name}
                    </Link>
                    {other.mint ? <span className="font-mono text-dim"> ({shortAddress(other.mint)})</span> : null}
                  </span>
                ))}
                . Compare the mint address, not the symbol.
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <WatchStar tokenId={token.id} symbol={token.symbol} name={token.name} size="md" withLabel />
          <Link
            href="/scanner"
            // The scanner filters the tracked list, so use the sector that list assigns to this token.
            onClick={() => updateSection("scanner", { sectors: [rankSector] })}
            title={`Open the scanner filtered to ${rankSector}`}
            className="inline-flex h-8 items-center rounded-lg btn-brand px-3 text-[11.5px] font-semibold hover:brightness-105 pointer-coarse:h-9"
          >
            Scan similar
          </Link>
        </div>
      </div>

      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-2.5">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 pb-1">
              <CardHeader
                title="Price history"
                hint={
                  token.source === "mock"
                    ? `${granularity} window · normalised from simulated feed`
                    : series.length > 1
                      ? `${granularity} window · live price history`
                      : `${granularity} window · no price history available`
                }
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
            <div className="px-2 pb-2">
              <PriceChart
                data={series}
                color={token.accent}
                currency={preferences.currency}
                height={252}
                label={`${token.symbol} price${token.source === "mock" ? " (simulated)" : ""}, ${WINDOW_TEXT[granularity]}`}
                levels={liquidationLevels(liquidation, token.metrics.price, preferences.currency)}
                markers={whaleMarkers}
              />
            </div>
            <LiquidationCalculator
              calc={liquidation}
              priceUsd={token.metrics.price}
              currency={preferences.currency}
              symbol={token.symbol}
              panelId={liquidationPanelId}
            />
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-line px-3.5 py-2.5 sm:grid-cols-4">
              {metrics.slice(0, 4).map((metric) => (
                <div key={metric.label}>
                  <p className="text-[9px] uppercase tracking-[0.1em] text-dim">{metric.label}</p>
                  <p className="num font-mono text-[12px] text-ink">{metric.value}</p>
                </div>
              ))}
            </div>
            {asset ? <p className="border-t border-line/60 px-3.5 py-2 text-[10.5px] leading-snug text-dim">{tokenMarketCapNote(asset)}</p> : null}
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2">
              <div className="flex flex-wrap gap-0.5" role="tablist" aria-label="Token detail sections">
                {TABS.map((item, index) => (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    id={tabId(item.value)}
                    aria-selected={tab === item.value}
                    aria-controls={panelId}
                    tabIndex={tab === item.value ? 0 : -1}
                    onClick={() => setTab(item.value)}
                    onKeyDown={(event) => onTabKeyDown(event, index)}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      "pointer-coarse:min-h-9 pointer-coarse:px-3 pointer-coarse:text-[12px]",
                      tab === item.value
                        ? "bg-glass/[0.08] text-ink ring-1 ring-inset ring-glass/10"
                        : "text-dim hover:text-muted",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-dim">
                {token.source === "mock" ? "simulated" : "live"}
              </span>
            </div>

            {/* One panel whose content follows the selected tab; tabIndex lets keyboard users reach text-only content. */}
            <div role="tabpanel" id={panelId} aria-labelledby={tabId(tab)} tabIndex={0} className="row-focus p-3.5">
              {tab === "overview" ? (
                <div className="space-y-3.5">
                  <p className="text-[11.5px] leading-relaxed text-muted">{token.description}</p>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {metrics.slice(4).map((metric) => (
                      <div key={metric.label} className="rounded-lg border border-line bg-glass/[0.02] p-2">
                        <p className="text-[9px] uppercase tracking-[0.1em] text-dim">{metric.label}</p>
                        <p className="num mt-0.5 font-mono text-[12.5px] text-ink">{metric.value}</p>
                      </div>
                    ))}
                  </div>
                  <div>
                    <p className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-dim">Tags</p>
                    <div className="flex flex-wrap gap-1">
                      {token.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-line bg-glass/[0.03] px-1.5 py-0.5 font-mono text-[9.5px] text-muted"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              {tab === "score" ? (
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_170px]">
                  <div>
                    <p className="text-[11px] leading-relaxed text-muted">{token.score.headline}</p>
                    <p className="mt-1 font-mono text-[9.5px] text-dim">
                      Scanned {formatScanTime(token.score.scoredAt)} · {token.score.coverage}% of model has data
                      {token.score.status === "partial" ? " · rescaled over available factors" : ""}
                      {token.score.stale ? " · stale data" : ""}
                    </p>
                    <div className="mt-2.5 space-y-2">
                      {token.score.factors.map((factor) => (
                        <div key={factor.key} title={FACTOR_META[factor.key].hint}>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[10.5px] text-muted">{factor.label}</span>
                            <span className="num shrink-0 font-mono text-[9.5px] text-dim">
                              {factor.value === null
                                ? `no data × ${factor.weight}%`
                                : `${factor.value} × ${factor.weight}% = ${factor.contribution}`}
                            </span>
                          </div>
                          <Meter value={factor.value ?? 0} color={factorColor(factor.value)} height={4} className="mt-1" />
                          <p className="mt-0.5 text-[9.5px] leading-snug text-dim">{factor.reason}</p>
                        </div>
                      ))}
                    </div>
                    <p className="mt-2.5 text-[9.5px] leading-snug text-dim">
                      The Longtail Score is a research indicator, not a probability of profit or an investment
                      recommendation. Risk flags are shown separately and do not change the score.
                    </p>
                  </div>
                  <div className="flex flex-col items-center justify-center rounded-lg border border-line bg-glass/[0.02] p-2">
                    <ScoreRadar factors={token.score.factors} color={token.accent} height={160} />
                    <p className="mt-1 font-mono text-[9.5px] uppercase tracking-[0.1em] text-dim">
                      factor footprint
                    </p>
                  </div>
                </div>
              ) : null}

              {tab === "research" && token.source === "mock" && research ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="amber" size="xs" mono>
                      simulated
                    </Badge>
                    <span className="num font-mono text-[9.5px] text-dim">
                      demo thesis, no AI model · simulated confidence {research.confidence.toFixed(2)} ·{" "}
                      {formatAgo(research.agoMinutes)}
                    </span>
                    <Link
                      href="/research"
                      className="ml-auto text-[10px] text-violet/90 hover:text-violet pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
                    >
                      Open in research →
                    </Link>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-ink/85">{research.summary}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-accent/80">Thesis</p>
                      <ul className="space-y-1.5">
                        {research.thesis.map((line) => (
                          <li key={line} className="flex gap-2 text-[10.5px] leading-relaxed text-muted">
                            <span className="mt-[0.42rem] size-1 shrink-0 rounded-full bg-accent/70" />
                            {line}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-rose">Risks</p>
                      <ul className="space-y-1.5">
                        {research.risks.map((line) => (
                          <li key={line} className="flex gap-2 text-[10.5px] leading-relaxed text-muted">
                            <span className="mt-[0.42rem] size-1 shrink-0 rounded-full bg-rose/60" />
                            {line}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              ) : null}

              {tab === "research" && (token.source !== "mock" || !research) ? (
                <div className="py-8 text-center">
                  {token.source === "mock" ? (
                    <>
                      <p className="text-[12px] text-muted">No simulated research run covers {token.symbol} yet.</p>
                      <Link
                        href="/research"
                        className="mt-2 inline-block text-[10.5px] text-violet hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
                      >
                        Run a simulated thesis →
                      </Link>
                    </>
                  ) : ai && !ai.available ? (
                    <p className="mx-auto max-w-md text-[11.5px] leading-relaxed text-muted">
                      AI research is unavailable on this server{ai.reason ? `: ${ai.reason}` : "."}
                    </p>
                  ) : (
                    <>
                      <p className="mx-auto max-w-md text-[11.5px] leading-relaxed text-muted">
                        AI research runs only when you ask. Past runs are listed on the AI Research page and kept in this browser, and in
                        your account when you are signed in. The server sends this
                        token&apos;s verified market data, score and risk checks to an AI service, and every statement in the
                        answer must cite the facts it used.
                      </p>
                      <Link
                        href={`/research?template=risk_review&tokens=${encodeURIComponent(token.id)}`}
                        className="btn-brand mt-3 inline-flex min-h-8 items-center justify-center rounded-lg px-3 text-[12px] font-semibold hover:brightness-110 pointer-coarse:min-h-9"
                      >
                        Run an AI risk review
                      </Link>
                      <p className="mx-auto mt-2 max-w-md text-[10px] leading-relaxed text-dim">
                        Opens AI research with {token.symbol} selected. Runs are limited per hour and are not financial
                        advice.
                      </p>
                    </>
                  )}
                </div>
              ) : null}

              {tab === "flows" ? (
                <div className="overflow-x-auto scroll-thin">
                  <table className="w-full min-w-[420px] text-left">
                    <thead>
                      <tr className="border-b border-line text-[9px] uppercase tracking-[0.1em] text-dim">
                        <th className="pb-1.5 font-semibold">Side</th>
                        <th className="pb-1.5 text-right font-semibold">Value</th>
                        <th className="pb-1.5 text-right font-semibold">Price</th>
                        <th className="pb-1.5 text-right font-semibold">Wallet</th>
                        <th className="pb-1.5 text-right font-semibold">When</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trades.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-[11px] text-muted">
                            No trades loaded for the main pool. It may have had none in 24 hours, or trade data is
                            unavailable for this token.
                          </td>
                        </tr>
                      ) : null}
                      {trades.map((trade) => (
                        <tr key={trade.id} className="border-b border-line/50 last:border-0">
                          <td className="py-1.5">
                            <Badge tone={trade.side === "buy" ? "mint" : "rose"} size="xs" mono>
                              {trade.side}
                            </Badge>
                          </td>
                          <td className="num py-1.5 text-right font-mono text-[10.5px] text-ink">
                            {formatMoneyCompact(trade.amountUsd, preferences.currency)}
                          </td>
                          <td className="num py-1.5 text-right font-mono text-[10.5px] text-muted">
                            {formatPrice(trade.price, preferences.currency)}
                          </td>
                          <td className="py-1.5 text-right font-mono text-[10px] text-dim" title={trade.wallet}>
                            {shortAddress(trade.wallet)}
                          </td>
                          <td className="num py-1.5 text-right font-mono text-[10px] text-dim">
                            {formatAgo(Math.max(0.1, (nowMs - new Date(trade.at).getTime()) / 60000))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <section className="mt-4 border-t border-line pt-3" aria-labelledby={`${tabsId}whales`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 id={`${tabsId}whales`} className="text-[12px] font-semibold text-ink">
                        Whale trades
                        <span className="ml-1.5 text-[10px] font-normal text-dim">$10K+ · all pools · last 24h</span>
                      </h3>
                      <Link href="/whales" className="text-[10.5px] text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center">
                        All whale trades →
                      </Link>
                    </div>
                    {token.source !== "mock" && BASE58_ADDRESS.test(token.mint) ? (
                      <div className="mt-1.5">
                        <WhaleNotifyToggle mint={token.mint} symbol={token.symbol} onWatchlist={has(token.id)} followed={tokenWhales ? tokenWhales.followed : null} />
                      </div>
                    ) : null}
                    <div className="mt-1.5">
                      {token.source === "mock" ? (
                        <p className="py-6 text-center text-[11px] text-muted">Whale trades need live data; the simulated dataset has none.</p>
                      ) : (
                        <WhaleTradeList
                          trades={whaleTrades}
                          labels={tokenWhales?.labels}
                          nowMs={nowMs}
                          currency={preferences.currency}
                          symbol={token.symbol}
                          empty="No trades of $10K or more in the last 24 hours, or trade data is unavailable for this token right now."
                        />
                      )}
                    </div>
                    {token.source === "mock" ? null : (
                      <TokenWhaleLists
                        answer={tokenWhales}
                        failed={tokenWhalesFailed}
                        onRetry={retryTokenWhales}
                        symbol={token.symbol}
                        currency={preferences.currency}
                        nowMs={nowMs}
                      />
                    )}
                    <p className="mt-2 text-[10px] leading-snug text-dim">{WHALE_NOTE}</p>
                  </section>
                </div>
              ) : null}
            </div>
          </Card>

          {token.profile ? <AboutCard token={token} profile={token.profile} currency={preferences.currency} /> : null}
        </div>

        <div className="flex min-w-0 flex-col gap-2.5">
          <Card>
            <div className="p-3.5">
              <CardHeader
                title="Longtail Score"
                hint={gradeHint(token.score.grade)}
                action={<Badge tone="outline" size="xs" mono>{token.score.grade ?? "n/a"}</Badge>}
              />
              <div className="mt-2 flex items-center gap-3.5">
                <ScoreRing
                  value={token.score.total}
                  size={104}
                  stroke={7}
                  color={token.accent}
                  sublabel={gradeHint(token.score.grade).toLowerCase()}
                />
                <div className="min-w-0">
                  <p className="text-[10.5px] leading-relaxed text-muted">{token.score.headline}</p>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <ScorePill score={token.score.total} grade={token.score.grade} size="xs" />
                    <span className="text-[9.5px] text-dim">
                      {isDefaultWeights(token.score.weights) ? "default weights" : "custom weights"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </Card>

          <Card>
            <div className="p-3.5">
              <CardHeader title="Risk profile" hint="Open warnings and distribution" />
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center justify-between rounded-lg border border-line bg-glass/[0.02] px-2.5 py-1.5">
                  <span className="text-[10.5px] text-muted">Overall risk</span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 text-[10.5px] font-medium capitalize",
                      token.risk === "low" ? "text-mint" : token.risk === "medium" ? "text-amber" : "text-rose",
                    )}
                  >
                    <ToneDot tone={riskTone} /> {token.risk}
                  </span>
                </div>
                {[
                  { label: "Confirmed flags", value: String(token.metrics.safetyFlags) },
                  { label: "Unconfirmed checks", value: String(token.riskUnknown) },
                  {
                    label: "Liquidity / cap",
                    value:
                      token.metrics.liquidity !== null && token.metrics.marketCap !== null && token.metrics.marketCap > 0
                        ? `${((token.metrics.liquidity / token.metrics.marketCap) * 100).toFixed(1)}%`
                        : "—",
                  },
                  {
                    label: "Holders per $1M cap",
                    value:
                      // A ratio, not a count, so it keeps its decimals (formatCompactInt would round them away).
                      token.metrics.holders !== null && token.metrics.marketCap !== null && token.metrics.marketCap > 0
                        ? formatCompact(token.metrics.holders / (token.metrics.marketCap / 1_000_000))
                        : "—",
                  },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between px-0.5 text-[10.5px]">
                    <span className="text-muted">{row.label}</span>
                    <span className="num font-mono text-ink">{row.value}</span>
                  </div>
                ))}
              </div>
              {token.riskNotes.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {token.riskNotes.map((note) => (
                    <li key={note} className="flex items-start gap-1.5 text-[10px] leading-snug text-muted">
                      <span aria-hidden className="mt-[5px] size-1 shrink-0 rounded-full bg-amber/80" />
                      {note}
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-2 rounded-lg border border-amber/20 bg-amber/[0.06] px-2.5 py-1.5">
                <p className="text-[9.5px] leading-relaxed text-amber">
                  {token.source === "mock"
                    ? "Simulated risk data. Verify contract authority and holder concentration before taking size."
                    : token.dataProvider === "dexscreener"
                      ? token.onchain
                        ? "This token isn't in the main market index yet. Mint and freeze authority were read on-chain; holder and honeypot checks did not run."
                        : "This token isn't in the main market index yet, so no security checks ran. Treat it as unverified."
                      : "From live on-chain data. Unconfirmed checks are not treated as safe — verify before taking size."}
                </p>
              </div>
            </div>
          </Card>

          {token.onchain ? <OnchainCard mint={token.onchain} holders={holders} /> : null}

          <Card>
            <div className="p-3.5">
              <CardHeader
                title="Watchlist status"
                hint={watched ? "Tracking this token" : "Not tracked"}
                action={<WatchStar tokenId={token.id} symbol={token.symbol} name={token.name} />}
              />
              <Button
                size="sm"
                variant={watched ? "secondary" : "primary"}
                block
                className="mt-2"
                onClick={() => {
                  if (watched) {
                    remove(token.id);
                    push({ title: `Removed ${token.symbol} from watchlist`, tone: "info" });
                  } else {
                    add(token.id, { symbol: token.symbol, name: token.name });
                    push({ title: `Added ${token.symbol} to watchlist`, tone: "success" });
                  }
                }}
              >
                {watched ? "Remove from watchlist" : `Add ${token.symbol} to watchlist`}
              </Button>
              <Link
                href="/watchlist"
                className="mt-1.5 block text-center text-[10px] text-dim hover:text-muted pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:w-full pointer-coarse:items-center pointer-coarse:justify-center"
              >
                Manage alerts in watchlist →
              </Link>
            </div>
          </Card>

          <Card>
            <div className="p-3.5">
              <CardHeader
                title="Sector peers"
                hint={rankSector === "Other" ? "More tokens in Other" : `Other ${rankSector} tokens`}
              />
              {contextPending ? (
                <p className="mt-2 text-[10.5px] leading-snug text-dim" aria-busy="true">
                  Loading sector peers…
                </p>
              ) : context === null ? (
                <div className="mt-2 flex items-center justify-between gap-2">
                  <p className="text-[10.5px] leading-snug text-dim">Sector peers could not be loaded right now.</p>
                  <Button size="sm" variant="secondary" onClick={sharedList.retry}>
                    Try again
                  </Button>
                </div>
              ) : null}
              <ul className="mt-2 divide-y divide-line/60">
                {peers
                  .filter((peer) => peer.id !== token.id)
                  .slice(0, 5)
                  .map((peer) => (
                    <li key={peer.id}>
                      <Link
                        href={`/token/${peer.slug}`}
                        className="flex items-center gap-2 py-1.5 hover:opacity-85 pointer-coarse:min-h-9"
                      >
                        <TokenMark symbol={peer.symbol} accent={peer.accent} image={peer.image} size={18} />
                        <span className="text-[10.5px] text-ink">{peer.symbol}</span>
                        <span className="num ml-auto font-mono text-[10px] text-dim">
                          {orDash(peer.metrics.price, (price) => formatPrice(price, preferences.currency))}
                        </span>
                        <span
                          className={cn(
                            "num w-12 text-right font-mono text-[10px]",
                            changeTone(peer.metrics.change24h),
                          )}
                        >
                          {orDash(peer.metrics.change24h, (change) => formatPct(change))}
                        </span>
                      </Link>
                    </li>
                  ))}
              </ul>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

/** "2024-03-11" — timezone-independent so server and client render the same text. */
function isoDay(value: string | null): string {
  return value ? value.slice(0, 10) : "—";
}

/** Descriptions longer than this get a "Read more" toggle (about three lines of the card on a phone). */
const DESCRIPTION_PREVIEW_CHARS = 160;

/**
 * The token description, clamped to three lines with a "Read more" / "Show less" toggle. The text is a
 * normal paragraph (not inside a <summary>), so screen readers read it as content and the toggle is a
 * short, separate button that reports its state with aria-expanded.
 */
function AboutDescription({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const long = text.length > DESCRIPTION_PREVIEW_CHARS;
  return (
    <div className="mt-2">
      <p id={id} className={cn("text-[11.5px] leading-relaxed text-muted", long && !expanded && "line-clamp-3")}>
        {text}
      </p>
      {long ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
          className="mt-1 text-[10.5px] font-medium text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
        >
          {expanded ? "Show less" : "Read more"}
        </button>
      ) : null}
    </div>
  );
}

function AboutCard({ token, profile, currency }: { token: Token; profile: TokenProfile; currency: Currency }) {
  const facts: Array<{ label: string; value: string }> = [
    { label: "Market cap rank", value: token.marketCapRank ? `#${token.marketCapRank}` : "—" },
    { label: "All-time high", value: orDash(profile.ath, (ath) => formatPrice(ath, currency)) },
    { label: "ATH date", value: isoDay(profile.athDate) },
    { label: "From ATH", value: orDash(profile.athChangePct, (pct) => formatPct(pct)) },
    { label: "All-time low", value: orDash(profile.atl, (atl) => formatPrice(atl, currency)) },
    { label: "ATL date", value: isoDay(profile.atlDate) },
    { label: "Circulating supply", value: orDash(profile.circulatingSupply, (supply) => formatCompact(supply)) },
    { label: "Total supply", value: orDash(profile.totalSupply, (supply) => formatCompact(supply)) },
    { label: "Max supply", value: orDash(profile.maxSupply, (supply) => formatCompact(supply)) },
    { label: "30d change", value: orDash(profile.change30d, (pct) => formatPct(pct)) },
    { label: "1y change", value: orDash(profile.change1y, (pct) => formatPct(pct)) },
    { label: "Genesis", value: isoDay(profile.genesisDate) },
  ];
  // Only facts the source actually reported; on-chain-only tokens have none of these.
  const knownFacts = facts.filter((fact) => fact.value !== "—");
  return (
    <Card>
      <div className="p-3.5">
        <CardHeader
          title={`About ${token.name}`}
          hint={
            profile.linksSource === "dexscreener"
              ? profile.description
                ? "Description from on-chain data · links open in a new tab"
                : "Links open in a new tab"
              : "From the market index · links open in a new tab"
          }
        />
        {profile.description ? (
          <AboutDescription text={profile.description} />
        ) : (
          <p className="mt-2 text-[11px] text-dim">No description available.</p>
        )}

        {profile.links.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {profile.links.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex h-7 items-center rounded-lg bg-glass/[0.04] px-2.5 text-[11px] text-ink ring-1 ring-inset ring-line hover:bg-glass/[0.08] pointer-coarse:h-9"
              >
                {link.label} ↗
              </a>
            ))}
          </div>
        ) : null}

        {knownFacts.length > 0 ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
          {knownFacts.map((fact) => (
            <div key={fact.label}>
              <dt className="text-[9px] uppercase tracking-[0.1em] text-dim">{fact.label}</dt>
              <dd className="num font-mono text-[11.5px] text-ink">{fact.value}</dd>
            </div>
          ))}
        </dl>
        ) : null}

        {profile.categories.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1">
            {profile.categories.map((category) => (
              <span key={category} className="rounded-md bg-glass/[0.04] px-1.5 py-0.5 text-[10px] text-muted ring-1 ring-inset ring-line">
                {category}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
