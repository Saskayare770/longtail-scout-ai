"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Sparkline, describeTrend } from "@/components/ui/sparkline";
import { ScorePill } from "@/components/market/token-mark";
import { TokenMark } from "@/components/market/token-mark";
import { WatchStar } from "@/components/market/watch-star";
import { IssuerChip, MintLine, SharedSymbolBadge } from "@/components/market/token-identity";
import { Badge } from "@/components/ui/badge";
import { formatAge, formatCompactInt, formatMoneyCompact, formatPct, formatPrice, orDash } from "@/lib/format";
import { usePreferences } from "@/components/providers/preferences-provider";
import { symbolCounts, symbolKey, tokenizedAsset, tokenMarketCapNote } from "@/lib/identity";
import { cn, compareNullable } from "@/lib/utils";
import type { Token, TokenSummary } from "@/lib/types";

/** A table row: the summary fields, plus the mint and CoinGecko id where the payload carries them (list pages, not the Overview). */
type TableToken = TokenSummary & Partial<Pick<Token, "mint" | "coingeckoId">>;

type SortKey = "score" | "price" | "change24h" | "volume24h" | "liquidity" | "holders" | "marketCap" | "ageDays";
type SortDir = "asc" | "desc";

// Below `sm` only Token, 24h, Score and the star remain, so the table fits a 375px phone without sideways scrolling.
const COLUMNS: Array<{ key: SortKey | "token" | "spark" | "watch"; label: string; title?: string; align?: "right"; hide?: "sm" | "md" | "lg" }> = [
  { key: "token", label: "Token" },
  { key: "price", label: "Price", align: "right", hide: "sm" },
  { key: "change24h", label: "24h", align: "right" },
  { key: "spark", label: "7d trend", hide: "sm" },
  // A column for every sort key, so the active order (Explorer starts on market cap) is visible and can be restored.
  { key: "marketCap", label: "Mkt cap", align: "right", hide: "md" },
  { key: "volume24h", label: "Volume", align: "right", hide: "md" },
  { key: "liquidity", label: "Liquidity", align: "right", hide: "lg" },
  { key: "holders", label: "Holders", title: "Holder count, refreshed about once a day", align: "right", hide: "lg" },
  // metrics.ageDays: days since the first market price (coins), or since the main pool opened (DEX-only tokens).
  { key: "ageDays", label: "Age", title: "Token age: days since the first market price; for tokens only traded on a DEX, since their main pool opened", align: "right", hide: "md" },
  { key: "score", label: "Score", align: "right" },
  { key: "watch", label: "" },
];

function sortValue(token: TokenSummary, key: SortKey): number | null {
  switch (key) {
    case "score":
      return token.score.total;
    case "price":
      return token.metrics.price;
    case "change24h":
      return token.metrics.change24h;
    case "volume24h":
      return token.metrics.volume24h;
    case "liquidity":
      return token.metrics.liquidity;
    case "holders":
      return token.metrics.holders;
    case "marketCap":
      return token.metrics.marketCap;
    case "ageDays":
      return token.metrics.ageDays;
  }
}

/** How the footer names the active sort. */
const SORT_LABEL: Record<SortKey, string> = {
  score: "score",
  price: "price",
  change24h: "24h change",
  volume24h: "volume",
  liquidity: "liquidity",
  holders: "holders",
  marketCap: "market cap",
  ageDays: "age",
};

const DEFAULT_EMPTY_HINT = "Try widening liquidity or lowering the score floor.";

const HIDE_CLASS: Record<NonNullable<(typeof COLUMNS)[number]["hide"]>, string> = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
};

