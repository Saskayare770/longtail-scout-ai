"use client";

import { useChartAnimation } from "@/components/charts/use-chart-animation";

import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatPrice } from "@/lib/format";
import type { MarketPoint, Currency } from "@/lib/types";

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

function priceAxisLabels(data: MarketPoint[]): TimeAxisLabels {
  const hourly = hourlyAxisLabels(data.map((point) => point.date));
  if (hourly) return hourly;
  // Daily points keep their "MM-DD" label; the simulated relative series counts days back.
  const labels = data.map((point, index) =>
    point.date.startsWith("T-") ? `${data.length - index}d` : point.date.slice(5),
  );
  return { ticks: labels, tooltips: labels };
}

export function PriceChart({
  data,
  color = "var(--color-brand)",
  height = 260,
  currency = "USD",
  label = "Price",
}: {
  data: MarketPoint[];
  color?: string;
  height?: number;
  currency?: Currency;
  /** What the series is, for the text alternative (e.g. "SOL price, 30 days"). */
  label?: string;
}) {
  const axis = useMemo(() => priceAxisLabels(data), [data]);
  // The x value is the point index; tick and tooltip text come from `axis`.
  const series = useMemo(() => data.map((point, index) => ({ index, value: point.marketCap })), [data]);
  const summary = useMemo(
    () => describeSeries(label, data.map((point) => point.marketCap), (value) => formatPrice(value, currency)),
    [label, data, currency],
  );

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
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const gradientId = `price-grad-${color.replace(/[^a-z0-9]/gi, "")}`;

  return (
    // role="img" + summary is the text alternative; the SVG inside is presentational,
    // so Recharts' focusable keyboard layer is turned off.
    <div role="img" aria-label={summary} style={{ height }} className="-ml-1 w-[calc(100%+0.25rem)]">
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
            domain={[min * 0.99, max * 1.01]}
            tick={{ fill: "var(--color-dim)", fontSize: 9.5, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            width={52}
            tickFormatter={(value: number) => formatPrice(value, currency)}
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
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
