"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";
import { TokenMark, ScorePill, changeTone } from "@/components/market/token-mark";
import { WatchStar } from "@/components/market/watch-star";
import { IssuerChip, MintLine, SharedSymbolBadge } from "@/components/market/token-identity";
import { BubbleField, bubblePct, moveTone } from "@/components/bubbles/bubble-field";
import { renderShareImage, shareOrDownload, xPostUrl } from "@/components/bubbles/share-image";
import { useTopCoins } from "@/components/bubbles/top-coins";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useToast } from "@/components/providers/toast-provider";
import { useScoredTokens } from "@/components/providers/use-scored-tokens";
import { useTokenList } from "@/components/providers/token-list";
import {
  BUBBLE_COUNTS,
  changeFor,
  dataWindow,
  DEFAULT_BUBBLE_OPTIONS,
  pickBubbleTokens,
  sizeValue,
  withTopCoins,
  type BubbleCount,
  type BubbleOptions,
  type BubblePeriod,
  type BubbleSizeBy,
} from "@/lib/bubbles";
import { symbolCounts, symbolKey, tokenizedAsset } from "@/lib/identity";
import { formatClock, formatInt, formatMoneyCompact, formatPct, formatPrice, orDash } from "@/lib/format";
import { sectorsIn } from "@/lib/selectors";
import { cn } from "@/lib/utils";
import type { Currency, DataSourceId, ListToken, ScoreGrade, Sector } from "@/lib/types";

const PERIODS: ReadonlyArray<{ value: BubblePeriod; label: string }> = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
];

const SIZE_OPTIONS: ReadonlyArray<{ value: BubbleSizeBy; label: string }> = [
  { value: "move", label: "Size: price move" },
  { value: "volume", label: "Size: 24h volume" },
  { value: "marketCap", label: "Size: market cap" },
];

const VIEWS = [
  { value: "bubbles", label: "Bubbles" },
  { value: "list", label: "List" },
] as const;

const NO_TOKENS: ListToken[] = [];
const NO_IDS: ReadonlySet<string> = new Set();

/** Phones start with fewer bubbles, so each one is big enough to read and tap. */
const PHONE_QUERY = "(max-width: 639.98px)";
const PHONE_COUNT: BubbleCount = 50;

function subscribePhone(onChange: () => void): () => void {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True on a phone-width screen; false on the server and during hydration, then the real answer. */
function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE_QUERY).matches, () => false);
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** The operating system asks for less motion (false on the server). */
function useSystemReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, () => window.matchMedia(REDUCED_MOTION_QUERY).matches, () => false);
}

function MotionIcon({ paused }: { paused: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="currentColor" aria-hidden>
      {paused ? <path d="M5 3.2v9.6a.6.6 0 0 0 .92.5l7.2-4.8a.6.6 0 0 0 0-1L5.92 2.7A.6.6 0 0 0 5 3.2Z" /> : <path d="M4.5 3h2.2v10H4.5zM9.3 3h2.2v10H9.3z" />}
    </svg>
  );
}

function sizeWords(sizeBy: BubbleSizeBy, period: BubblePeriod): string {
  return sizeBy === "move" ? `size of the ${period} move` : sizeBy === "volume" ? "24h volume" : "market cap";
}

/** A local time, with the day when it is not today ("Dec 13, 09:00 PM"), so yesterday evening never reads as tonight. */
function whenText(iso: string, now: number): string {
  const at = new Date(iso);
  const today = new Date(now);
  const sameDay = at.toDateString() === today.toDateString();
  return sameDay ? formatClock(iso) : `${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${formatClock(iso)}`;
}

/** "data as of 4:35 PM", or "data from 1:36 AM to 4:35 PM" when the drawn tokens were observed more than 10 minutes apart. */
function dataWindowText(window: { oldest: string; newest: string } | null): string | null {
  if (!window) return null;
  const now = Date.now();
  const spread = Date.parse(window.newest) - Date.parse(window.oldest);
  return spread <= 10 * 60_000
    ? `data as of ${whenText(window.newest, now)}`
    : `data from ${whenText(window.oldest, now)} to ${whenText(window.newest, now)}`;
}

