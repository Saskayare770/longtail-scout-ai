"use client";

import { useChartAnimation } from "@/components/charts/use-chart-animation";

import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { describeSeries, hourlyAxisLabels, isoDayLabel, type TimeAxisLabels } from "@/components/charts/price-chart";
import { formatCompact } from "@/lib/format";
import type { MarketPoint } from "@/lib/types";

interface CapChartProps {
  data: MarketPoint[];
  color?: string;
  /** Optional second colour: the line fades from `color` to `colorTo` left to right. */
  colorTo?: string;
  /** What the series is, shown in the tooltip (e.g. "SOL price"). Defaults by metric. */
  seriesLabel?: string;
  height?: number;
  /** "cap" renders market cap, "volume" renders bars of traded volume. */
  metric?: "cap" | "volume";
}

/** "$72.71", "$412.8B" — the figure shown in the tooltip and the text alternative. */
const formatValue = (value: number) => `$${formatCompact(value)}`;

function ChartTooltip({
  active,
  payload,
  label,
  seriesLabel,
  tooltips,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ value?: number | string }>;
  label?: string | number;
  seriesLabel: string;
  /** Tooltip heading per point; `label` is the point index. */
  tooltips: readonly string[];
}) {
  if (!active || !payload?.length) return null;
  const value = Number(payload[0]?.value ?? 0);
  return (
    <div className="rounded-lg border border-line-strong bg-panel/95 px-2.5 py-2 shadow-2xl backdrop-blur">
      <p className="text-[9.5px] uppercase tracking-[0.12em] text-dim">{tooltips[Number(label)] ?? ""}</p>
      <p className="num mt-0.5 font-mono text-[12.5px] font-medium text-ink">{formatValue(value)}</p>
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


export function CapChart({ data, color = "var(--color-brand)", colorTo, seriesLabel, height = 210, metric = "cap" }: CapChartProps) {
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
  const name = seriesLabel ?? (metric === "cap" ? "Market cap" : "24h volume");
  const summary = useMemo(() => {
    const range = axis.tooltips.length > 1 ? `, ${axis.tooltips[0]} to ${axis.tooltips[axis.tooltips.length - 1]}` : "";
    return describeSeries(`${name}${range}`, series.map((point) => point.value), formatValue);
  }, [axis, series, name]);

  const animate = useChartAnimation();
  const min = Math.min(...series.map((item) => item.value));
  const max = Math.max(...series.map((item) => item.value));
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
            width={44}
            tickFormatter={(value: number) => `$${formatCompact(value, 1)}`}
          />
          <Tooltip
            content={<ChartTooltip seriesLabel={name} tooltips={axis.tooltips} />}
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
