"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/controls";
import { TokenMark, ScorePill, changeTone, trendColor } from "@/components/market/token-mark";
import { Sparkline } from "@/components/ui/sparkline";
import { IssuerChip, MintLine, SharedSymbolBadge } from "@/components/market/token-identity";
import { useTokenIdentities } from "@/components/layout/palette-tokens";
import { symbolKey, tokenizedAsset } from "@/lib/identity";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useToast } from "@/components/providers/toast-provider";
import { useSessionUser } from "@/components/providers/session-provider";
import { NewAlertsCard } from "@/components/alerts/new-alerts-card";
import { WATCH_NOTE_MAX, useWatchlist } from "@/components/providers/watchlist-provider";
import { useScoredTokens } from "@/components/providers/use-scored-tokens";
import { CURRENCY_SYMBOL, convertFromUsd } from "@/lib/currency";
import { averageScore } from "@/lib/score";
import { sumKnown } from "@/lib/selectors";
import {
  formatDate,
  formatMoneyCompact,
  formatPct,
  formatPlainDecimal,
  formatPrice,
  formatUsdFromCurrency,
  orDash,
  parseDecimalInput,
  shortAddress,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Currency, DataSourceId, OverviewToken, TokenSummary, WatchItem } from "@/lib/types";
import { unpackOverview } from "@/lib/data/wire";
import type { WatchedTokens } from "@/lib/data/watched";

/** Figures for the saved ids that were asked for (`asked`), as the server returned them. */
interface LoadedTokens {
  asked: ReadonlySet<string>;
  tokens: OverviewToken[];
  symbols: ReadonlyMap<string, number>;
}

const NO_TOKENS: OverviewToken[] = [];
const NO_SYMBOLS: ReadonlyMap<string, number> = new Map();

/**
 * The saved tokens' figures, loaded once the stored watchlist is read: only those tokens travel, not
 * the whole list. Asks again when a saved id appears that was not asked for (another device synced
 * one in); removing a token needs no new request.
 */
function useWatchedTokens(source: DataSourceId, ids: readonly string[], ready: boolean) {
  const [loaded, setLoaded] = useState<LoadedTokens | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = ids.join(",");
  const covered = loaded !== null && ids.every((id) => loaded.asked.has(id));

  useEffect(() => {
    if (!ready || ids.length === 0 || covered) return;
    const controller = new AbortController();
    fetch("/api/watchlist/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source, ids }),
      signal: controller.signal,
    })
      .then((response) => (response.ok ? (response.json() as Promise<WatchedTokens>) : Promise.reject(new Error(String(response.status)))))
      .then((body) => {
        setLoaded({ asked: new Set(ids), tokens: unpackOverview(body.packed), symbols: new Map(Object.entries(body.symbols)) });
        setFailedFor(null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedFor(key);
      });
    return () => controller.abort();
  }, [ready, ids, key, covered, source, attempt]);

  const status: "loading" | "ready" | "error" =
    ids.length === 0 || covered ? "ready" : failedFor === key ? "error" : "loading";
  return {
    tokens: loaded?.tokens ?? NO_TOKENS,
    symbols: loaded?.symbols ?? NO_SYMBOLS,
    status,
    retry: () => {
      setFailedFor(null);
      setAttempt((count) => count + 1);
    },
  };
}

/**
 * A stored USD threshold, shown in the display currency as plain decimals
 * ("0.0000021", never "2.1e-6"; a typed "0.09" comes back as "0.09"). USD shows
 * every digit that was typed; another currency shows a conversion at today's
 * rate, where 6 significant digits are plenty ("0.0000000334129", not
 * "0.0000000334128878282").
 */
function thresholdInput(usd: number | null, currency: Currency): string {
  if (usd === null) return "";
  return formatPlainDecimal(convertFromUsd(usd, currency), currency === "USD" ? 12 : 6);
}

/**
 * Input in the display currency → the USD threshold to store: null when cleared
 * or zero (a level of 0 can never fire), undefined when the text is not a number
 * yet, which leaves the stored level as it was.
 */
function thresholdUsd(raw: string, currency: Currency): number | null | undefined {
  if (raw.trim() === "") return null;
  const amount = parseDecimalInput(raw);
  if (amount === null) return undefined;
  return amount > 0 ? formatUsdFromCurrency(amount, currency) : null;
}

