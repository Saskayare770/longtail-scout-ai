"use client";

import { useChartAnimation } from "@/components/charts/use-chart-animation";

import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { convertFromUsd, convertToUsd } from "@/lib/currency";
import { formatMoney, formatPrice } from "@/lib/format";
import type { MarketPoint, Currency } from "@/lib/types";

/** Approximate width of one 9.5px JetBrains Mono character, for sizing the value axis. */
const AXIS_CHAR_PX = 5.8;
/** Recharts sets left-axis text 8px in from the plot (tick size 6 + margin 2); 4px more is air. */
const AXIS_TEXT_INSET_PX = 12;
const AXIS_MIN_PX = 44;
const AXIS_MAX_PX = 120;
/** Round step sizes, as multiples of a power of ten. */
const NICE_MULTIPLES = [1, 2, 2.5, 5, 10] as const;

export interface PriceAxis {
  /** Tick positions in USD, like the series. */
  ticks: number[];
  /** The outer ticks, in USD. */
  domain: [number, number];
  /** Tick label in the display currency. */
  format: (valueUsd: number) => string;
  /** Axis width in px, enough for the longest label. */
  width: number;
}

/**
 * Value axis for a price series between `minUsd` and `maxUsd` (padded 1% each
 * side): three to six round ticks in the display currency, so € and ◎ labels are
 * round too, each with just enough decimals to tell neighbours apart
 * ("$0.0000019" / "$0.0000020" for a micro price, "$60" / "$65" for SOL), and
 * an axis wide enough for the longest label, so a micro price is never cut off at
 * the left edge. Null when there is no range to tick (all zero, or not finite).
 */
