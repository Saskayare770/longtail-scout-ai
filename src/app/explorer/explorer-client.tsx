"use client";

import { useMemo, useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented";
import { TextInput, Select, RangeInput } from "@/components/ui/controls";
import { TokenTable } from "@/components/market/token-table";
import { GradeLegend } from "@/components/market/token-mark";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useScoredTokens } from "@/components/providers/use-scored-tokens";
import { formatMoneyCompact, orDash } from "@/lib/format";
import { averageScore } from "@/lib/score";
import { sectorsIn, sumKnown } from "@/lib/selectors";
import { cn } from "@/lib/utils";
import type { Sector, TokenTier } from "@/lib/types";
import { unpackList, type PackedList } from "@/lib/data/wire";

type TierFilter = "all" | TokenTier;
type RiskFilter = "all" | "low" | "medium" | "high";

const TIER_OPTIONS: Array<{ value: TierFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "major", label: "Majors" },
  { value: "mid", label: "Mid cap" },
  { value: "longtail", label: "Long tail" },
];

const RISK_OPTIONS = [
  { value: "all", label: "Any risk" },
  { value: "low", label: "Low only" },
  { value: "medium", label: "Medium+" },
  { value: "high", label: "High only" },
];

export function ExplorerClient({ packed }: { packed: PackedList }) {
  const baseTokens = useMemo(() => unpackList(packed), [packed]);
  const tokens = useScoredTokens(baseTokens);
  const sectors = useMemo(() => sectorsIn(tokens), [tokens]);
  const { preferences } = usePreferences();
  const currency = preferences.currency;
  const [query, setQuery] = useState("");
  const [tier, setTier] = useState<TierFilter>("all");
  const [risk, setRisk] = useState<RiskFilter>("all");
  const [sector, setSector] = useState<Sector | "all">("all");
  const [minScore, setMinScore] = useState(0);
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return tokens.filter((token) => {
      // Search by symbol, name, tags, CoinGecko id or mint address.
      if (term && !`${token.symbol} ${token.name} ${token.tags.join(" ")} ${token.coingeckoId ?? ""} ${token.mint}`.toLowerCase().includes(term)) {
        return false;
      }
      if (tier !== "all" && token.tier !== tier) return false;
      if (risk === "low" && token.risk !== "low") return false;
      if (risk === "medium" && token.risk === "low") return false;
      if (risk === "high" && token.risk !== "high") return false;
      if (sector !== "all" && token.sector !== sector) return false;
      if (minScore > 0 && (token.score.total === null || token.score.total < minScore)) return false;
      if (verifiedOnly && !token.verified) return false;
      return true;
    });
  }, [tokens, query, tier, risk, sector, minScore, verifiedOnly]);

  const stats = useMemo(() => {
    // Totals of the values that are known; tokens missing a figure are skipped, not counted as 0.
    const cap = sumKnown(filtered.map((token) => token.metrics.marketCap));
    const volume = sumKnown(filtered.map((token) => token.metrics.volume24h));
    const liquidity = sumKnown(filtered.map((token) => token.metrics.liquidity));
    const avgScore = averageScore(filtered);
    return { cap, volume, liquidity, avgScore };
  }, [filtered]);

  const activeFilters =
    (query ? 1 : 0) +
    (tier !== "all" ? 1 : 0) +
    (risk !== "all" ? 1 : 0) +
    (sector !== "all" ? 1 : 0) +
    (minScore > 0 ? 1 : 0) +
    (verifiedOnly ? 1 : 0);

  const clear = () => {
    setQuery("");
    setTier("all");
    setRisk("all");
    setSector("all");
    setMinScore(0);
    setVerifiedOnly(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Token explorer"
        title="Every tracked asset, filterable in one pass"
        description="Sort by score, liquidity or momentum. Filters apply instantly and combine — use the score floor to isolate quality before you look at a single chart."
        actions={
          <>
            {activeFilters > 0 ? (
              <Button size="sm" variant="ghost" onClick={clear}>
                Clear {activeFilters} filter{activeFilters === 1 ? "" : "s"}
              </Button>
            ) : null}
            <Badge tone="outline" size="sm" mono>
              {filtered.length} of {tokens.length} shown
            </Badge>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {[
          { label: "Filtered market cap", value: orDash(stats.cap, (cap) => formatMoneyCompact(cap, currency)) },
          { label: "24h volume", value: orDash(stats.volume, (volume) => formatMoneyCompact(volume, currency)) },
          { label: "Pool liquidity", value: orDash(stats.liquidity, (liquidity) => formatMoneyCompact(liquidity, currency)) },
          { label: "Average score", value: stats.avgScore !== null ? stats.avgScore.toFixed(1) : "—" },
        ].map((item) => (
          <Card key={item.label} className="p-3.5">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">{item.label}</p>
            <p className="num mt-1 text-[19px] font-semibold leading-none text-ink">{item.value}</p>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-col gap-2.5 border-b border-line p-3.5">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <div className="relative min-w-0 flex-1">
              <svg
                viewBox="0 0 24 24"
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-dim"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M16.5 16.5 21 21" strokeLinecap="round" />
              </svg>
              <TextInput
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search symbol, name or tag…"
                className="h-8 pl-8"
                aria-label="Search tokens"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <SegmentedControl options={TIER_OPTIONS} value={tier} onChange={setTier} size="xs" ariaLabel="Market tier" />
              <Select
                ariaLabel="Sector"
                value={sector}
                onChange={(value) => setSector(value as Sector | "all")}
                options={[{ value: "all", label: "All sectors" }, ...sectors.map((item) => ({ value: item, label: item }))]}
                className="w-[7.5rem]"
              />
              <Select
                ariaLabel="Risk level"
                value={risk}
                onChange={(value) => setRisk(value as RiskFilter)}
                options={RISK_OPTIONS}
                className="w-[7rem]"
              />
              <button
                type="button"
                onClick={() => setVerifiedOnly((value) => !value)}
                aria-pressed={verifiedOnly}
                title={
                  tokens.some((token) => token.source !== "mock")
                    ? "Only tokens also listed in the main market index"
                    : "Only verified tokens (simulated)"
                }
                className={cn(
                  "h-8 rounded-lg px-2.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors",
                  verifiedOnly
                    ? "bg-accent/10 text-accent ring-accent/25"
                    : "bg-glass/[0.04] text-muted ring-line hover:text-ink",
                )}
              >
                Verified
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-[13rem] flex-1 items-center gap-2.5">
              <span className="text-[10px] uppercase tracking-[0.1em] text-dim">Score floor</span>
              <RangeInput
                ariaLabel="Minimum longtail score"
                min={0}
                max={90}
                step={5}
                value={minScore}
                onChange={setMinScore}
              />
              <span className="num w-7 text-right font-mono text-[11px] text-ink">{minScore}</span>
            </div>
            <div className="ml-auto">
              <GradeLegend />
            </div>
          </div>
        </div>

        <TokenTable
          tokens={filtered}
          symbolCountsFrom={tokens}
          pageSize={12}
          initialSort="marketCap"
          dense
          emptyMessage="No tokens match those filters."
          emptyHint="Clear the search or loosen the filters."
        />
      </Card>
    </div>
  );
}