// Wide enough for a micro price, also in SOL ("0.0000000334129"); 88px on touch screens
// keeps a 360px phone row on one line. Text with a decimal keyboard instead of
// type="number", whose spinner stepped by 1 and covered the digits.
const THRESHOLD_INPUT_CLASS =
  "num h-6 w-28 rounded-md bg-glass/[0.04] px-1.5 font-mono text-[10px] text-ink outline-none ring-1 ring-inset ring-line focus:ring-accent/40 focus:aria-[invalid=true]:ring-rose/60 pointer-coarse:h-9 pointer-coarse:w-[5.5rem] pointer-coarse:text-[11px]";

/**
 * One alert level, typed in the display currency. Levels are stored, compared
 * and notified in USD, so outside USD the stored USD value is shown under the
 * input (a line below, not beside, so a phone row does not grow wider). While
 * the field is being edited it shows exactly what was typed ("0.0000" on the
 * way to "0.0000021"); on blur it shows the stored level again.
 */
function ThresholdField({
  direction,
  valueUsd,
  currency,
  tokenSymbol,
  onChange,
}: {
  direction: "above" | "below";
  valueUsd: number | null;
  currency: Currency;
  tokenSymbol: string;
  onChange: (valueUsd: number | null) => void;
}) {
  const usdNoteId = useId();
  // The typed text while editing; null shows the stored level.
  const [draft, setDraft] = useState<string | null>(null);
  const showUsd = currency !== "USD" && valueUsd !== null;
  const invalid = draft !== null && thresholdUsd(draft, currency) === undefined;
  return (
    <label className="flex flex-col items-end gap-0.5">
      <span className="flex items-center gap-1">
        <span className="whitespace-nowrap text-[9px] tracking-[0.08em] text-dim">
          {direction === "above" ? "↑" : "↓"} {CURRENCY_SYMBOL[currency]}
        </span>
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={draft ?? thresholdInput(valueUsd, currency)}
          onChange={(event) => {
            setDraft(event.target.value);
            const next = thresholdUsd(event.target.value, currency);
            if (next !== undefined) onChange(next);
          }}
          onBlur={() => setDraft(null)}
          placeholder={direction}
          aria-label={`Alert ${direction} price for ${tokenSymbol}, in ${currency}`}
          aria-describedby={showUsd ? usdNoteId : undefined}
          aria-invalid={invalid || undefined}
          className={THRESHOLD_INPUT_CLASS}
        />
      </span>
      {showUsd ? (
        <span id={usdNoteId} className="num font-mono text-[9px] leading-none text-dim">
          ≈ {formatPrice(valueUsd, "USD")}
          <span className="sr-only"> stored in US dollars; alerts compare and notify in USD</span>
        </span>
      ) : null}
    </label>
  );
}