export function priceAxis(minUsd: number, maxUsd: number, currency: Currency): PriceAxis | null {
  const low = convertFromUsd(minUsd * 0.99, currency);
  const high = convertFromUsd(maxUsd * 1.01, currency);
  const span = high - low;
  if (!Number.isFinite(span) || span <= 0 || low < 0) return null;
  const rough = span / 4;
  let exponent = Math.floor(Math.log10(rough));
  let multiple: number = NICE_MULTIPLES.find((candidate) => candidate * 10 ** exponent >= rough) ?? 10;
  if (multiple === 10) {
    multiple = 1;
    exponent += 1;
  }
  const step = multiple * 10 ** exponent;
  // 2.5 × 10^e needs one decimal more than 10^e; money reads "$1.80", not "$1.8".
  const stepDecimals = Math.min(20, Math.max(0, -exponent + (multiple === 2.5 ? 1 : 0)));
  const decimals = stepDecimals === 1 ? 2 : stepDecimals;
  // A hair of tolerance, so 190.00000000001 / step still starts on 190.
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  const ticks: number[] = [];
  for (let index = first; index <= last; index += 1) {
    ticks.push(convertToUsd(Number((index * step).toFixed(decimals)), currency));
  }
  const format = (valueUsd: number) => formatMoney(valueUsd, currency, { decimals });
  const longest = Math.max(...ticks.map((tick) => format(tick).length));
  const width = Math.min(AXIS_MAX_PX, Math.max(AXIS_MIN_PX, Math.ceil(longest * AXIS_CHAR_PX) + AXIS_TEXT_INSET_PX));
  return { ticks, domain: [ticks[0], ticks[ticks.length - 1]], format, width };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Hourly chart points are "YYYY-MM-DDTHH:MM" in UTC. */
const HOURLY_POINT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
/** Hourly windows longer than this are ticked by day, not by time of day. */
const MULTI_DAY_MS = 26 * 3_600_000;

/**
 * "Dec 4" from "2026-12-04" or "2026-12-04T14:00". Read from the string itself
 * (UTC), never through local-time Date methods, so SSR and browser agree.
 */
export function isoDayLabel(iso: string): string {
  const month = MONTHS[Number(iso.slice(5, 7)) - 1];
  const day = Number(iso.slice(8, 10));
  return month && day > 0 ? `${month} ${day}` : iso.slice(0, 10);
}

function hourlyMs(iso: string): number | null {
  const match = HOURLY_POINT.exec(iso);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
}

export interface TimeAxisLabels {
  /** Axis text for each point. */
  ticks: string[];
  /** Tooltip heading for each point. */
  tooltips: string[];
  /** Points that get an axis tick; undefined lets the chart choose. */
  tickIndexes?: number[];
}

/**
 * Labels for hourly points, or null when the series is not hourly. A window of
 * more than ~26 hours gets one tick per UTC day ("Dec 4") instead of "HH:MM"
 * ticks that would repeat every day; tooltips always name the day and "UTC".
 */
export function hourlyAxisLabels(dates: readonly string[]): TimeAxisLabels | null {
  const times: number[] = [];
  for (const date of dates) {
    const ms = hourlyMs(date);
    if (ms === null) return null;
    times.push(ms);
  }
  if (times.length === 0) return null;
  const tooltips = dates.map((date) => `${isoDayLabel(date)}, ${date.slice(11, 16)} UTC`);
  const span = Math.abs(times[times.length - 1] - times[0]);
  if (span <= MULTI_DAY_MS) return { ticks: dates.map((date) => date.slice(11, 16)), tooltips };
  // A tick where each new UTC day starts (plus the first point if that leaves a single tick).
  const dayStarts = dates.flatMap((date, index) =>
    index > 0 && date.slice(0, 10) !== dates[index - 1].slice(0, 10) ? [index] : [],
  );
  return {
    ticks: dates.map(isoDayLabel),
    tooltips,
    tickIndexes: dayStarts.length > 1 ? dayStarts : [0, ...dayStarts],
  };
}

/**
 * Text alternative for a chart, e.g.
 * "SOL price, 30 days: from $72.71 to $60.11, low $58.20, high $74.03".
 */
export function describeSeries(label: string, values: readonly number[], format: (value: number) => string): string {
  const known = values.filter((value) => Number.isFinite(value));
  if (known.length === 0) return `${label}: no data available`;
  if (known.length === 1) return `${label}: ${format(known[0])}, a single data point`;
  const low = Math.min(...known);
  const high = Math.max(...known);
  return `${label}: from ${format(known[0])} to ${format(known[known.length - 1])}, low ${format(low)}, high ${format(high)}`;
}

/** A horizontal price line drawn over the chart, e.g. an estimated liquidation price and the entry it comes from. */
export interface PriceLevel {
  /** Price in USD, like the series. */
  valueUsd: number;
  /** Short text drawn on the line, e.g. "Liq. $48.20". */
  label: string;
  /** "danger" (rose) for a liquidation price, "muted" for an entry. */
  tone: "danger" | "muted";
  /** Spoken in the chart's text alternative, e.g. "estimated liquidation price $48.20 (long, 10×)". */
  description: string;
}

/** The levels that can be drawn: a positive, finite price. */
export function drawableLevels(levels: readonly PriceLevel[]): PriceLevel[] {
  return levels.filter((level) => Number.isFinite(level.valueUsd) && level.valueUsd > 0);
}

/**
 * The lowest and highest value the value axis must show: the series and every drawable level, so a level
 * outside the price history (a 2× long's liquidation far below) still gets its line. Null without values.
 */
export function chartValueRange(values: readonly number[], levels: readonly PriceLevel[] = []): [number, number] | null {
  const all = [...values.filter((value) => Number.isFinite(value)), ...drawableLevels(levels).map((level) => level.valueUsd)];
  if (all.length === 0) return null;
  return [Math.min(...all), Math.max(...all)];
}

function priceAxisLabels(data: MarketPoint[]): TimeAxisLabels {
  const hourly = hourlyAxisLabels(data.map((point) => point.date));
  if (hourly) return hourly;
  // Daily points keep their "MM-DD" label; the simulated relative series counts days back.
  const labels = data.map((point, index) =>
    point.date.startsWith("T-") ? `${data.length - index}d` : point.date.slice(5),
  );
  return { ticks: labels, tooltips: labels };
}

const NO_LEVELS: readonly PriceLevel[] = [];

/** A large trade to mark on the chart (whale buys and sells). */
export interface PriceMarker {
  /** Epoch ms. */
  at: number;
  side: "buy" | "sell";
  volumeUsd: number;
}

/** Markers grouped per chart point and side, ready to draw. */
export interface PlacedMarker {
  index: number;
  /** The line's value at that point (USD): markers sit on the line, like trade marks on a price chart. */
  value: number;
  side: PriceMarker["side"];
  volumeUsd: number;
  count: number;
}

const NO_MARKERS: readonly PriceMarker[] = [];
/** At most this many grouped markers are drawn (the largest). */
const MAX_MARKERS = 60;

function hourlyTime(date: string): number | null {
  const match = HOURLY_POINT.exec(date);
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5])) : null;
}