function sizeText(token: ListToken, options: BubbleOptions, currency: Currency): string {
  const value = sizeValue(token, options);
  if (value === null) return "—";
  return options.sizeBy === "move" ? formatPct(value, { signed: false }) : formatMoneyCompact(value, currency);
}

/** "BONK, up 5.2% in 24h, 24h volume $120M" — the bubble's accessible name and hover text. */
function describeBubble(token: ListToken, change: number, options: BubbleOptions, currency: Currency, topCoin: boolean): string {
  const tone = moveTone(change);
  const move = tone === "flat" ? `no change in ${options.period}` : `${tone} ${formatPct(Math.abs(change), { signed: false })} in ${options.period}`;
  const size = options.sizeBy === "move" ? "" : `, ${options.sizeBy === "volume" ? "24h volume" : "market cap"} ${sizeText(token, options, currency)}`;
  return `${token.symbol} (${token.name}), ${move}${size}${topCoin ? ", top coin across all chains" : ""}`;
}

export function BubblesClient({ source }: { source: DataSourceId }) {
  const list = useTokenList(source);
  const loading = list.tokens === null;
  const all = list.tokens ?? NO_TOKENS;
  const { preferences } = usePreferences();
  const currency = preferences.currency;
  const { push } = useToast();
  const phone = useIsPhone();
  // Less motion (the app's setting or the operating system's): bubbles do not drift and are not thrown; they can still be dragged.
  const systemReducedMotion = useSystemReducedMotion();
  const reducedMotion = preferences.reducedMotion || systemReducedMotion;
  const [paused, setPaused] = useState(false);
  // The market's largest coins (BTC, ETH, …) join the bubbles with "All sectors" on live data, unless turned off.
  const [topCoinsOn, setTopCoinsOn] = useState(true);
  const [chosen, setChosen] = useState<Omit<BubbleOptions, "count"> & { count: BubbleCount | null }>({ ...DEFAULT_BUBBLE_OPTIONS, count: null });
  // Until the visitor picks a number, phones show PHONE_COUNT bubbles and wider screens the default.
  const options = useMemo<BubbleOptions>(
    () => ({ ...chosen, count: chosen.count ?? (phone ? PHONE_COUNT : DEFAULT_BUBBLE_OPTIONS.count) }),
    [chosen, phone],
  );
  const [view, setView] = useState<(typeof VIEWS)[number]["value"]>("bubbles");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  const simulated = source === "mock";
  const topCoinsShown = !simulated && topCoinsOn && options.sector === "all";
  const top = useTopCoins(topCoinsShown ? source : null);
  const sectors = useMemo(() => sectorsIn(all), [all]);
  const sharedSymbols = useMemo(() => symbolCounts(all), [all]);
  const pick = useMemo(() => pickBubbleTokens(all, options), [all, options]);
  const added = useMemo(
    () => (topCoinsShown && top.coins && !loading ? withTopCoins(pick.tokens, all, top.coins, options) : null),
    [topCoinsShown, top.coins, loading, pick.tokens, all, options],
  );
  const shown = added?.tokens ?? pick.tokens;
  const extraIds = added?.extraIds ?? NO_IDS;
  const topCoinCount = added ? added.tokens.length - pick.tokens.length : 0;
  const sizeOptions = useMemo(() => ({ period: options.period, sizeBy: options.sizeBy }), [options.period, options.sizeBy]);
  // Scores only for the tokens on screen (at most about 1,000), with the user's weights.
  const scored = useScoredTokens(shown);
  const selected = useMemo(() => {
    const index = shown.findIndex((token) => token.id === selectedId);
    return index === -1 ? null : { token: shown[index], score: scored[index].score };
  }, [shown, scored, selectedId]);
  const dataTime = useMemo(() => dataWindowText(dataWindow(shown)), [shown]);
  const movers = useMemo(() => {
    const withChange = shown.map((token) => ({ token, change: changeFor(token, options.period) ?? 0 }));
    const up = withChange.filter((item) => item.change > 0).sort((a, b) => b.change - a.change).slice(0, 3);
    const down = withChange.filter((item) => item.change < 0).sort((a, b) => a.change - b.change).slice(0, 3);
    const rising = withChange.filter((item) => item.change > 0).length;
    return { up, down, rising };
  }, [shown, options.period]);

  const update = (patch: Partial<BubbleOptions>) => setChosen((current) => ({ ...current, ...patch }));
  const sectorOptions = useMemo(
    () => [{ value: "all", label: "All sectors" }, ...sectors.map((sector) => ({ value: sector, label: sector }))],
    [sectors],
  );
  const describe = (token: ListToken, change: number) => describeBubble(token, change, options, currency, extraIds.has(token.id));
  const solanaCount = shown.length - extraIds.size;
  const withTop = extraIds.size > 0 ? ` + ${formatInt(extraIds.size)} top coins from all chains` : "";
  const title = `Solana token bubbles · ${options.period}`;
  const subtitle = `The ${formatInt(solanaCount)} most traded Solana tokens${withTop} · bubble size: ${sizeWords(options.sizeBy, options.period)}${
    dataTime ? ` · ${dataTime}` : ""
  }`;
  const postText = `Solana's ${formatInt(solanaCount)} most traded tokens${extraIds.size > 0 ? " and the top coins" : ""} as bubbles, coloured by their ${
    options.period
  } move${simulated ? " (simulated data)" : ""}.`;

  const onShare = async () => {
    if (sharing || shown.length === 0) return;
    setSharing(true);
    try {
      const blob = await renderShareImage(shown, sizeOptions, { title, subtitle, host: window.location.host, simulated });
      const result = await shareOrDownload(blob, `longtail-bubbles-${options.period}.png`, postText, `${window.location.origin}/bubbles`);
      if (result === "downloaded") {
        push({ title: "Picture saved", description: "Find it in your downloads, ready to post.", tone: "success" });
      }
    } catch {
      push({ title: "The picture could not be made", description: "Try again in a moment.", tone: "warning" });
    } finally {
      setSharing(false);
    }
  };

  const onPostX = () => {
    window.open(xPostUrl(postText, `${window.location.origin}/bubbles`), "_blank", "noopener,noreferrer");
  };

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Market"
        title="Token bubbles"
        description={
          <span className="hidden sm:inline">
            Solana&apos;s most traded tokens, plus the top coins from all chains, at a glance: green bubbles moved up, red moved down. Tap a
            bubble for the token&apos;s details, or drag it anywhere and let go.
          </span>
        }
        actions={
          <>
            {/* Live health (delayed, partial) is in the top bar's badge; only the simulated dataset is labelled here. */}
            {simulated ? (
              <Badge tone="outline" size="sm" mono>
                <ToneDot tone="amber" pulse />
                simulation
              </Badge>
            ) : null}
            <Button size="sm" variant="secondary" onClick={onShare} disabled={loading || sharing || shown.length === 0}>
              {sharing ? "Making picture…" : "Share picture"}
            </Button>
            <Button size="sm" variant="primary" onClick={onPostX} disabled={loading || shown.length === 0}>
              Post on X
            </Button>
          </>
        }
      />

      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <Card className="p-3 sm:p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl options={PERIODS} value={options.period} onChange={(period) => update({ period })} ariaLabel="Period" />
            <Select
              value={options.sizeBy}
              onChange={(value) => update({ sizeBy: value as BubbleSizeBy })}
              options={SIZE_OPTIONS}
              ariaLabel="Bubble size"
              className="w-[10.5rem]"
            />
            <Select
              value={String(options.count)}
              onChange={(value) => update({ count: Number(value) as BubbleCount })}
              options={BUBBLE_COUNTS.map((count) => ({ value: String(count), label: `Top ${count}` }))}
              ariaLabel="Number of tokens"
              className="w-[6.5rem]"
            />
            <Select
              value={options.sector}
              onChange={(value) => update({ sector: value as Sector | "all" })}
              options={loading ? [{ value: "all", label: "All sectors" }] : sectorOptions}
              ariaLabel="Sector"
              className="w-[8.5rem]"
            />
            {!simulated && options.sector === "all" ? (
              <Button
                size="sm"
                variant={topCoinsOn ? "secondary" : "ghost"}
                onClick={() => setTopCoinsOn((value) => !value)}
                aria-pressed={topCoinsOn}
                title="The market's 10 largest coins across all chains (BTC, ETH, BNB, …), stablecoins and wrapped copies left out"
              >
                <span
                  className={cn("size-2.5 rounded-full border border-dashed", topCoinsOn ? "border-accent bg-accent/30" : "border-dim")}
                  aria-hidden
                />
                Top 10 coins
              </Button>
            ) : null}
            <div className="flex items-center gap-2 sm:ml-auto">
              {view === "bubbles" && !reducedMotion ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPaused((value) => !value)}
                  aria-pressed={paused}
                  aria-label={paused ? "Play the motion" : "Pause the motion"}
                >
                  <MotionIcon paused={paused} />
                  <span className="hidden sm:inline">{paused ? "Play" : "Pause"}</span>
                </Button>
              ) : null}
              <SegmentedControl options={VIEWS} value={view} onChange={setView} ariaLabel="View" />
            </div>
          </div>

          <p className="mt-2 text-[10.5px] leading-snug text-dim">
            {loading ? (
              "Loading the token list…"
            ) : (
              <>
                {formatInt(pick.tokens.length)} of {formatInt(pick.eligible)} Solana tokens with at least {formatMoneyCompact(pick.minVolume, "USD")} traded
                in 24h, by volume · stablecoins left out
                {pick.unknown + (added?.unknown ?? 0) > 0
                  ? ` · ${formatInt(pick.unknown + (added?.unknown ?? 0))} left out: ${options.sizeBy === "marketCap" ? "move or market cap" : `${options.period} move`} unknown`
                  : ""}
                {topCoinCount > 0
                  ? ` · + ${formatInt(topCoinCount)} top ${topCoinCount === 1 ? "coin" : "coins"}${extraIds.size > 0 ? ` (${formatInt(extraIds.size)} from other chains, dashed ring)` : ""}`
                  : ""}
                {topCoinsShown && top.failed && !top.coins ? " · the top coins could not be loaded right now" : ""}
                {dataTime ? ` · ${dataTime}` : ""}
              </>
            )}
          </p>

          <div className="mt-2">
            {loading && list.failed ? (
              <div className="flex flex-col items-center gap-2 py-24 text-center">
                <p className="text-[12.5px] text-muted">The token list could not be loaded right now.</p>
                <Button size="sm" variant="secondary" onClick={list.retry}>
                  Try again
                </Button>
              </div>
            ) : loading ? (
              <div className="shimmer h-[420px] w-full rounded-xl sm:h-[520px]" role="status" aria-label="Loading tokens" />
            ) : shown.length === 0 ? (
              <p className="py-24 text-center text-[12.5px] text-muted">No tokens with enough trading in this sector right now.</p>
            ) : view === "bubbles" ? (
              <BubbleField
                tokens={shown}
                options={sizeOptions}
                selectedId={selectedId}
                onSelect={setSelectedId}
                describe={describe}
                drift={!paused && !reducedMotion}
                reduced={reducedMotion}
                markedIds={extraIds}
              />
            ) : (
              <BubbleList tokens={shown} options={options} currency={currency} sharedSymbols={sharedSymbols} extraIds={extraIds} />
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-dim">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-mint/60 ring-1 ring-mint" aria-hidden /> moved up (+)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-rose/60 ring-1 ring-rose" aria-hidden /> moved down (−)
            </span>
            <span>Bubble area: {sizeWords(options.sizeBy, options.period)}. The largest tenth share the biggest size and the smallest get a minimum size, so every number stays readable.</span>
            {extraIds.size > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-full border border-dashed border-accent" aria-hidden /> top coin from another chain (no token page here)
              </span>
            ) : null}
            {view === "bubbles" ? (
              <span>{reducedMotion ? "Drag a bubble to move it." : "Drag a bubble to move it, or flick it to throw it; they bounce off each other."}</span>
            ) : null}
          </div>
        </Card>

        <div className="flex flex-col gap-2.5">
          {selected ? (
            <div className="fixed inset-x-3 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 max-h-[60vh] overflow-auto rounded-2xl shadow-2xl lg:bottom-3 xl:static xl:max-h-none xl:overflow-visible xl:rounded-none xl:shadow-none">
              <SelectedToken
                token={selected.token}
                score={selected.score}
                options={options}
                currency={currency}
                sharedCount={sharedSymbols.get(symbolKey(selected.token.symbol))}
                topCoin={extraIds.has(selected.token.id)}
                onClose={() => setSelectedId(null)}
              />
            </div>
          ) : (
            <Card className="p-3.5">
              <CardHeader title="Pick a bubble" hint="Tap or click a bubble to see the token here, with its mint address and a link to its page." />
            </Card>
          )}
          <Card className="p-3.5">
            <CardHeader
              title={`Biggest moves · ${options.period}`}
              hint={loading ? "…" : `${formatInt(movers.rising)} of ${formatInt(shown.length)} shown moved up`}
            />
            <MoverList title="Up" items={movers.up} loading={loading} onSelect={setSelectedId} />
            <MoverList title="Down" items={movers.down} loading={loading} onSelect={setSelectedId} />
          </Card>
        </div>
      </div>
    </div>
  );
}

