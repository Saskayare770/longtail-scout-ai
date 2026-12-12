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
import { MintLine } from "@/components/market/token-identity";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useScoredListings } from "@/components/providers/use-scored-tokens";
import { formatMoneyCompact, formatPct, formatPrice, formatScanTime, orDash } from "@/lib/format";
import type { Currency, ListingSource, NewListing } from "@/lib/types";
import { cn, compareNullable } from "@/lib/utils";

type SourceFilter = "all" | ListingSource;
type SortMode = "newest" | "volume1h" | "liquidity" | "change1h" | "score";

const PAGE_STEP = 50;
const DUST_LIQUIDITY = 1_000;

const SOURCE_META: Record<ListingSource, { label: string; tone: "cyan" | "amber" | "violet" | "mint"; title: string }> = {
  new_pool: { label: "New pool", tone: "mint", title: "A brand-new pool on Solana (on-chain data)" },
  profile: { label: "New profile", tone: "cyan", title: "Recently published a token profile" },
  boosted: { label: "Boosted · paid", tone: "amber", title: "Someone paid to promote this token — not a sign that it is safe" },
  takeover: { label: "Community takeover", tone: "violet", title: "Listed as a community takeover" },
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

/** Market cap, or FDV labelled as such when only that is known (FDV is never shown as market cap). */
function marketCapLabel(listing: NewListing, currency: Currency): string {
  if (listing.marketCap !== null) return money(listing.marketCap, currency);
  if (listing.fdv !== null) return `${money(listing.fdv, currency)} FDV`;
  return "—";
}

/** "buys/sells" over the last hour; "—" for a side that was not reported. */
function tradesLabel(listing: NewListing): string {
  if (listing.buys1h === null && listing.sells1h === null) return "—";
  return `${listing.buys1h ?? "—"}/${listing.sells1h ?? "—"}`;
}

/** DEX and feed-source badges; a paid boost is always labelled as paid. */
function ListingBadges({ listing }: { listing: NewListing }) {
  return (
    <>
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
    </>
  );
}

/** External chart link (DexScreener pair page); opens in a new tab. */
function ChartLink({ listing }: { listing: NewListing }) {
  if (!listing.pairUrl) return null;
  return (
    <a
      href={listing.pairUrl}
      target="_blank"
      rel="noopener noreferrer nofollow"
      aria-label={`${listing.symbol} chart (opens in a new tab)`}
      className="text-[10.5px] text-muted hover:text-accent pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
    >
      Chart ↗
    </a>
  );
}

/** One token as a compact card (below `md`): the same figures as a table row, without sideways scrolling. */
function ListingCard({ listing, currency }: { listing: NewListing; currency: Currency }) {
  // Four columns; the longest label takes two so nothing is cut at 360px.
  const stats: Array<{ label: string; value: string; tone?: string; wide?: boolean }> = [
    { label: "Age", value: ageLabel(listing.createdAt, listing.dataAsOf) },
    { label: "5m", value: orDash(listing.change5m, (value) => formatPct(value, { decimals: 1 })), tone: changeTone(listing.change5m) },
    { label: "24h", value: orDash(listing.change24h, (value) => formatPct(value, { decimals: 1 })), tone: changeTone(listing.change24h) },
    { label: "Liquidity", value: money(listing.liquidity, currency) },
    { label: "Mkt cap", value: marketCapLabel(listing, currency) },
    { label: "Vol 1h", value: money(listing.volume1h, currency) },
    { label: "Buys/sells 1h", value: tradesLabel(listing), wide: true },
  ];
  return (
    <li className="px-3.5 py-2.5">
      <div className="flex items-start gap-2.5">
        <div className="min-w-0 flex-1">
          <Link href={`/token/${listing.address}`} className="flex min-w-0 items-center gap-2.5 pointer-coarse:min-h-9">
            <TokenMark symbol={listing.symbol} accent="var(--color-violet)" image={listing.image} size={26} name={listing.name} />
            <span className="min-w-0">
              <span className="block truncate text-[12px] font-medium text-ink">{listing.symbol}</span>
              <span className="block truncate text-[10px] text-dim">{listing.name}</span>
            </span>
          </Link>
          {/* Outside the link: the copy icon is its own button (indent = mark 26px + gap). */}
          <MintLine token={{ mint: listing.address }} symbol={listing.symbol} className="ml-[36px] max-w-[11rem]" />
        </div>
        <div className="shrink-0 text-right">
          <p className="num font-mono text-[11.5px] text-ink">{orDash(listing.price, (price) => formatPrice(price, currency))}</p>
          <p className={cn("num font-mono text-[10.5px]", changeTone(listing.change1h))}>
            <span className="text-dim">1h </span>
            {orDash(listing.change1h, (value) => formatPct(value, { decimals: 1 }))}
          </p>
        </div>
        <ScorePill score={listing.score.total} grade={listing.score.grade} size="xs" className="mt-0.5 shrink-0" />
      </div>
      <dl className="mt-2 grid grid-cols-4 gap-x-2 gap-y-1.5">
        {stats.map((stat) => (
          <div key={stat.label} className={cn("min-w-0", stat.wide && "col-span-2")}>
            <dt className="truncate text-[9px] uppercase tracking-[0.08em] text-dim">{stat.label}</dt>
            <dd className={cn("num truncate font-mono text-[11px]", stat.tone ?? "text-muted")}>{stat.value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <ListingBadges listing={listing} />
        <span className="ml-auto">
          <ChartLink listing={listing} />
        </span>
      </div>
    </li>
  );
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
        eyebrow="New"
        title="Fresh launches, as they happen"
        description="Brand-new Solana pools from on-chain data, plus tokens that just published a profile, were boosted (paid promotion) or were taken over by their community. The feed is rebuilt every minute or two; use Refresh to load the latest."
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
        them. &quot;Boosted&quot; means someone paid for promotion, not that the token is safe. Not financial advice.
      </div>

      {!live ? (
        <Card>
          <div className="p-6 text-center">
            <p className="text-[13px] font-medium text-ink">No launch feed on the simulated dataset</p>
            <p className="mx-auto mt-1 max-w-md text-[11.5px] leading-relaxed text-muted">
              {liveAvailable
                ? "Use “Switch to live data” at the top of the page to see new Solana tokens."
                : "Live data isn't available on this server, so there is no launch feed to show."}
            </p>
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
              // Five options: on phones they wrap onto a second line instead of squeezing or being cut off.
              className="max-w-full flex-wrap"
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
                className="w-full sm:w-[13rem]"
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
                className="w-full sm:w-[9rem]"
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
            <>
            {/* Phones and small tablets: one compact card per token instead of a 920px table. */}
            <ul className="divide-y divide-line/50 md:hidden">
              {rows.slice(0, visible).map((listing) => (
                <ListingCard key={listing.address} listing={listing} currency={currency} />
              ))}
            </ul>
            <div className="hidden overflow-x-auto scroll-thin md:block">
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
                            <span className="block max-w-[10rem] truncate text-[10px] text-dim">{listing.name}</span>
                          </span>
                        </Link>
                        <MintLine token={{ mint: listing.address }} symbol={listing.symbol} className="ml-[36px] max-w-[11rem]" />
                        <div className="mt-1 flex flex-wrap gap-1">
                          <ListingBadges listing={listing} />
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
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-muted">{marketCapLabel(listing, currency)}</td>
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-muted">{money(listing.volume1h, currency)}</td>
                      <td className="num px-2 py-2 text-right font-mono text-[11px] text-muted">{tradesLabel(listing)}</td>
                      <td className="px-2 py-2 text-right">
                        <ScorePill score={listing.score.total} grade={listing.score.grade} size="xs" />
                      </td>
                      <td className="px-3.5 py-2 text-right">
                        <ChartLink listing={listing} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}

          {rows.length > visible ? (
            <div className="border-t border-line px-3.5 py-2.5 text-center">
              <Button size="sm" variant="ghost" onClick={() => setVisible((count) => count + PAGE_STEP)}>
                Show {Math.min(PAGE_STEP, rows.length - visible)} more of {rows.length - visible}
              </Button>
            </div>
          ) : null}
          <p className="border-t border-line px-3.5 py-2 text-[9.5px] text-dim">
            Sources: on-chain new pools · new token profiles, paid boosts and community takeovers. Prices, volume and trades come
            from each token&apos;s most liquid DEX pair where available. Ages are measured from pool creation.
          </p>
        </Card>
      )}
    </div>
  );
}
