"use client";

import { useChartAnimation } from "@/components/charts/use-chart-animation";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatPct } from "@/lib/format";
import type { SectorRotation } from "@/lib/types";
import { SECTOR_ACCENT } from "@/lib/score";

/** Text alternative for the bars, e.g. "Average 24h change by sector: Meme +12.92%, LST −2.99%". */
export function describeSectorBars(data: ReadonlyArray<{ sector: string; change: number }>): string {
  return `Average 24h change by sector: ${data.map((item) => `${item.sector} ${formatPct(item.change)}`).join(", ")}`;
}

export function SectorBars({ rotation, height = 168 }: { rotation: SectorRotation[]; height?: number }) {
  const data = useMemo(
    () =>
      // A bar needs a value: sectors without a reported 24h change are left out here (the heatmap shows them as "—").
      rotation
        .flatMap((item) => (item.change24h === null ? [] : [{ sector: item.sector, change: item.change24h, tokens: item.tokens }]))
        .sort((a, b) => b.change - a.change)
        .slice(0, 8),
    [rotation],
  );
  const summary = useMemo(() => describeSectorBars(data), [data]);

  const animate = useChartAnimation();
  if (data.length === 0) {
    return (
      <div style={{ height }} className="grid place-items-center text-center text-[11.5px] text-dim">
        No sector reported a 24h change
      </div>
    );
  }
  return (
    // role="img" + summary is the text alternative; the SVG inside is presentational,
    // so Recharts' focusable keyboard layer is turned off.
    <div role="img" aria-label={summary} style={{ height }} className="-ml-2 w-[calc(100%+0.5rem)]">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid stroke="color-mix(in srgb, var(--color-glass) 5%, transparent)" vertical={false} strokeDasharray="2 4" />
          <XAxis
            dataKey="sector"
            tick={{ fill: "var(--color-dim)", fontSize: 9, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            interval={0}
          />
          <YAxis
            tick={{ fill: "var(--color-dim)", fontSize: 9, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            width={34}
            tickFormatter={(value: number) => `${value}%`}
          />
          <Tooltip
            cursor={{ fill: "color-mix(in srgb, var(--color-glass) 4%, transparent)" }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const item = payload[0]?.payload as { sector: string; change: number; tokens: number };
              return (
                <div className="rounded-lg border border-line-strong bg-panel/95 px-2.5 py-2 shadow-2xl">
                  <p className="text-[11px] font-medium text-ink">{item.sector}</p>
                  <p className={item.change >= 0 ? "num mt-0.5 font-mono text-[11px] text-mint" : "num mt-0.5 font-mono text-[11px] text-rose"}>{formatPct(item.change)}</p>
                  <p className="text-[9.5px] text-dim">{item.tokens} tracked tokens</p>
                </div>
              );
            }}
          />
          <defs>
            {data.map((item) => {
              const color =
                item.change >= 0 ? (SECTOR_ACCENT[item.sector as keyof typeof SECTOR_ACCENT] ?? "var(--color-brand)") : "var(--color-rose)";
              return (
                <linearGradient key={item.sector} id={`bar-${item.sector}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={item.change >= 0 ? 1 : 0.4} />
                  <stop offset="100%" stopColor={color} stopOpacity={item.change >= 0 ? 0.35 : 0.95} />
                </linearGradient>
              );
            })}
          </defs>
          <Bar dataKey="change" isAnimationActive={animate} radius={[5, 5, 5, 5]} maxBarSize={24} animationDuration={900} animationEasing="ease-out">
            {data.map((item) => (
              <Cell key={item.sector} fill={`url(#bar-${item.sector})`} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
