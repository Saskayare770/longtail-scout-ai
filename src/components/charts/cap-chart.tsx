"use client";

import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatCompact, formatShortDate } from "@/lib/format";
import type { MarketPoint } from "@/lib/types";

interface CapChartProps {
  data: MarketPoint[];
  color?: string;
  height?: number;
  /** "cap" renders market cap, "volume" renders bars of traded volume. */
  metric?: "cap" | "volume";
}

function ChartTooltip({
  active,
  payload,
  label,
  metric,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ value?: number | string }>;
  label?: string | number;
  metric: "cap" | "volume";
}) {
  if (!active || !payload?.length) return null;
  const value = Number(payload[0]?.value ?? 0);
  return (
    <div className="rounded-lg border border-line-strong bg-[#0b0e14]/95 px-2.5 py-2 shadow-2xl backdrop-blur">
      <p className="text-[9.5px] uppercase tracking-[0.12em] text-dim">{String(label)}</p>
      <p className="num mt-0.5 font-mono text-[12.5px] font-medium text-ink">
        ${formatCompact(value)}
      </p>
      <p className="text-[9.5px] text-dim">{metric === "cap" ? "Market cap" : "24h volume"}</p>
    </div>
  );
}

export function CapChart({ data, color = "#b6f24a", height = 210, metric = "cap" }: CapChartProps) {
  const series = useMemo(
    () =>
      data.map((point) => ({
        label: point.date.includes("T") ? point.date.slice(11, 16) : formatShortDate(point.date),
        fullLabel: point.date,
        value: metric === "cap" ? point.marketCap : point.volume,
      })),
    [data, metric],
  );

  const min = Math.min(...series.map((item) => item.value));
  const max = Math.max(...series.map((item) => item.value));
  const gradientId = `cap-grad-${color.replace("#", "")}`;

  return (
    <div style={{ height }} className="-ml-2 w-[calc(100%+0.5rem)]">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.24} />
              <stop offset="70%" stopColor={color} stopOpacity={0.04} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} strokeDasharray="2 4" />
          <XAxis
            dataKey="label"
            tick={{ fill: "#5c6478", fontSize: 9.5, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            minTickGap={28}
            dy={4}
          />
          <YAxis
            domain={[min * 0.985, max * 1.008]}
            tick={{ fill: "#5c6478", fontSize: 9.5, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            width={44}
            tickFormatter={(value: number) => `$${formatCompact(value, 1)}`}
          />
          <Tooltip
            content={<ChartTooltip metric={metric} />}
            cursor={{ stroke: "rgba(255,255,255,0.18)", strokeDasharray: "3 3" }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={1.7}
            fill={`url(#${gradientId})`}
            dot={false}
            activeDot={{ r: 3, fill: color, stroke: "#06070a", strokeWidth: 2 }}
            isAnimationActive
            animationDuration={650}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