function MoverList({
  title,
  items,
  loading,
  onSelect,
}: {
  title: string;
  items: Array<{ token: ListToken; change: number }>;
  loading: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="mt-3">
      <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">{title}</p>
      {loading ? (
        <p className="mt-1 text-[11px] text-dim">…</p>
      ) : items.length === 0 ? (
        <p className="mt-1 text-[11px] text-dim">None among the tokens shown.</p>
      ) : (
        <ul className="mt-1 flex flex-col">
          {items.map(({ token, change }) => (
            <li key={token.id}>
              <button
                type="button"
                onClick={() => onSelect(token.id)}
                className="flex min-h-8 w-full items-center gap-2 rounded-lg px-1.5 text-left hover:bg-glass/[0.05] pointer-coarse:min-h-9"
              >
                <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={20} />
                <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{token.symbol}</span>
                <span className={cn("num font-mono text-[11.5px]", changeTone(change))}>{bubblePct(change)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SelectedToken({
  token,
  score,
  options,
  currency,
  sharedCount,
  topCoin,
  onClose,
}: {
  token: ListToken;
  score: { total: number | null; grade: ScoreGrade | null };
  options: BubbleOptions;
  currency: Currency;
  sharedCount: number | undefined;
  /** A top coin from another chain: no mint, no score, no token page or watchlist here. */
  topCoin: boolean;
  onClose: () => void;
}) {
  const asset = tokenizedAsset(token.name);
  const { metrics } = token;
  const rows: Array<[string, string, string?]> = [
    ["Price", orDash(metrics.price, (price) => formatPrice(price, currency))],
    ["1h", orDash(metrics.change1h, (value) => formatPct(value)), changeTone(metrics.change1h)],
    ["24h", orDash(metrics.change24h, (value) => formatPct(value)), changeTone(metrics.change24h)],
    ["7d", orDash(metrics.change7d, (value) => formatPct(value)), changeTone(metrics.change7d)],
    ["24h volume", orDash(metrics.volume24h, (value) => formatMoneyCompact(value, currency))],
    [asset ? "Token market cap" : "Market cap", orDash(metrics.marketCap, (value) => formatMoneyCompact(value, currency))],
    ...(topCoin ? [] : [["Liquidity", orDash(metrics.liquidity, (value) => formatMoneyCompact(value, currency))] as [string, string]]),
  ];
  return (
    <Card className="p-3.5" aria-live="polite">
      <div className="flex items-start gap-2.5">
        <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={34} name={token.name} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold text-ink">{token.symbol}</span>
            {topCoin ? null : <SharedSymbolBadge symbol={token.symbol} count={sharedCount} />}
            {asset ? <IssuerChip asset={asset} /> : null}
          </div>
          <p className="truncate text-[11px] text-muted">{asset ? asset.underlying : token.name}</p>
          {topCoin ? (
            <p className="mt-0.5 text-[10.5px] text-dim">Top coin across all chains · not a Solana token</p>
          ) : (
            <MintLine token={token} symbol={token.symbol} className="mt-0.5" />
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close token details"
          className="grid size-7 shrink-0 place-items-center rounded-md text-dim hover:bg-glass/[0.05] hover:text-ink pointer-coarse:size-9"
        >
          <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M3 3l6 6M9 3l-6 6" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
        {rows.map(([label, value, tone]) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <dt className="text-[10.5px] text-dim">{label}</dt>
            <dd className={cn("num font-mono text-[11.5px] text-ink", tone)}>{value}</dd>
          </div>
        ))}
        {topCoin ? null : (
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[10.5px] text-dim">Score</dt>
            <dd>
              <ScorePill score={score.total} grade={score.grade} size="xs" />
            </dd>
          </div>
        )}
      </dl>
      <p className="mt-2 text-[10px] text-dim">
        Bubble: {options.period} move {orDash(changeFor(token, options.period), (value) => formatPct(value))}
      </p>
      {topCoin ? (
        <p className="mt-2 text-[10.5px] leading-snug text-dim">
          Shown for comparison. This site follows Solana tokens, so this coin has no token page, mint address or alerts here.
        </p>
      ) : (
      <div className="mt-3 flex items-center gap-2">
        <Link
          href={`/token/${token.slug}`}
          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg btn-brand px-3 text-[12px] font-semibold transition hover:brightness-105 pointer-coarse:h-9"
        >
          Open token page <span aria-hidden>→</span>
        </Link>
        <WatchStar tokenId={token.id} symbol={token.symbol} name={token.name} size="md" />
      </div>
      )}
    </Card>
  );
}

function BubbleList({
  tokens,
  options,
  currency,
  sharedSymbols,
  extraIds,
}: {
  tokens: readonly ListToken[];
  options: BubbleOptions;
  currency: Currency;
  sharedSymbols: Map<string, number>;
  /** Top coins from other chains: no token page to link to. */
  extraIds: ReadonlySet<string>;
}) {
  const sorted = useMemo(
    () => [...tokens].sort((a, b) => (changeFor(b, options.period) ?? 0) - (changeFor(a, options.period) ?? 0)),
    [tokens, options.period],
  );
  const sizeLabel = options.sizeBy === "move" ? null : options.sizeBy === "volume" ? "24h volume" : "Market cap";
  return (
    <div className="max-h-[620px] overflow-auto rounded-lg ring-1 ring-inset ring-line">
      <table className="w-full text-left text-[12px]">
        <caption className="sr-only">
          The tokens shown as bubbles, by {options.period} move, largest gain first
        </caption>
        <thead className="sticky top-0 bg-panel text-[10px] uppercase tracking-[0.12em] text-dim">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Token
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {options.period}
            </th>
            {sizeLabel ? (
              <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">
                {sizeLabel}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/70">
          {sorted.map((token) => {
            const change = changeFor(token, options.period);
            return (
              <tr key={token.id} className="hover:bg-glass/[0.03]">
                <td className="px-3 py-1.5">
                  {extraIds.has(token.id) ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={22} />
                      <span className="truncate font-medium text-ink">{token.symbol}</span>
                      <span className="shrink-0 rounded border border-dashed border-accent/70 px-1 text-[9px] text-accent">all chains</span>
                      <span className="hidden truncate text-[11px] text-dim sm:inline">{token.name}</span>
                    </span>
                  ) : (
                    <Link href={`/token/${token.slug}`} className="flex min-w-0 items-center gap-2">
                      <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={22} />
                      <span className="truncate font-medium text-ink">{token.symbol}</span>
                      <SharedSymbolBadge symbol={token.symbol} count={sharedSymbols.get(symbolKey(token.symbol))} />
                      <span className="hidden truncate text-[11px] text-dim sm:inline">{token.name}</span>
                    </Link>
                  )}
                </td>
                <td className={cn("num px-3 py-1.5 text-right font-mono", changeTone(change))}>
                  {orDash(change, (value) => formatPct(value))}
                </td>
                {sizeLabel ? (
                  <td className="num hidden px-3 py-1.5 text-right font-mono text-muted sm:table-cell">{sizeText(token, options, currency)}</td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
