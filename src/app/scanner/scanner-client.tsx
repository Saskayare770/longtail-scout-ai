"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch, RangeInput, Select } from "@/components/ui/controls";
import { TokenMark, ScorePill, factorColor, gradeHint, changeTone, trendColor } from "@/components/market/token-mark";
import { WatchStar } from "@/components/market/watch-star";
import { IssuerChip, MintLine, SharedSymbolBadge } from "@/components/market/token-identity";
import { symbolCounts, symbolKey, tokenizedAsset } from "@/lib/identity";
import { Sparkline } from "@/components/ui/sparkline";
import { Meter } from "@/components/ui/meter";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useToast } from "@/components/providers/toast-provider";
import {
  formatAge,
  formatCompactInt,
  formatInt,
  formatMoneyCompact,
  formatPct,
  formatPrice,
  formatScanTime,
  orDash,
} from "@/lib/format";
import { useScoredTokens } from "@/components/providers/use-scored-tokens";
import { useTokenList } from "@/components/providers/token-list";
import { filterLongtail, sectorsIn, unverifiedChecks } from "@/lib/selectors";
import { FACTOR_META } from "@/lib/score";
import { cn, compareNullable } from "@/lib/utils";
import type { DataSourceId, ListToken, Sector } from "@/lib/types";
import type { ListSummary } from "@/lib/data/list-seed";

const NO_TOKENS: ListToken[] = [];
/** Shown where a figure waits for the full list (never "—", which means the value is unknown). */
const PENDING = "…";

type SortMode = "score" | "change24h" | "liquidity" | "ageDays";

const PAGE_STEP = 100;

const SORT_OPTIONS = [
  { value: "score", label: "Best score" },
  // Sorts by 24h change descending, so it ranks gains, not moves in either direction.
  { value: "change24h", label: "Biggest gain" },
  { value: "liquidity", label: "Deepest pool" },
  // Unknown ages sort last, so only tokens with a known age are actually ranked.
  { value: "ageDays", label: "Oldest first" },
];

/** Below Tailwind's xl breakpoint the inspector sits under the list instead of beside it. */
const STACKED_LAYOUT_QUERY = "(max-width: 1279.98px)";

function pluralTokens(count: number): string {
  return `${formatInt(count)} token${count === 1 ? "" : "s"}`;
}

