import { cn } from "@/lib/utils";

interface SparklineProps {
  data: number[] | null;
  width?: number;
  height?: number;
  color?: string;
  strokeWidth?: number;
  fill?: boolean;
  className?: string;
  showDot?: boolean;
  /**
   * Text alternative. Pass it when the sparkline is the only place the trend is
   * shown (e.g. the "7d trend" table column); without it the sparkline is
   * decorative and hidden from assistive tech, for rows that already state the
   * figures in text.
   */
  label?: string;
}

/** "up 4.2%" / "down 1.3%" / "flat" from the first to the last point. */
export function describeTrend(data: readonly number[]): string {
  const first = data[0];
  const last = data[data.length - 1];
  if (data.length < 2 || first === undefined || last === undefined || first === last) return "flat";
  const direction = last > first ? "up" : "down";
  if (first <= 0) return direction;
  return `${direction} ${(Math.abs(last / first - 1) * 100).toFixed(1)}%`;
}

/** Lightweight SVG sparkline — no chart library overhead in dense tables. */
export function Sparkline({
  data,
  width = 96,
  height = 30,
  color = "var(--color-brand)",
  strokeWidth = 1.4,
  fill = true,
  className,
  showDot,
  label,
}: SparklineProps) {
  if (!data || data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const stepX = width / (data.length - 1);
  const pad = strokeWidth;
  const points = data.map((value, index) => {
    const x = index * stepX;
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${width},${height} L0,${height} Z`;
  const gradientId = `spark-${color.replace(/[^a-z0-9]/gi, "")}-${Math.round(width)}`;
  const last = points[points.length - 1];

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn("overflow-visible", className)}
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill ? <path d={area} fill={`url(#${gradientId})`} /> : null}
      <path d={line} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      {showDot ? <circle cx={last[0]} cy={last[1]} r={1.8} fill={color} /> : null}
    </svg>
  );
}
