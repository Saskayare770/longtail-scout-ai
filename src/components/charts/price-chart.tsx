"use client";

import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatPrice } from "@/lib/format";
import type { MarketPoint, Currency } from "@/lib/types";

export function PriceChart({
  data,
  color = "#b6f24a",
  height = 260,
  currency = "USD",
}: {
  data: MarketPoint[];
  color?: string;
  height?: number;
  currency?: Currency;
}) {
  const series = useMemo(
    () =>
      data.map((point, index) => ({
        label: point.date.startsWith("T-")
          ? `${data.length - index}d`
          : point.date.includes("T")
            ? point.date.slice(11, 16)
            : point.date.slice(5),
        value: point.marketCap,
      })),
    [data],
  );

  const min = Math.min(...series.map((item) => item.value));
  const max = Math.max(...series.map((item) => item.value));
  const gradientId = `price-grad-${color.replace("#", "")}`;

  return (
    <div style={{ height }} className="-ml-1 w-[calc(100%+0.25rem)]">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} strokeDasharray="2 4" />
          <XAxis
            dataKey="label"
            tick={{ fill: "#5c6478", fontSize: 9.5, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            minTickGap={40}
            dy={4}
          />
          <YAxis
            domain={[min * 0.99, max * 1.01]}
            tick={{ fill: "#5c6478", fontSize: 9.5, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            width={52}
            tickFormatter={(value: number) => formatPrice(value, currency)}
          />
          <Tooltip
            cursor={{ stroke: "rgba(255,255,255,0.18)", strokeDasharray: "3 3" }}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              return (
                <div className="rounded-lg border border-line-strong bg-[#0b0e14]/95 px-2.5 py-2 shadow-2xl">
                  <p className="text-[9.5px] uppercase tracking-[0.1em] text-dim">{String(label)}</p>
                  <p className="num mt-0.5 font-mono text-[12.5px] text-ink">
                    {formatPrice(Number(payload[0]?.value ?? 0), currency)}
                  </p>
                </div>
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={1.8}
            fill={`url(#${gradientId})`}
            dot={false}
            activeDot={{ r: 3, fill: color, stroke: "#06070a", strokeWidth: 2 }}
            animationDuration={750}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
