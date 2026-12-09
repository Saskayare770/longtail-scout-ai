"use client";

import { useChartAnimation } from "@/components/charts/use-chart-animation";

import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { describeSeries, hourlyAxisLabels, isoDayLabel, type TimeAxisLabels } from "@/components/charts/price-chart";
import { formatMoneyCompact, formatPrice } from "@/lib/format";
import type { Currency, MarketPoint } from "@/lib/types";

interface CapChartProps {
  data: MarketPoint[];
  /** Display currency; the series is stored in USD and converted for the tooltip, axis and text alternative. */
  currency: Currency;
  /** "price" formats with price precision (live data charts the SOL price); "money" is compact cap/volume. */
  valueKind?: "price" | "money";
  color?: string;
  /** Optional second colour: the line fades from `color` to `colorTo` left to right. */
  colorTo?: string;
  /** What the series is, shown in the tooltip (e.g. "SOL price"). Defaults by metric. */
  seriesLabel?: string;
  height?: number;
  /** "cap" renders market cap, "volume" renders bars of traded volume. */
  metric?: "cap" | "volume";
}

/** Approximate width of one 9.5px JetBrains Mono character, for sizing the value axis. */
const AXIS_CHAR_PX = 5.8;

function ChartTooltip({
  active,
  payload,
  label,
  seriesLabel,
  tooltips,
  format,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ value?: number | string }>;
  label?: string | number;
  seriesLabel: string;
  /** Tooltip heading per point; `label` is the point index. */
  tooltips: readonly string[];
  format: (valueUsd: number) => string;
}) {
  if (!active || !payload?.length) return null;
  const value = Number(payload[0]?.value);
  return (
    <div className="rounded-lg border border-line-strong bg-panel/95 px-2.5 py-2 shadow-2xl backdrop-blur">
      <p className="text-[9.5px] uppercase tracking-[0.12em] text-dim">{tooltips[Number(label)] ?? ""}</p>
      <p className="num mt-0.5 font-mono text-[12.5px] font-medium text-ink">{Number.isFinite(value) ? format(value) : "—"}</p>
      <p className="text-[9.5px] text-dim">{seriesLabel}</p>
    </div>
  );
}

/** Hourly points: UTC time or day ticks (see hourlyAxisLabels); daily points: "Dec 4". */
function capAxisLabels(data: MarketPoint[]): TimeAxisLabels {
  const dates = data.map((point) => point.date);
  const hourly = hourlyAxisLabels(dates);
  if (hourly) return hourly;
  const labels = dates.map(isoDayLabel);
  return { ticks: labels, tooltips: labels };
}


export function CapChart({
  data,
  currency,
  valueKind = "money",
  color = "var(--color-brand)",
  colorTo,
  seriesLabel,
  height = 210,
  metric = "cap",
}: CapChartProps) {
  // "$72.71" / "€66.97" for a price, "$412.8B" / "◎ 2.26B" for cap and volume, in the display currency.
  const formatValue = useMemo(
    () => (valueKind === "price" ? (value: number) => formatPrice(value, currency) : (value: number) => formatMoneyCompact(value, currency)),
    [valueKind, currency],
  );
  const formatTick = useMemo(() => (value: number) => formatMoneyCompact(value, currency), [currency]);
  const axis = useMemo(() => capAxisLabels(data), [data]);
  // The x value is the point index; tick and tooltip text come from `axis`.
  const series = useMemo(
    () =>
      data.map((point, index) => ({
        index,
        value: metric === "cap" ? point.marketCap : point.volume,
      })),
    [data, metric],
  );
  // Points without a reported value (volume can be missing) stay null: the line has a gap there, never a 0.
  const known = useMemo(() => series.flatMap((point) => (point.value === null ? [] : [point.value])), [series]);
  const name = seriesLabel ?? (metric === "cap" ? "Market cap" : "24h volume");
  const summary = useMemo(() => {
    const range = axis.tooltips.length > 1 ? `, ${axis.tooltips[0]} to ${axis.tooltips[axis.tooltips.length - 1]}` : "";
    return describeSeries(`${name}${range}`, known, formatValue);
  }, [axis, known, name, formatValue]);

  const animate = useChartAnimation();
  if (known.length === 0) {
    return (
      <div style={{ height }} className="grid place-items-center text-center text-[11.5px] text-dim">
        {name}: not reported for this period
      </div>
    );
  }
  const min = Math.min(...known);
  const max = Math.max(...known);
  // Currency symbols ("◎ ", "€") make tick labels wider than "$": size the axis to the longest end label.
  const axisWidth =
    known.length > 0
      ? Math.min(64, Math.max(44, Math.ceil(Math.max(formatTick(min).length, formatTick(max).length) * AXIS_CHAR_PX) + 6))
      : 44;
  const gradientId = `cap-grad-${color.replace(/[^a-z0-9]/gi, "")}`;
  const strokeId = `${gradientId}-stroke`;
  // A flat series has a zero-height box, where an SVG gradient stroke would not render.
  const stroke = colorTo && max > min ? `url(#${strokeId})` : color;

  return (
    // role="img" + summary is the text alternative; the SVG inside is presentational,
    // so Recharts' focusable keyboard layer is turned off.
    <div role="img" aria-label={summary} style={{ height }} className="-ml-2 w-[calc(100%+0.5rem)]">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series} margin={{ top: 6, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.38} />
              <stop offset="65%" stopColor={colorTo ?? color} stopOpacity={0.08} />
              <stop offset="100%" stopColor={colorTo ?? color} stopOpacity={0} />
            </linearGradient>
            <linearGradient id={strokeId} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor={color} />
              <stop offset="100%" stopColor={colorTo ?? color} />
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
            minTickGap={28}
            dy={4}
          />
          <YAxis
            domain={[min * 0.985, max * 1.008]}
            tick={{ fill: "var(--color-dim)", fontSize: 9.5, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            width={axisWidth}
            tickFormatter={formatTick}
          />
          <Tooltip
            content={<ChartTooltip seriesLabel={name} tooltips={axis.tooltips} format={formatValue} />}
            cursor={{ stroke: "color-mix(in srgb, var(--color-glass) 18%, transparent)", strokeDasharray: "3 3" }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={stroke}
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            dot={false}
            activeDot={{ r: 4, fill: colorTo ?? color, stroke: "var(--color-panel)", strokeWidth: 2 }}
            isAnimationActive={animate}
            animationDuration={900}
            animationEasing="ease-out"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
