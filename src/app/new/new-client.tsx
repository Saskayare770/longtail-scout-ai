"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, Switch, TextInput } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";
import { ScorePill, TokenMark, changeTone } from "@/components/market/token-mark";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useScoredListings } from "@/components/providers/use-scored-tokens";
import { formatMoneyCompact, formatPct, formatPrice, formatScanTime, orDash, shortAddress } from "@/lib/format";
import type { Currency, ListingSource, NewListing } from "@/lib/types";
import { cn, compareNullable } from "@/lib/utils";

type SourceFilter = "all" | ListingSource;
type SortMode = "newest" | "volume1h" | "liquidity" | "change1h" | "score";

const PAGE_STEP = 50;
const DUST_LIQUIDITY = 1_000;

const SOURCE_META: Record<ListingSource, { label: string; tone: "cyan" | "amber" | "violet" | "mint"; title: string }> = {
  new_pool: { label: "New pool", tone: "mint", title: "A brand-new pool on Solana (CoinGecko on-chain)" },
  profile: { label: "DexScreener profile", tone: "cyan", title: "Recently added a token profile on DexScreener" },
  boosted: { label: "Boosted · paid", tone: "amber", title: "Someone paid DexScreener to promote this token" },
  takeover: { label: "Community takeover", tone: "violet", title: "Listed as a community takeover on DexScreener" },
};