export function TokenTable({
  tokens,
  initialSort = "score",
  pageSize = 12,
  dense,
  emptyMessage = "No tokens match the current filters.",
  emptyHint = DEFAULT_EMPTY_HINT,
  symbolCountsFrom,
  sharedSymbolCounts,
}: {
  tokens: TableToken[];
  /** The full list to count shared symbols in (defaults to `tokens`, which may be filtered). */
  symbolCountsFrom?: ReadonlyArray<{ symbol: string }>;
  /** Counts already made over the full list (a page showing its first screen before the list arrives); wins over `symbolCountsFrom`. */
  sharedSymbolCounts?: ReadonlyMap<string, number>;
  initialSort?: SortKey;
  pageSize?: number;
  dense?: boolean;
  emptyMessage?: string;
  /** What to try when nothing matches; the default suits scanner filters (liquidity, score floor). */
  emptyHint?: string;
}) {
  const { preferences } = usePreferences();
  const [sortKey, setSortKey] = useState<SortKey>(initialSort);
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(0);
  const sharedSymbols = useMemo(
    () => sharedSymbolCounts ?? symbolCounts(symbolCountsFrom ?? tokens),
    [sharedSymbolCounts, symbolCountsFrom, tokens],
  );

  const sorted = useMemo(() => {
    const copy = [...tokens];
    copy.sort((a, b) => {
      // Missing values sort last in both directions.
      return compareNullable(sortValue(a, sortKey), sortValue(b, sortKey), sortDir);
    });
    return copy;
  }, [tokens, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = sorted.slice(currentPage * pageSize, currentPage * pageSize + pageSize);

  const onSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((dir) => (dir === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
    setPage(0);
  };

  if (sorted.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
        <div className="grid size-9 place-items-center rounded-full bg-glass/[0.04] text-dim ring-1 ring-inset ring-line">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M16.5 16.5 21 21" strokeLinecap="round" />
          </svg>
        </div>
        <p className="text-[12.5px] text-muted">{emptyMessage}</p>
        <p className="text-[10.5px] text-dim">{emptyHint}</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col">
      <div className="overflow-x-auto scroll-thin">
        <table className="w-full border-collapse text-left sm:min-w-[560px]">
          <thead>
            <tr className="border-b border-line">
              {COLUMNS.map((column) => {
                const sortable = column.key !== "token" && column.key !== "spark" && column.key !== "watch";
                return (
                  <th
                    key={column.key}
                    scope="col"
                    className={cn(
                      "px-2.5 pb-2 pt-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-dim first:pl-3.5 last:pr-3.5",
                      column.align === "right" && "text-right",
                      column.hide && HIDE_CLASS[column.hide],
                    )}
                    aria-sort={
                      column.key === "token" || column.key === "spark" || column.key === "watch"
                        ? undefined
                        : sortKey === column.key
                          ? sortDir === "asc" ? "ascending" : "descending"
                          : "none"
                    }
                  >
                    {sortable ? (
                      <button
                        type="button"
                        title={column.title}
                        onClick={() => onSort(column.key as SortKey)}
                        className={cn(
                          "inline-flex items-center gap-1 transition-colors hover:text-muted",
                          "pointer-coarse:min-h-9 pointer-coarse:px-1",
                          sortKey === column.key && "text-accent",
                        )}
                      >
                        {column.label}
                        <span className={cn("text-[9px]", sortKey === column.key ? "opacity-100" : "opacity-30")}>
                          {sortKey === column.key && sortDir === "asc" ? "▲" : "▼"}
                        </span>
                      </button>
                    ) : (
                      column.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((token) => {
              const asset = tokenizedAsset(token.name);
              return (
              <tr
                key={token.id}
                className="group border-b border-line/60 transition-colors last:border-0 hover:bg-glass/[0.028]"
              >
                <td className="py-2 pl-3.5 pr-2.5">
                  <Link href={`/token/${token.slug}`} className="flex items-center gap-2 sm:gap-2.5">
                    <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} name={token.name} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="max-w-[5.5rem] truncate text-[12.5px] font-medium text-ink sm:max-w-[9rem]">{token.symbol}</span>
                        <SharedSymbolBadge symbol={token.symbol} count={sharedSymbols.get(symbolKey(token.symbol))} />
                        {!token.verified ? (
                          <svg
                            viewBox="0 0 16 16"
                            className="size-3 shrink-0 text-amber"
                            fill="currentColor"
                            role="img"
                            aria-label={token.source === "mock" ? "Unverified" : "Not listed in the main market index"}
                          >
                            <path d="M8 1.8 14.2 13H1.8z" opacity="0.85" />
                            <path d="M8 6v3.2" stroke="var(--color-panel)" strokeWidth="1.3" strokeLinecap="round" />
                            <circle cx="8" cy="11.2" r="0.7" fill="var(--color-panel)" />
                          </svg>
                        ) : null}
                      </span>
                      {asset ? (
                        <span className="flex max-w-[5.5rem] items-center gap-1 sm:max-w-[9rem]">
                          <span className="truncate text-[10px] text-dim">{asset.underlying}</span>
                          <IssuerChip asset={asset} />
                        </span>
                      ) : (
                        <span className="block max-w-[5.5rem] truncate text-[10px] text-dim sm:max-w-[9rem]">{token.name}</span>
                      )}
                    </span>
                  </Link>
                  {token.mint !== undefined ? (
                    // Outside the link: the copy icon is its own button. Indented under the name (mark 26px + gap).
                    <MintLine token={{ mint: token.mint, coingeckoId: token.coingeckoId, source: token.source }} symbol={token.symbol} className="ml-[34px] max-w-[7.5rem] sm:ml-[36px] sm:max-w-[11rem]" />
                  ) : null}
                </td>
                <td className={cn("num px-2.5 py-2 text-right font-mono text-[11.5px] text-ink", HIDE_CLASS.sm)}>
                  {orDash(token.metrics.price, (price) => formatPrice(price, preferences.currency))}
                </td>
                <td
                  className={cn(
                    "num px-2.5 py-2 text-right font-mono text-[11.5px]",
                    token.metrics.change24h === null ? "text-dim" : token.metrics.change24h >= 0 ? "text-mint" : "text-rose",
                  )}
                >
                  {orDash(token.metrics.change24h, (change) => formatPct(change))}
                </td>
                <td className={cn("px-2.5 py-2", HIDE_CLASS.sm)}>
                  {preferences.showSparklines && token.sparkline ? (
                    // The table has no 7d figure in text, so this sparkline carries a label.
                    <Sparkline
                      data={token.sparkline}
                      width={72}
                      height={22}
                      color={(token.metrics.change7d ?? token.metrics.change24h ?? 0) >= 0 ? "var(--color-mint)" : "var(--color-rose)"}
                      strokeWidth={1.2}
                      label={`7-day trend ${describeTrend(token.sparkline)}`}
                    />
                  ) : preferences.showSparklines ? (
                    <span className="text-[10px] text-dim">—</span>
                  ) : (
                    <span className="text-[10px] text-dim">off</span>
                  )}
                </td>
                <td
                  className={cn("num px-2.5 py-2 text-right font-mono text-[11px] text-muted", HIDE_CLASS.md)}
                  title={asset ? `Token market cap. ${tokenMarketCapNote(asset)}` : undefined}
                >
                  {orDash(token.metrics.marketCap, (cap) => formatMoneyCompact(cap, preferences.currency))}
                  {asset && token.metrics.marketCap !== null ? <span className="ml-0.5 text-dim" aria-label="token market cap">*</span> : null}
                </td>
                <td className={cn("num px-2.5 py-2 text-right font-mono text-[11px] text-muted", HIDE_CLASS.md)}>
                  {orDash(token.metrics.volume24h, (volume) => formatMoneyCompact(volume, preferences.currency))}
                </td>
                <td className={cn("num px-2.5 py-2 text-right font-mono text-[11px] text-muted", HIDE_CLASS.lg)}>
                  {orDash(token.metrics.liquidity, (liquidity) => formatMoneyCompact(liquidity, preferences.currency))}
                </td>
                <td className={cn("num px-2.5 py-2 text-right font-mono text-[11px] text-muted", HIDE_CLASS.lg)}>
                  {orDash(token.metrics.holders, formatCompactInt)}
                </td>
                <td className={cn("num px-2.5 py-2 text-right font-mono text-[11px] text-dim", HIDE_CLASS.md)}>
                  {orDash(token.metrics.ageDays, formatAge)}
                </td>
                <td className="px-2.5 py-2 text-right">
                  <ScorePill score={token.score.total} grade={token.score.grade} />
                </td>
                <td className="py-2 pl-1 pr-3.5">
                  <WatchStar tokenId={token.id} symbol={token.symbol} name={token.name} />
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {visible.some((token) => tokenizedAsset(token.name)) ? (
        <p className="hidden border-t border-line/60 px-3.5 py-1.5 text-[10px] text-dim md:block">
          * Tokenized stocks and funds: the market cap of the tokens one issuer has minted, not the company&apos;s own market value.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3.5 py-2">
        <div className="flex items-center gap-2 text-[10px] text-dim">
          <Badge tone="outline" size="xs" mono>
            {sorted.length} tokens
          </Badge>
          <span className="num">
            page {currentPage + 1}/{pageCount}
          </span>
          {dense ? (
            <span>
              · sorted by {SORT_LABEL[sortKey]}
              {sortDir === "asc" ? ", ascending" : ""}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPage((value) => Math.max(0, value - 1))}
            disabled={currentPage === 0}
            className="h-6 rounded-md px-2 text-[10.5px] text-muted ring-1 ring-inset ring-line transition-colors hover:text-ink disabled:opacity-35 pointer-coarse:h-9 pointer-coarse:px-3"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}
            disabled={currentPage >= pageCount - 1}
            className="h-6 rounded-md px-2 text-[10.5px] text-muted ring-1 ring-inset ring-line transition-colors hover:text-ink disabled:opacity-35 pointer-coarse:h-9 pointer-coarse:px-3"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
