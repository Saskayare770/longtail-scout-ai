"use client";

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

export function SectorBars({ rotation, height = 168 }: { rotation: SectorRotation[]; height?: number }) {
  const data = useMemo(
    () =>
      [...rotation]
        .sort((a, b) => b.change24h - a.change24h)
        .slice(0, 8)
        .map((item) => ({ sector: item.sector, change: item.change24h, tokens: item.tokens })),
    [rotation],
  );

  return (
    <div style={{ height }} className="-ml-2 w-[calc(100%+0.5rem)]">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} strokeDasharray="2 4" />
          <XAxis
            dataKey="sector"
            tick={{ fill: "#5c6478", fontSize: 9, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            interval={0}
          />
          <YAxis
            tick={{ fill: "#5c6478", fontSize: 9, fontFamily: "var(--font-jetbrains)" }}
            tickLine={false}
            axisLine={false}
            width={34}
            tickFormatter={(value: number) => `${value}%`}
          />
          <Tooltip
            cursor={{ fill: "rgba(255,255,255,0.04)" }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const item = payload[0]?.payload as { sector: string; change: number; tokens: number };
              return (
                <div className="rounded-lg border border-line-strong bg-[#0b0e14]/95 px-2.5 py-2 shadow-2xl">
                  <p className="text-[11px] font-medium text-ink">{item.sector}</p>
                  <p className="num mt-0.5 font-mono text-[11px] text-lime">{formatPct(item.change)}</p>
                  <p className="text-[9.5px] text-dim">{item.tokens} tracked tokens</p>
                </div>
              );
            }}
          />
          <Bar dataKey="change" radius={[3, 3, 0, 0]} maxBarSize={26}>
            {data.map((item) => (
              <Cell
                key={item.sector}
                fill={item.change >= 0 ? SECTOR_ACCENT[item.sector as keyof typeof SECTOR_ACCENT] ?? "#b6f24a" : "#ff5c7a"}
                fillOpacity={item.change >= 0 ? 0.85 : 0.55}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
