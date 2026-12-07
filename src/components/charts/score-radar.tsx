"use client";

import { useChartAnimation } from "@/components/charts/use-chart-animation";

import { useMemo } from "react";
import { PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer } from "recharts";
import type { ScoreFactor } from "@/lib/types";

export function ScoreRadar({
  factors,
  color = "var(--color-brand)",
  height = 190,
}: {
  factors: ScoreFactor[];
  color?: string;
  height?: number;
}) {
  const data = useMemo(
    () =>
      // Factors without data are left off the chart rather than drawn as zero.
      factors
        .filter((factor) => factor.value !== null)
        .map((factor) => ({
          factor: factor.label.split(/[\s-]/)[0],
          full: factor.label,
          value: factor.value,
        })),
    [factors],
  );

  const animate = useChartAnimation();
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={data} outerRadius="72%">
          <PolarGrid stroke="color-mix(in srgb, var(--color-glass) 8%, transparent)" radialLines />
          <PolarAngleAxis
            dataKey="factor"
            tick={{ fill: "var(--color-muted)", fontSize: 9, fontFamily: "var(--font-jetbrains)" }}
          />
          <Radar
            dataKey="value"
            stroke={color}
            strokeWidth={1.6}
            fill={color}
            fillOpacity={0.14}
            dot={{ r: 2, fill: color, strokeWidth: 0 }}
            isAnimationActive={animate}
            animationDuration={700}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}