/**
 * Places trades on an hourly series: each at its nearest point (half a step either side of the series at
 * most), grouped per point and side, the largest MAX_MARKERS kept. A marker sits on the line at that point:
 * the line is the market price once an hour, a trade's own price is one pool's at one moment, and drawn at
 * that price the marks drifted off the line whenever the price moved within the hour. Daily and simulated
 * series get none: a day per point cannot place a trade of the last 24 hours.
 */
export function placeMarkers(data: readonly MarketPoint[], markers: readonly PriceMarker[]): PlacedMarker[] {
  if (markers.length === 0 || data.length < 2) return [];
  const times = data.map((point) => hourlyTime(point.date));
  if (times.some((time) => time === null)) return [];
  const known = times as number[];
  const step = (known[known.length - 1] - known[0]) / (known.length - 1);
  if (!(step > 0)) return [];
  const groups = new Map<string, PlacedMarker>();
  for (const marker of markers) {
    if (!(marker.volumeUsd > 0) || marker.at < known[0] - step / 2 || marker.at > known[known.length - 1] + step / 2) continue;
    const index = Math.max(0, Math.min(known.length - 1, Math.round((marker.at - known[0]) / step)));
    const value = data[index].marketCap;
    if (!Number.isFinite(value) || value <= 0) continue;
    const key = `${index}:${marker.side}`;
    const group = groups.get(key) ?? { index, value, side: marker.side, volumeUsd: 0, count: 0 };
    group.volumeUsd += marker.volumeUsd;
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => b.volumeUsd - a.volumeUsd || a.index - b.index)
    .slice(0, MAX_MARKERS)
    // In one hour the larger mark is drawn first, so the smaller one stays visible on top of it.
    .sort((a, b) => a.index - b.index || b.volumeUsd - a.volumeUsd || a.side.localeCompare(b.side));
}

/** Radius from 3 to 7 px by the square root of the size (area follows money). */
function markerRadius(volumeUsd: number, largest: number): number {
  return 3 + 4 * Math.sqrt(volumeUsd / Math.max(largest, 1));
}