export function ScannerClient({ source, summary }: { source: DataSourceId; summary: ListSummary }) {
  // Every result depends on the saved filters and score weights, so the page waits for the full list
  // (loaded once and shared with the Overview and Explorer) instead of carrying it in its HTML.
  const list = useTokenList(source);
  const loading = list.tokens === null;
  const tokens = useScoredTokens(list.tokens ?? NO_TOKENS);
  const sharedSymbols = useMemo(() => symbolCounts(tokens), [tokens]);
  const sectors = useMemo(() => (loading ? summary.sectors : sectorsIn(tokens)), [loading, summary.sectors, tokens]);
  const total = loading ? summary.total : tokens.length;
  const { preferences, updateSection } = usePreferences();
  const { push } = useToast();
  const [sort, setSort] = useState<SortMode>("score");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Long result lists render in steps to stay fast with 3,000+ tokens.
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

  const filters = preferences.scanner;

  const results = useMemo(() => {
    const base = filterLongtail(tokens, filters);
    const sorted = [...base].sort((a, b) => {
      // Missing values sort last.
      if (sort === "score") return compareNullable(a.score.total, b.score.total);
      if (sort === "change24h") return compareNullable(a.metrics.change24h, b.metrics.change24h);
      if (sort === "liquidity") return compareNullable(a.metrics.liquidity, b.metrics.liquidity);
      return compareNullable(a.metrics.ageDays, b.metrics.ageDays);
    });
    return sorted;
  }, [tokens, filters, sort]);

  const selected = results.find((token) => token.id === selectedId) ?? results[0] ?? null;
  const unverifiedCount = useMemo(
    () => results.filter((token) => unverifiedChecks(token, filters).length > 0).length,
    [results, filters],
  );

  // Live coins often lack age or holder data, so say how much of the list a slider can actually judge.
  const coverage = useMemo(() => {
    const ageKnown = tokens.filter((token) => token.metrics.ageDays !== null).length;
    const holdersKnown = tokens.filter((token) => token.metrics.holders !== null).length;
    // Tokens that pass today only because a checked value is missing; "Require verified data" drops them.
    const lenient = filterLongtail(tokens, { ...filters, requireVerified: false }).length;
    const strict = filterLongtail(tokens, { ...filters, requireVerified: true }).length;
    return { ageKnown, holdersKnown, unverifiable: lenient - strict };
  }, [tokens, filters]);

  const inspectorRef = useRef<HTMLDivElement>(null);
  const inspect = (tokenId: string) => {
    setSelectedId(tokenId);
    // Stacked layout: the inspector is below a long list, so bring it into view.
    if (typeof window === "undefined" || !window.matchMedia(STACKED_LAYOUT_QUERY).matches) return;
    const reduceMotion =
      preferences.reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.requestAnimationFrame(() => {
      inspectorRef.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    });
  };

  const toggleSector = (sector: Sector) => {
    const next = filters.sectors.includes(sector)
      ? filters.sectors.filter((item) => item !== sector)
      : [...filters.sectors, sector];
    updateSection("scanner", { sectors: next });
  };

  const reset = () => {
    updateSection("scanner", {
      minLiquidity: 150_000,
      maxAgeDays: 400,
      minHolders: 2_000,
      minScore: 45,
      sectors: [],
      includeHighRisk: false,
      requireVerified: false,
    });
    push({ title: "Scanner defaults restored", tone: "info" });
  };

  const longtailPool = tokens.filter((token) => token.tier === "longtail");

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Longtail scanner"
        title="Filter the tail before the market finds it"
        description="These filters persist to your settings, so the scanner opens exactly how you left it. Combine pool depth, holder spread and the Longtail Score to surface setups with real exit liquidity."
        actions={
          <>
            <Badge tone="mint" size="sm" mono>
              <ToneDot tone="mint" pulse />
              {loading ? `${PENDING} matches` : `${results.length} matches`}
            </Badge>
            <Button size="sm" variant="ghost" onClick={reset}>
              Reset filters
            </Button>
          </>
        }
      />

      <div className="grid gap-2.5 xl:grid-cols-[280px_minmax(0,1fr)]">
        <Card className="h-fit xl:sticky xl:top-[4.5rem]">
          <div className="border-b border-line p-3.5">
            <CardHeader title="Filter set" hint="Saved automatically to preferences" />
          </div>

          <div className="space-y-3.5 p-3.5">
            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] font-medium text-ink">Min liquidity</span>
                <span className="num font-mono text-[10.5px] text-accent">
                  {formatMoneyCompact(filters.minLiquidity, preferences.currency)}
                </span>
              </div>
              <div className="mt-1.5">
                <RangeInput
                  ariaLabel="Minimum liquidity"
                  min={50_000}
                  max={2_000_000}
                  step={50_000}
                  value={filters.minLiquidity}
                  onChange={(value) => updateSection("scanner", { minLiquidity: value })}
                />
              </div>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                {/* metrics.ageDays: since the first market price (coins) or the main pool opening (DEX-only tokens). */}
                <span className="text-[11px] font-medium text-ink" title="Token age: days since the first market price; for tokens only traded on a DEX, since their main pool opened">Max age</span>
                <span className="num font-mono text-[10.5px] text-accent">{filters.maxAgeDays}d</span>
              </div>
              <div className="mt-1.5">
                <RangeInput
                  ariaLabel="Maximum token age in days"
                  min={30}
                  max={1_500}
                  step={30}
                  value={filters.maxAgeDays}
                  onChange={(value) => updateSection("scanner", { maxAgeDays: value })}
                  accent="var(--color-cyan)"
                />
              </div>
              <p className="num mt-1 text-[9.5px] text-dim">
                age known for {loading ? PENDING : formatInt(coverage.ageKnown)} of {pluralTokens(total)}
              </p>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] font-medium text-ink">Min holders</span>
                <span className="num font-mono text-[10.5px] text-accent">{formatCompactInt(filters.minHolders)}</span>
              </div>
              <div className="mt-1.5">
                <RangeInput
                  ariaLabel="Minimum holders"
                  min={500}
                  max={50_000}
                  step={500}
                  value={filters.minHolders}
                  onChange={(value) => updateSection("scanner", { minHolders: value })}
                  accent="var(--color-mint)"
                />
              </div>
              <p className="num mt-1 text-[9.5px] text-dim">
                holders known for {loading ? PENDING : formatInt(coverage.holdersKnown)} of {pluralTokens(total)}
              </p>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] font-medium text-ink">Min score</span>
                <span className="num font-mono text-[10.5px] text-accent">{filters.minScore}</span>
              </div>
              <div className="mt-1.5">
                <RangeInput
                  ariaLabel="Minimum longtail score"
                  min={0}
                  max={90}
                  step={5}
                  value={filters.minScore}
                  onChange={(value) => updateSection("scanner", { minScore: value })}
                  accent="var(--color-violet)"
                />
              </div>
            </div>

            <div className="border-t border-line pt-3">
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-dim">Sectors</p>
              <div className="flex flex-wrap gap-1">
                {sectors.map((sector) => {
                  const active = filters.sectors.includes(sector);
                  return (
                    <button
                      key={sector}
                      type="button"
                      onClick={() => toggleSector(sector)}
                      aria-pressed={active}
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[10px] ring-1 ring-inset transition-colors",
                        "pointer-coarse:min-h-8 pointer-coarse:px-2.5 pointer-coarse:text-[11px]",
                        active
                          ? "bg-accent/12 text-accent ring-accent/30"
                          : "bg-glass/[0.03] text-dim ring-line hover:text-muted",
                      )}
                    >
                      {sector}
                    </button>
                  );
                })}
              </div>
              {filters.sectors.length > 0 ? (
                <button
                  type="button"
                  onClick={() => updateSection("scanner", { sectors: [] })}
                  className="mt-1.5 text-[10px] text-dim hover:text-muted pointer-coarse:inline-flex pointer-coarse:min-h-8 pointer-coarse:items-center"
                >
                  Clear sector filter
                </button>
              ) : null}
            </div>

            <div className="border-t border-line pt-1">
              <Switch
                checked={filters.includeHighRisk}
                onChange={(value) => updateSection("scanner", { includeHighRisk: value })}
                label="Include high risk"
                description="Shows tokens with 3 or more confirmed safety flags."
              />
              <Switch
                checked={filters.requireVerified}
                onChange={(value) => updateSection("scanner", { requireVerified: value })}
                label="Require verified data"
                description={`Hide tokens whose liquidity, age or holder count is missing. Off: they stay listed and are counted as unverified. ${
                  loading
                    ? ""
                    : coverage.unverifiable === 0
                    ? "With the current filters this removes no tokens."
                    : filters.requireVerified
                      ? `With the current filters this removes ${pluralTokens(coverage.unverifiable)}.`
                      : `With the current filters this would remove ${pluralTokens(coverage.unverifiable)}.`
                }`}
              />
            </div>
          </div>

          <div className="border-t border-line bg-surface/40 px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[10px] text-dim">
              <span>Pool covered</span>
              <span className="num font-mono text-muted">
                {loading
                  ? PENDING
                  : longtailPool.filter(
                      (token) => filterLongtail([token], filters).length > 0 && unverifiedChecks(token, filters).length === 0,
                    ).length}
                /
                {loading ? PENDING : longtailPool.length} long tail
              </span>
            </div>
          </div>
        </Card>

        <div className="flex min-w-0 flex-col gap-2.5">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted">
                  {loading ? `Loading all ${pluralTokens(summary.total)}…` : `${results.length} candidates`}
                </span>
                {unverifiedCount > 0 ? (
                  <span
                    className="text-[11px] text-amber"
                    title="Missing liquidity, age or holder data, so these were not checked against those thresholds"
                  >
                    · {unverifiedCount} unverified
                  </span>
                ) : null}
                <span className="text-dim">·</span>
                <span className="text-[11px] text-dim">click a row to inspect</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-dim">sort</span>
                <Select
                  ariaLabel="Sort results"
                  value={sort}
                  onChange={(value) => setSort(value as SortMode)}
                  options={SORT_OPTIONS}
                  className="w-[8.5rem]"
                />
              </div>
            </div>

            {loading && list.failed ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <p className="text-[12.5px] text-muted">The token list could not be loaded right now.</p>
                <p className="text-[10.5px] text-dim">Your filters are saved. Try again in a moment.</p>
                <Button size="sm" variant="secondary" onClick={list.retry}>
                  Try again
                </Button>
              </div>
            ) : loading ? (
              <div className="space-y-2 p-3.5" aria-busy="true" aria-label="Loading tokens">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="h-14 animate-pulse rounded-lg bg-glass/[0.03]" />
                ))}
              </div>
            ) : results.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <p className="text-[12.5px] text-muted">No tokens pass this filter set.</p>
                <p className="text-[10.5px] text-dim">Lower the score floor or raise the max age.</p>
                <Button size="sm" variant="secondary" onClick={reset}>
                  Reset to defaults
                </Button>
              </div>
            ) : (
              <ul className="divide-y divide-line/60">
                {results.slice(0, visibleCount).map((token) => {
                  const active = selected?.id === token.id;
                  const asset = tokenizedAsset(token.name);
                  return (
                    <li
                      key={token.id}
                      className={cn(
                        "flex w-full items-center transition-colors",
                        active ? "bg-accent/[0.045]" : "hover:bg-glass/[0.025]",
                      )}
                    >
                      {/* No aria-label: the row's visible text (symbol, price, change, score) is its accessible name. */}
                      <button
                        type="button"
                        onClick={() => inspect(token.id)}
                        aria-pressed={active}
                        className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-3.5 pr-1 text-left"
                      >
                        <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={24} />
                        <span className="min-w-0 w-[7rem] shrink-0">
                          <span className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[12px] font-medium text-ink">{token.symbol}</span>
                            <SharedSymbolBadge symbol={token.symbol} count={sharedSymbols.get(symbolKey(token.symbol))} />
                          </span>
                          {asset ? (
                            <span className="flex min-w-0 items-center gap-1">
                              <span className="truncate text-[9.5px] text-dim">{asset.underlying}</span>
                              <IssuerChip asset={asset} />
                            </span>
                          ) : (
                            <span className="block truncate text-[9.5px] text-dim">{token.sector}</span>
                          )}
                        </span>
                        <span className="num hidden w-16 shrink-0 font-mono text-[11px] text-muted sm:block">
                          {orDash(token.metrics.price, (price) => formatPrice(price, preferences.currency))}
                        </span>
                        <span className="hidden lg:block">
                          <Sparkline
                            data={token.sparkline}
                            width={56}
                            height={20}
                            color={trendColor(token.metrics.change7d ?? token.metrics.change24h)}
                            fill={false}
                          />
                        </span>
                        <span
                          className={cn(
                            "num w-14 shrink-0 text-right font-mono text-[11px]",
                            changeTone(token.metrics.change24h),
                          )}
                        >
                          {orDash(token.metrics.change24h, (change) => formatPct(change))}
                        </span>
                        <span className="hidden text-right md:block">
                          <span className="num block font-mono text-[10.5px] text-muted">
                            {orDash(token.metrics.liquidity, (liquidity) => formatMoneyCompact(liquidity, preferences.currency))}
                          </span>
                          <span className="block text-[9.5px] text-dim">liquidity</span>
                        </span>
                        <span className="hidden text-right sm:block">
                          <span className="num block font-mono text-[10.5px] text-muted">
                            {orDash(token.metrics.ageDays, formatAge)}
                          </span>
                          <span className="block text-[9.5px] text-dim">age</span>
                        </span>
                        <span className="ml-auto flex shrink-0 items-center gap-1.5">
                          <ScorePill score={token.score.total} grade={token.score.grade} />
                        </span>
                      </button>
                      {/* Its own button beside the row (a button cannot sit inside the row button); phones show the icon only. */}
                      <MintLine
                        token={{ mint: token.mint, coingeckoId: token.coingeckoId, source: token.source }}
                        symbol={token.symbol}
                        textOnPhone={false}
                        className="max-w-[8.5rem] shrink-0 pr-1"
                      />
                      <span className="shrink-0 pr-2.5">
                        <WatchStar tokenId={token.id} symbol={token.symbol} name={token.name} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {results.length > visibleCount ? (
              <div className="border-t border-line px-3.5 py-2.5 text-center">
                <Button size="sm" variant="ghost" onClick={() => setVisibleCount((count) => count + PAGE_STEP)}>
                  Show {Math.min(PAGE_STEP, results.length - visibleCount)} more of {results.length - visibleCount}
                </Button>
              </div>
            ) : null}
          </Card>

          {selected ? (
            // scroll-mt keeps the inspector clear of the sticky app header when scrolled into view.
            <div ref={inspectorRef} className="scroll-mt-20">
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-2 p-3.5 pb-2">
                  <div className="flex items-center gap-2.5">
                    <TokenMark symbol={selected.symbol} accent={selected.accent} image={selected.image} size={32} />
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14px] font-semibold text-ink">{selected.symbol}</h3>
                        <Badge tone="outline" size="xs">
                          {selected.sector}
                        </Badge>
                        <Badge tone={selected.risk === "low" ? "mint" : selected.risk === "medium" ? "amber" : "rose"} size="xs">
                          {selected.risk} risk
                        </Badge>
                      </div>
                      <p className="mt-0.5 max-w-md text-[10.5px] leading-relaxed text-muted">{selected.description}</p>
                      <MintLine
                        variant="full"
                        token={{ mint: selected.mint, coingeckoId: selected.coingeckoId, source: selected.source }}
                        symbol={selected.symbol}
                        className="mt-1.5 max-w-md"
                      />
                    </div>
                  </div>
                  <Link
                    href={`/token/${selected.slug}`}
                    className="inline-flex h-7 items-center rounded-lg bg-glass/[0.05] px-2.5 text-[11px] text-ink ring-1 ring-inset ring-line-strong hover:bg-glass/[0.08] pointer-coarse:h-9 pointer-coarse:px-3.5"
                  >
                    Open profile →
                  </Link>
                </div>

                <div className="grid gap-3 border-t border-line p-3.5 sm:grid-cols-[1fr_1.2fr]">
                  <div>
                    <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">
                      Score · {gradeHint(selected.score.grade)}
                    </p>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="num text-[30px] font-semibold leading-none text-ink">{selected.score.total ?? "—"}</span>
                      <span className="text-[10px] text-dim">/ 100</span>
                      <ScorePill score={selected.score.total} grade={selected.score.grade} size="xs" className="ml-1" />
                    </div>
                    <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">{selected.score.headline}</p>
                    <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[9.5px] text-dim">
                      <span>
                        Liquidity{" "}
                        {orDash(selected.metrics.liquidity, (liquidity) => formatMoneyCompact(liquidity, preferences.currency))}
                      </span>
                      <span>Holders {orDash(selected.metrics.holders, formatCompactInt)}</span>
                      <span>Turnover {orDash(selected.metrics.turnover, (turnover) => `${(turnover * 100).toFixed(1)}%`)}</span>
                      <span>
                        Flags {selected.metrics.safetyFlags}
                        {selected.riskUnknown > 0 ? ` · ${selected.riskUnknown} unchecked` : ""}
                      </span>
                    </div>
                    <p className="mt-2 font-mono text-[9px] text-dim">
                      Scanned {formatScanTime(selected.score.scoredAt)} · {selected.score.coverage}% of model has data
                      {selected.score.stale ? " · stale data" : ""}
                    </p>
                  </div>
                  <div>
                    <p className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">
                      Factor breakdown
                    </p>
                    <div className="space-y-1">
                      {selected.score.factors.map((factor) => (
                        <div
                          key={factor.key}
                          className="flex items-center gap-2"
                          title={`${FACTOR_META[factor.key].hint}\n${factor.reason}`}
                        >
                          <span className="w-[6.5rem] shrink-0 truncate text-[9.5px] text-muted">{factor.label}</span>
                          <Meter value={factor.value ?? 0} color={factorColor(factor.value)} height={4} />
                          <span className="num w-6 text-right font-mono text-[9px] text-dim">{factor.value ?? "n/a"}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </Card>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
