"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/controls";
import { TokenMark, ScorePill, changeTone, trendColor } from "@/components/market/token-mark";
import { Sparkline } from "@/components/ui/sparkline";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useToast } from "@/components/providers/toast-provider";
import { useWatchlist } from "@/components/providers/watchlist-provider";
import { useScoredTokens } from "@/components/providers/use-scored-tokens";
import { averageScore } from "@/lib/score";
import { sumKnown } from "@/lib/selectors";
import { formatCompact, formatDate, formatPct, formatPrice, orDash } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Token } from "@/lib/types";

export function WatchlistClient({ tokens: baseTokens }: { tokens: Token[] }) {
  const tokens = useScoredTokens(baseTokens);
  const { items, remove, updateItem, ready } = useWatchlist();
  const { preferences } = usePreferences();
  const { push } = useToast();
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const byId = new Map(tokens.map((token) => [token.id, token]));
    return items
      .map((item) => ({ item, token: byId.get(item.tokenId) }))
      .filter((row): row is { item: (typeof items)[number]; token: Token } => Boolean(row.token))
      .filter((row) => {
        const term = query.trim().toLowerCase();
        if (!term) return true;
        return `${row.token.symbol} ${row.token.name} ${row.token.sector}`.toLowerCase().includes(term);
      });
  }, [items, tokens, query]);

  const totals = useMemo(() => {
    // Known values only; a missing figure is skipped, not counted as 0.
    const cap = sumKnown(rows.map((row) => row.token.metrics.marketCap));
    const liquidity = sumKnown(rows.map((row) => row.token.metrics.liquidity));
    const avg = averageScore(rows.map((row) => row.token));
    return { cap, liquidity, avg };
  }, [rows]);

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Watchlist"
        title="The shortlist you actually track"
        description="Stars and notes persist in this browser. Set price thresholds here; they are saved here but not delivered until alerts get a backend (phase 6)."
        actions={
          <>
            <Badge tone="outline" size="sm" mono>
              {items.length} saved
            </Badge>
            <Link
              href="/scanner"
              className="inline-flex h-8 items-center rounded-lg bg-lime px-3 text-[11.5px] font-semibold text-[#0a1206] hover:brightness-105"
            >
              Find more
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {[
          { label: "Tracked tokens", value: String(rows.length) },
          { label: "Combined market cap", value: orDash(totals.cap, (cap) => `$${formatCompact(cap)}`) },
          { label: "Combined liquidity", value: orDash(totals.liquidity, (liquidity) => `$${formatCompact(liquidity)}`) },
          { label: "Average score", value: totals.avg !== null ? totals.avg.toFixed(1) : "—" },
        ].map((item) => (
          <Card key={item.label} className="p-3.5">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">{item.label}</p>
            <p className="num mt-1 text-[19px] font-semibold leading-none text-ink">{item.value}</p>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3.5">
          <CardHeader title="Saved tokens" hint="Notes and thresholds save automatically" />
          <div className="w-full sm:w-56">
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter watchlist…"
              aria-label="Filter watchlist"
            />
          </div>
        </div>

        {!ready ? (
          <div className="space-y-2 p-3.5">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-14 animate-pulse rounded-lg bg-white/[0.03]" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <p className="text-[12.5px] text-muted">
              {items.length === 0 ? "Nothing saved yet." : "No saved tokens match that filter."}
            </p>
            <p className="text-[10.5px] text-dim">Use the star on any token row to add it here.</p>
            <Link
              href="/explorer"
              className="mt-1 inline-flex h-8 items-center rounded-lg bg-white/[0.05] px-3 text-[11.5px] text-ink ring-1 ring-inset ring-line-strong hover:bg-white/[0.08]"
            >
              Open token explorer
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-line/60">
            {rows.map(({ item, token }) => {
              // Without a price there is nothing to compare, so no threshold counts as hit.
              const price = token.metrics.price;
              const aboveHit = item.alertAbove !== null && price !== null && price >= item.alertAbove;
              const belowHit = item.alertBelow !== null && price !== null && price <= item.alertBelow;
              return (
                <li key={token.id} className="p-3.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link href={`/token/${token.slug}`} className="flex min-w-0 items-center gap-2.5">
                      <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={30} />
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-ink">{token.symbol}</span>
                        <span className="block truncate text-[10px] text-dim">{token.name}</span>
                      </span>
                    </Link>

                    <span className="num shrink-0 font-mono text-[12px] text-ink">
                      {orDash(token.metrics.price, (price) => formatPrice(price, preferences.currency))}
                    </span>
                    <span
                      className={cn(
                        "num shrink-0 font-mono text-[11px]",
                        changeTone(token.metrics.change24h),
                      )}
                    >
                      {orDash(token.metrics.change24h, (change) => formatPct(change))}
                    </span>
                    <span className="hidden sm:block">
                      <Sparkline
                        data={token.sparkline}
                        width={64}
                        height={22}
                        color={trendColor(token.metrics.change7d ?? token.metrics.change24h)}
                        fill={false}
                      />
                    </span>
                    <ScorePill score={token.score.total} grade={token.score.grade} />

                    <div className="ml-auto flex items-center gap-1.5">
                      <label className="flex items-center gap-1">
                        <span className="text-[9px] uppercase tracking-[0.08em] text-dim">↑</span>
                        <input
                          type="number"
                          step="any"
                          value={item.alertAbove ?? ""}
                          onChange={(event) =>
                            updateItem(token.id, {
                              alertAbove: event.target.value === "" ? null : Number(event.target.value),
                            })
                          }
                          placeholder="above"
                          aria-label={`Alert above price for ${token.symbol}`}
                          className="num h-6 w-16 rounded-md bg-white/[0.04] px-1.5 font-mono text-[10px] text-ink outline-none ring-1 ring-inset ring-line focus:ring-lime/40 pointer-coarse:h-9 pointer-coarse:w-[4.5rem] pointer-coarse:text-[11px]"
                        />
                      </label>
                      <label className="flex items-center gap-1">
                        <span className="text-[9px] uppercase tracking-[0.08em] text-dim">↓</span>
                        <input
                          type="number"
                          step="any"
                          value={item.alertBelow ?? ""}
                          onChange={(event) =>
                            updateItem(token.id, {
                              alertBelow: event.target.value === "" ? null : Number(event.target.value),
                            })
                          }
                          placeholder="below"
                          aria-label={`Alert below price for ${token.symbol}`}
                          className="num h-6 w-16 rounded-md bg-white/[0.04] px-1.5 font-mono text-[10px] text-ink outline-none ring-1 ring-inset ring-line focus:ring-lime/40 pointer-coarse:h-9 pointer-coarse:w-[4.5rem] pointer-coarse:text-[11px]"
                        />
                      </label>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          remove(token.id);
                          push({
                            title: `Removed ${token.symbol}`,
                            description: "You can re-add it from any token row.",
                            tone: "info",
                          });
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      value={item.note}
                      onChange={(event) => updateItem(token.id, { note: event.target.value })}
                      placeholder="Add a note — why are you watching this?"
                      aria-label={`Note for ${token.symbol}`}
                      className="h-7 min-w-0 flex-1 rounded-md bg-white/[0.03] px-2 text-[10.5px] text-ink outline-none ring-1 ring-inset ring-line placeholder:text-dim focus:ring-lime/35 pointer-coarse:h-10 pointer-coarse:text-[11.5px]"
                    />
                    <span className="font-mono text-[9px] text-dim">added {formatDate(item.addedAt)}</span>
                    {aboveHit ? (
                      <Badge tone="lime" size="xs" mono>
                        above threshold
                      </Badge>
                    ) : null}
                    {belowHit ? (
                      <Badge tone="rose" size="xs" mono>
                        below threshold
                      </Badge>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