export function PriceChart({
  data,
  color = "var(--color-brand)",
  height = 260,
  currency = "USD",
  label = "Price",
  levels = NO_LEVELS,
  markers = NO_MARKERS,
}: {
  data: MarketPoint[];
  color?: string;
  height?: number;
  currency?: Currency;
  /** What the series is, for the text alternative (e.g. "SOL price, 30 days"). */
  label?: string;
  /** Horizontal price lines (liquidation, entry); the value axis widens to show them. */
  levels?: readonly PriceLevel[];
  /** Large trades drawn as dots (buys mint, sells rose), on hourly windows only. */
  markers?: readonly PriceMarker[];
}) {
  const axis = useMemo(() => priceAxisLabels(data), [data]);
  // The x value is the point index; tick and tooltip text come from `axis`.
  const series = useMemo(() => data.map((point, index) => ({ index, value: point.marketCap })), [data]);
  const lines = useMemo(() => drawableLevels(levels), [levels]);
  const dots = useMemo(() => placeMarkers(data, markers), [data, markers]);
  const summary = useMemo(() => {
    const buys = dots.filter((dot) => dot.side === "buy").reduce((sum, dot) => sum + dot.count, 0);
    const sells = dots.filter((dot) => dot.side === "sell").reduce((sum, dot) => sum + dot.count, 0);
    const marked = buys + sells > 0 ? [`${buys} whale ${buys === 1 ? "buy" : "buys"} and ${sells} whale ${sells === 1 ? "sell" : "sells"} marked`] : [];
    return [describeSeries(label, data.map((point) => point.marketCap), (value) => formatPrice(value, currency)), ...lines.map((line) => line.description), ...marked].join("; ");
  }, [label, data, currency, lines, dots]);
  const largestDot = dots.reduce((max, dot) => Math.max(max, dot.volumeUsd), 0);

  // The axis range comes from real values only (an empty series would give Infinity/−Infinity).
  const finite = useMemo(() => series.flatMap((item) => (Number.isFinite(item.value) ? [item.value] : [])), [series]);

  const animate = useChartAnimation();
  if (finite.length < 2) {
    // Too few points for a line (e.g. a new token known only from its pool): say so instead of drawing an empty frame.
    return (
      <div role="img" aria-label={summary} style={{ height }} className="grid place-items-center text-center text-[11.5px] text-dim">
        No price history for this window
      </div>
    );
  }
  const [min, max] = chartValueRange(finite, lines) ?? [Math.min(...finite), Math.max(...finite)];
  // Round ticks with step-sized decimals; without a range (all zero) Recharts picks them.
  const valueAxis = priceAxis(min, max, currency);
  const gradientId = `price-grad-${color.replace(/[^a-z0-9]/gi, "")}`;

  return (
    // role="img" + summary is the text alternative; the SVG inside is presentational,
    // so Recharts' focusable keyboard layer is turned off.
    <div role="img" aria-label={summary} style={{ height }} className="relative -ml-1 w-[calc(100%+0.25rem)]">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="color-mix(in srgb, var(--color-glass) 5%, transparent)" vertical={false} strokeDasharray="2 4" />
          <XAxis
            dataKey="index"
            ticks={axis.tickIndexes}
            tickFormatter={(index: number) => axis.ticks[index] ?? ""}
            tick={{ fill: "var(--color-dim)", fontSize: 9.5, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            minTickGap={40}
            dy={4}
          />
          <YAxis
            domain={valueAxis?.domain ?? [min * 0.99, max * 1.01]}
            ticks={valueAxis?.ticks}
            tick={{ fill: "var(--color-dim)", fontSize: 9.5, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            width={valueAxis?.width ?? 52}
            tickFormatter={valueAxis?.format ?? ((value: number) => formatPrice(value, currency))}
          />
          <Tooltip
            cursor={{ stroke: "color-mix(in srgb, var(--color-glass) 18%, transparent)", strokeDasharray: "3 3" }}
            content={({ active, payload, label: index }) => {
              if (!active || !payload?.length) return null;
              return (
                <div className="rounded-lg border border-line-strong bg-panel/95 px-2.5 py-2 shadow-2xl">
                  <p className="text-[9.5px] uppercase tracking-[0.1em] text-dim">
                    {axis.tooltips[Number(index)] ?? ""}
                  </p>
                  <p className="num mt-0.5 font-mono text-[12.5px] text-ink">
                    {formatPrice(Number(payload[0]?.value ?? 0), currency)}
                  </p>
                </div>
              );
            }}
          />
          <Area isAnimationActive={animate}
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={1.8}
            fill={`url(#${gradientId})`}
            dot={false}
            activeDot={{ r: 3, fill: color, stroke: "var(--color-panel)", strokeWidth: 2 }}
            animationDuration={750}
          />
          {/* Whale trades: buys in mint, sells in rose, ringed in the panel colour so overlapping dots stay apart. */}
          {dots.map((dot) => (
            <ReferenceDot
              key={`${dot.index}-${dot.side}`}
              x={dot.index}
              y={dot.value}
              r={markerRadius(dot.volumeUsd, largestDot)}
              fill={dot.side === "buy" ? "var(--color-mint)" : "var(--color-rose)"}
              fillOpacity={0.85}
              stroke="var(--color-panel)"
              strokeWidth={1.5}
              ifOverflow="hidden"
            />
          ))}
          {/* Drawn after the area so the lines sit on top of its fill. */}
          {lines.map((line) => {
            const lineColor = line.tone === "danger" ? "var(--color-rose)" : "var(--color-muted)";
            // Labels point away from each other: the lowest line's under it, the others' above.
            const lowest = lines.every((other) => other.valueUsd >= line.valueUsd);
            const side = line.tone === "danger" ? "Right" : "Left";
            return (
              <ReferenceLine
                key={`${line.tone}-${line.valueUsd}`}
                y={line.valueUsd}
                stroke={lineColor}
                strokeDasharray="4 3"
                strokeWidth={1.2}
                ifOverflow="extendDomain"
                label={{
                  value: line.label,
                  position: lowest && lines.length > 1 ? `insideBottom${side}` : `insideTop${side}`,
                  fill: lineColor,
                  fontSize: 9.5,
                  fontFamily: "var(--font-jetbrains)",
                }}
              />
            );
          })}
        </AreaChart>
      </ResponsiveContainer>
      {dots.length > 0 ? (
        <p className="pointer-events-none absolute right-3 top-0 flex items-center gap-2.5 rounded-md bg-panel/75 px-1.5 py-0.5 text-[9.5px] text-dim" aria-hidden>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full bg-mint/85" /> whale buy
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full bg-rose/85" /> whale sell
          </span>
          <span className="hidden sm:inline">$10K+ · size = money</span>
        </p>
      ) : null}
    </div>
  );
}