export function WatchlistClient({ source }: { source: DataSourceId }) {
  const { items, remove, updateItem, ready } = useWatchlist();
  // Sorted and joined first, so typing a note (a new items array) does not start another request.
  const idKey = useMemo(() => [...new Set(items.map((item) => item.tokenId))].sort().join(","), [items]);
  const ids = useMemo(() => (idKey ? idKey.split(",") : []), [idKey]);
  const watched = useWatchedTokens(source, ids, ready);
  const tokens = useScoredTokens(watched.tokens);
  // Counted by the server over every listed token, so a watched token is flagged when another one shares its symbol.
  const sharedSymbols = watched.symbols;
  // The summary payload has no mints; they load after render from the cached command-palette list.
  const identities = useTokenIdentities(source);
  const loading = watched.status === "loading";
  const failed = watched.status === "error";
  const signedIn = useSessionUser() !== null;
  const { preferences } = usePreferences();
  const { push } = useToast();
  const [query, setQuery] = useState("");
  const currency = preferences.currency;
  const filtering = query.trim() !== "";

  const { rows, unresolved, resolvedCount } = useMemo(() => {
    const byId = new Map(tokens.map((token) => [token.id, token]));
    const term = query.trim().toLowerCase();
    const matches = (text: string) => !term || text.toLowerCase().includes(term);
    const resolved: Array<{ item: WatchItem; token: TokenSummary }> = [];
    const missing: WatchItem[] = [];
    for (const item of items) {
      const token = byId.get(item.tokenId);
      if (token) resolved.push({ item, token });
      else missing.push(item);
    }
    return {
      resolvedCount: resolved.length,
      rows: resolved.filter(({ token }) => matches(`${token.symbol} ${token.name} ${token.sector}`)),
      // Saved tokens the current list doesn't include stay visible (and removable) on their own.
      unresolved: missing.filter((item) => matches(`${item.symbol ?? ""} ${item.name ?? ""} ${item.tokenId}`)),
    };
  }, [items, tokens, query]);

  const totals = useMemo(() => {
    // Known values only; a missing figure is skipped, not counted as 0.
    const cap = sumKnown(rows.map((row) => row.token.metrics.marketCap));
    const liquidity = sumKnown(rows.map((row) => row.token.metrics.liquidity));
    const avg = averageScore(rows.map((row) => row.token));
    return { cap, liquidity, avg };
  }, [rows]);

  const emptyMessage =
    items.length === 0
      ? "Nothing saved yet."
      : failed
        ? "Figures for your saved tokens could not be loaded right now."
      : filtering
        ? unresolved.length > 0
          ? "No saved tokens in the current list match that filter."
          : "No saved tokens match that filter."
        : "None of your saved tokens are in the current list.";
  const emptyHint =
    items.length === 0
      ? "Use the star on any token row to add it here."
      : failed
        ? "Your saved tokens, notes and levels are safe. Try again in a moment."
      : filtering
        ? "Clear the filter to see everything you saved."
        : "They are listed under “Not in the current list” below.";

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Watchlist"
        title="The shortlist you actually track"
        description={
          signedIn
            ? "Stars, notes and price levels are saved to your account and appear on every device where you sign in. When a price crosses a level you set, you get an alert on the devices where notifications are on."
            : "Stars, notes and price levels are saved in this browser. Sign in to keep them on every device and get alerts on your phone and laptop when a price crosses a level."
        }
        actions={
          <>
            <Badge tone="outline" size="sm" mono>
              {items.length === resolvedCount || watched.status !== "ready"
                ? `${items.length} saved`
                : `${items.length} saved · ${resolvedCount} in the current list`}
            </Badge>
            <Link
              href="/scanner"
              className="inline-flex h-8 items-center rounded-lg btn-brand px-3 text-[11.5px] font-semibold hover:brightness-105 pointer-coarse:h-9"
            >
              Find more
            </Link>
          </>
        }
      />

      <NewAlertsCard />

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {[
          { label: filtering ? "Matching filter" : "In the current list", value: String(rows.length) },
          { label: "Combined market cap", value: orDash(totals.cap, (cap) => formatMoneyCompact(cap, currency)) },
          {
            label: "Combined liquidity",
            value: orDash(totals.liquidity, (liquidity) => formatMoneyCompact(liquidity, currency)),
          },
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
          <CardHeader
            title="Saved tokens"
            hint={
              currency === "USD"
                ? "Notes and thresholds save automatically · thresholds in USD"
                : `Notes and thresholds save automatically · typed in ${currency}, stored in USD: alerts compare and notify in USD`
            }
          />
          <div className="w-full sm:w-56">
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter watchlist…"
              aria-label="Filter watchlist"
            />
          </div>
        </div>

        {!ready || (loading && rows.length === 0) ? (
          <div className="space-y-2 p-3.5">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-14 animate-pulse rounded-lg bg-glass/[0.03]" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <p className="text-[12.5px] text-muted">{emptyMessage}</p>
            <p className="text-[10.5px] text-dim">{emptyHint}</p>
            {failed ? (
              <Button size="sm" variant="secondary" className="mt-1" onClick={watched.retry}>
                Try again
              </Button>
            ) : filtering ? (
              <Button size="sm" variant="secondary" className="mt-1" onClick={() => setQuery("")}>
                Clear filter
              </Button>
            ) : (
              <Link
                href="/explorer"
                className="mt-1 inline-flex h-8 items-center rounded-lg bg-glass/[0.05] px-3 text-[11.5px] text-ink ring-1 ring-inset ring-line-strong hover:bg-glass/[0.08] pointer-coarse:h-9"
              >
                Open token explorer
              </Link>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-line/60">
            {rows.map(({ item, token }) => {
              // Thresholds and price are both USD here; without a price nothing counts as hit.
              const price = token.metrics.price;
              const aboveHit = item.alertAbove !== null && price !== null && price >= item.alertAbove;
              const belowHit = item.alertBelow !== null && price !== null && price <= item.alertBelow;
              const asset = tokenizedAsset(token.name);
              return (
                <li key={item.tokenId} className="p-3.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="min-w-0">
                      <Link href={`/token/${token.slug}`} className="flex min-w-0 items-center gap-2.5">
                        <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={30} />
                        <span className="min-w-0">
                          <span className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[12.5px] font-medium text-ink">{token.symbol}</span>
                            <SharedSymbolBadge symbol={token.symbol} count={sharedSymbols.get(symbolKey(token.symbol))} />
                          </span>
                          {asset ? (
                            <span className="flex min-w-0 items-center gap-1">
                              <span className="truncate text-[10px] text-dim">{asset.underlying}</span>
                              <IssuerChip asset={asset} />
                            </span>
                          ) : (
                            <span className="block truncate text-[10px] text-dim">{token.name}</span>
                          )}
                        </span>
                      </Link>
                      {/* Outside the link: the copy icon is its own button (indent = mark 30px + gap). */}
                      {identities?.get(token.id) ? (
                        <MintLine token={identities.get(token.id)!} symbol={token.symbol} className="ml-[40px] max-w-[11rem]" />
                      ) : null}
                    </div>

                    <span className="num shrink-0 font-mono text-[12px] text-ink">
                      {orDash(token.metrics.price, (value) => formatPrice(value, currency))}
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

                    {/* Wraps only on the narrowest phones, where Remove moves to its own line. */}
                    <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                      <ThresholdField
                        direction="above"
                        valueUsd={item.alertAbove}
                        currency={currency}
                        tokenSymbol={token.symbol}
                        onChange={(alertAbove) => updateItem(item.tokenId, { alertAbove })}
                      />
                      <ThresholdField
                        direction="below"
                        valueUsd={item.alertBelow}
                        currency={currency}
                        tokenSymbol={token.symbol}
                        onChange={(alertBelow) => updateItem(item.tokenId, { alertBelow })}
                      />
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`Remove ${token.symbol} from watchlist`}
                        onClick={() => {
                          remove(item.tokenId);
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
                      maxLength={WATCH_NOTE_MAX}
                      onChange={(event) => updateItem(item.tokenId, { note: event.target.value.slice(0, WATCH_NOTE_MAX) })}
                      placeholder="Add a note — why are you watching this?"
                      aria-label={`Note for ${token.symbol}`}
                      className="h-7 min-w-0 flex-1 rounded-md bg-glass/[0.03] px-2 text-[10.5px] text-ink outline-none ring-1 ring-inset ring-line placeholder:text-dim focus:ring-accent/35 pointer-coarse:h-10 pointer-coarse:text-[11.5px]"
                    />
                    <span className="font-mono text-[9px] text-dim">added {formatDate(item.addedAt)}</span>
                    {aboveHit ? (
                      <Badge tone="mint" size="xs" mono>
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

      {ready && watched.status === "ready" && unresolved.length > 0 ? (
        <Card>
          <div className="border-b border-line p-3.5">
            <CardHeader
              title="Not in the current list"
              hint="Saved tokens the current dataset doesn't include, so no figures are shown here. Open one to load its page."
            />
          </div>
          <ul className="divide-y divide-line/60">
            {unresolved.map((item) => {
              const label = item.symbol ?? shortAddress(item.tokenId);
              const href = `/token/${encodeURIComponent(item.tokenId)}`;
              return (
                <li key={item.tokenId} className="flex flex-wrap items-center gap-2.5 p-3.5">
                  <Link href={href} className="flex min-w-0 items-center gap-2.5">
                    <TokenMark symbol={item.symbol ?? item.tokenId} accent="var(--color-dim)" size={30} name={item.name} />
                    <span className="min-w-0">
                      <span className="block max-w-[12rem] truncate text-[12.5px] font-medium text-ink">{label}</span>
                      <span className="block max-w-[12rem] truncate font-mono text-[10px] text-dim" title={item.tokenId}>
                        {item.name ? `${item.name} · ${shortAddress(item.tokenId)}` : shortAddress(item.tokenId)}
                      </span>
                    </span>
                  </Link>
                  <p
                    className={cn("min-w-0 flex-1 truncate text-[10.5px]", item.note ? "text-muted" : "text-dim")}
                    title={item.note || undefined}
                  >
                    {item.note || "No note"}
                  </p>
                  <span className="font-mono text-[9px] text-dim">added {formatDate(item.addedAt)}</span>
                  <div className="ml-auto flex items-center gap-1.5">
                    <Link
                      href={href}
                      className="inline-flex min-h-7 items-center rounded-md px-2.5 text-[11px] text-accent hover:bg-glass/[0.05] pointer-coarse:min-h-9 pointer-coarse:px-3"
                    >
                      Open →
                    </Link>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={`Remove ${label} from watchlist`}
                      onClick={() => {
                        remove(item.tokenId);
                        push({ title: `Removed ${label}`, tone: "info" });
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