/** "45s", "12m", "3h", "2d" — measured against the feed's own fetch time so SSR and client agree. */
function ageLabel(createdAt: string | null, asOf: string): string {
  if (!createdAt) return "—";
  const seconds = Math.max(0, (Date.parse(asOf) - Date.parse(createdAt)) / 1000);
  if (!Number.isFinite(seconds)) return "—";
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

/** Compact money in the display currency; a missing value stays "—". */
function money(value: number | null, currency: Currency): string {
  return orDash(value, (known) => formatMoneyCompact(known, currency));
}

export function NewListingsClient({
  listings: baseListings,
  live,
  liveAvailable,
}: {
  listings: NewListing[];
  live: boolean;
  liveAvailable: boolean;
}) {
  const { preferences } = usePreferences();
  const currency = preferences.currency;
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  // Scores follow the user's Settings weights, like every other screen.
  const listings = useScoredListings(baseListings);
  const [source, setSource] = useState<SourceFilter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortMode>("newest");
  const [hideDust, setHideDust] = useState(false);
  const [visible, setVisible] = useState(PAGE_STEP);

  const counts = useMemo(() => {
    const result: Record<SourceFilter, number> = { all: listings.length, new_pool: 0, profile: 0, boosted: 0, takeover: 0 };
    for (const listing of listings) for (const item of listing.sources) result[item] += 1;
    return result;
  }, [listings]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    const filtered = listings.filter((listing) => {
      if (source !== "all" && !listing.sources.includes(source)) return false;
      if (hideDust && (listing.liquidity === null || listing.liquidity < DUST_LIQUIDITY)) return false;
      if (term && !`${listing.symbol} ${listing.name} ${listing.address}`.toLowerCase().includes(term)) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sort === "volume1h") return compareNullable(a.volume1h, b.volume1h);
      if (sort === "liquidity") return compareNullable(a.liquidity, b.liquidity);
      if (sort === "change1h") return compareNullable(a.change1h, b.change1h);
      if (sort === "score") return compareNullable(a.score.total, b.score.total);
      return compareNullable(a.createdAt ? Date.parse(a.createdAt) : null, b.createdAt ? Date.parse(b.createdAt) : null);
    });
  }, [listings, source, query, sort, hideDust]);

  const asOf = listings[0]?.dataAsOf ?? null;

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="New on Solana"
        title="Fresh launches, as they happen"
        description="Brand-new Solana pools from CoinGecko's on-chain data, plus tokens that just added a profile, were boosted or taken over by their community on DexScreener. The feed is rebuilt every minute or two; use Refresh to load the latest."
        actions={
          <>
            <Badge tone="outline" size="sm" mono>
              <ToneDot tone={live ? "mint" : "amber"} pulse />
              {live ? `live · ${asOf ? formatScanTime(asOf) : "—"}` : "simulated dataset"}
            </Badge>
            {live ? (
              <Button
                size="xs"
                variant="secondary"
                onClick={() => startRefresh(() => router.refresh())}
                disabled={refreshing}
                aria-busy={refreshing}
              >
                {refreshing ? "Refreshing…" : "Refresh"}
              </Button>
            ) : null}
            <Badge tone="outline" size="sm" mono>
              {listings.length} tokens
            </Badge>
          </>
        }
      />

      <div className="rounded-lg border border-rose/25 bg-rose/[0.06] px-3.5 py-2.5 text-[11px] leading-relaxed text-rose">
        <span className="font-semibold">High risk.</span> Most brand-new tokens and memecoins lose most of their value, and many are
        scams. Security checks (mint/freeze authority, honeypot, holder concentration) are not run in this list — open a token to run
        them. &quot;Boosted&quot; means someone paid DexScreener for promotion, not that the token is safe. Not financial advice.
      </div>

      {!live ? (
        <Card>
          <div className="p-6 text-center">
            <p className="text-[13px] font-medium text-ink">No launch feed on the simulated dataset</p>
            <p className="mx-auto mt-1 max-w-md text-[11.5px] leading-relaxed text-muted">
              {liveAvailable
                ? "Switch to live data in Settings to see new Solana tokens from CoinGecko and DexScreener."
                : "Set COINGECKO_API_KEY on the server to enable live data, including this feed."}
            </p>
            <Link href="/settings" className="mt-3 inline-block text-[11px] text-accent hover:underline">
              Open Settings →
            </Link>
          </div>
        </Card>
      ) : (
        <Card>
          <div className="flex flex-col gap-2.5 border-b border-line p-3.5 lg:flex-row lg:items-center lg:justify-between">
            <SegmentedControl
              options={(["all", "new_pool", "profile", "boosted", "takeover"] as SourceFilter[]).map((value) => ({
                value,
                label: `${value === "all" ? "All" : SOURCE_META[value].label} ${counts[value]}`,
              }))}
              value={source}
              onChange={(value) => {
                setSource(value as SourceFilter);
                setVisible(PAGE_STEP);
              }}
              size="xs"
              ariaLabel="Listing source"
            />
            <div className="flex flex-wrap items-center gap-2">
              <TextInput
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setVisible(PAGE_STEP);
                }}
                placeholder="Symbol, name or mint…"
                aria-label="Search new tokens"
                className="w-[13rem]"
              />
              <Select
                value={sort}
                onChange={(value) => setSort(value as SortMode)}
                options={[
                  { value: "newest", label: "Newest first" },
                  { value: "volume1h", label: "1h volume" },
                  { value: "liquidity", label: "Liquidity" },
                  { value: "change1h", label: "1h change" },
                  { value: "score", label: "Longtail Score" },
                ]}
                ariaLabel="Sort new tokens"
                className="w-[9rem]"
              />
            </div>
          </div>
          <div className="border-b border-line px-3.5">
            <Switch
              checked={hideDust}
              onChange={(value) => {
                setHideDust(value);
                setVisible(PAGE_STEP);
              }}
              label={`Hide tokens under ${formatMoneyCompact(DUST_LIQUIDITY, currency)} liquidity`}
              description="Very thin pools can't be traded without moving the price a lot. Missing liquidity counts as under."
            />
          </div>

          {rows.length === 0 ? (
            <p className="p-6 text-center text-[12px] text-muted">No tokens match these filters.</p>
          ) : (
            <div className="overflow-x-auto scroll-thin">
              <table className="w-full min-w-[920px] text-left">
                <thead>
                  <tr className="border-b border-line text-[9px] uppercase tracking-[0.1em] text-dim">
                    <th className="px-3.5 py-2 font-semibold">Token</th>
                    <th className="px-2 py-2 text-right font-semibold">Age</th>
                    <th className="px-2 py-2 text-right font-semibold">Price</th>
                    <th className="px-2 py-2 text-right font-semibold">5m</th>
                    <th className="px-2 py-2 text-right font-semibold">1h</th>
                    <th className="px-2 py-2 text-right font-semibold">24h</th>
                    <th className="px-2 py-2 text-right font-semibold">Liquidity</th>
                    <th className="px-2 py-2 text-right font-semibold">Mkt cap</th>
                    <th className="px-2 py-2 text-right font-semibold">Vol 1h</th>
                    <th className="px-2 py-2 text-right font-semibold">Buys/sells 1h</th>
                    <th className="px-2 py-2 text-right font-semibold">Score</th>
                    <th className="px-3.5 py-2 text-right font-semibold">Links</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, visible).map((listing) => (
                    <tr key={listing.address} className="border-b border-line/50 last:border-0 hover:bg-glass/[0.02]">
                      <td className="px-3.5 py-2">
                        <Link href={`/token/${listing.address}`} className="flex min-w-0 items-center gap-2.5">
                          <TokenMark symbol={listing.symbol} accent="var(--color-violet)" image={listing.image} size={26} name={listing.name} />
                          <span className="min-w-0">
                            <span className="block max-w-[10rem] truncate text-[12px] font-medium text-ink">{listing.symbol}</span>
                            <span className="block max-w-[10rem] truncate text-[10px] text-dim" title={listing.address}>
                              {listing.name} · {shortAddress(listing.address)}
                            </span>
                          </span>
                        </Link>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {listing.dex ? (
                            <Badge tone="outline" size="xs" mono>
                              {listing.dex}
                            </Badge>
                          ) : null}
                          {listing.sources.map((item) => (
                            <span key={item} title={SOURCE_META[item].title}>
                              <Badge tone={SOURCE_META[item].tone} size="xs">
                                {SOURCE_META[item].label}
                                {item === "boosted" && listing.boostAmount ? ` ×${listing.boostAmount}` : ""}
                              </Badge>
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-muted">{ageLabel(listing.createdAt, listing.dataAsOf)}</td>
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-ink">
                        {orDash(listing.price, (price) => formatPrice(price, currency))}
                      </td>
                      {[listing.change5m, listing.change1h, listing.change24h].map((change, index) => (
                        <td key={index} className={cn("num px-2 py-2 text-right font-mono text-[11px]", changeTone(change))}>
                          {orDash(change, (value) => formatPct(value, { decimals: 1 }))}
                        </td>
                      ))}
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-muted">{money(listing.liquidity, currency)}</td>
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-muted">
                        {listing.marketCap !== null
                          ? money(listing.marketCap, currency)
                          : listing.fdv !== null
                            ? `${money(listing.fdv, currency)} FDV`
                            : "—"}
                      </td>
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-muted">{money(listing.volume1h, currency)}</td>
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-muted">
                        {listing.buys1h === null && listing.sells1h === null ? "—" : `${listing.buys1h ?? "—"}/${listing.sells1h ?? "—"}`}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <ScorePill score={listing.score.total} grade={listing.score.grade} size="xs" />
                      </td>
                      <td className="px-3.5 py-2 text-right">
                        {listing.pairUrl ? (
                          <a
                            href={listing.pairUrl}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="text-[10.5px] text-muted hover:text-accent"
                          >
                            DexScreener ↗
                          </a>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {rows.length > visible ? (
            <div className="border-t border-line px-3.5 py-2.5 text-center">
              <Button size="sm" variant="ghost" onClick={() => setVisible((count) => count + PAGE_STEP)}>
                Show {Math.min(PAGE_STEP, rows.length - visible)} more of {rows.length - visible}
              </Button>
            </div>
          ) : null}
          <p className="border-t border-line px-3.5 py-2 text-[9.5px] text-dim">
            Sources: CoinGecko on-chain new pools · DexScreener token profiles, boosts and community takeovers. Prices, volume and
            trades from DexScreener pairs where available. Ages are measured from pool creation.
          </p>
        </Card>
      )}
    </div>
  );
}
