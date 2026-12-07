import { cn } from "@/lib/utils";
import { clamp } from "@/lib/utils";

interface MeterProps {
  value: number;
  max?: number;
  color?: string;
  className?: string;
  trackClassName?: string;
  height?: number;
  rounded?: boolean;
}

export function Meter({
  value,
  max = 100,
  color = "#b6f24a",
  className,
  trackClassName,
  height = 5,
  rounded = true,
}: MeterProps) {
  const pct = clamp((value / max) * 100, 0, 100);
  return (
    <div
      className={cn("w-full bg-white/[0.06]", rounded && "rounded-full", trackClassName)}
      style={{ height }}
      role="presentation"
    >
      <div
        className={cn("h-full transition-[width] duration-500", rounded && "rounded-full", className)}
        style={{ width: `${pct}%`, backgroundColor: color }}
      />
    </div>
  );
}

const RING_SEGMENTS = 24;

/** 24-segment ring used for the Longtail Score. */
export function ScoreRing({
  value,
  size = 96,
  stroke = 6,
  color = "#b6f24a",
  label,
  sublabel,
}: {
  /** Null renders an empty ring with a dash: no score, not a zero score. */
  value: number | null;
  size?: number;
  stroke?: number;
  color?: string;
  label?: string;
  sublabel?: string;
}) {
  const radius = (size - stroke) / 2;
  const filled = value === null ? 0 : Math.round((clamp(value, 0, 100) / 100) * RING_SEGMENTS);

  return (
    <div className="relative inline-grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.07)"
          strokeWidth={stroke}
          strokeDasharray="4 5"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(filled / RING_SEGMENTS) * 2 * Math.PI * radius} ${2 * Math.PI * radius}`}
          opacity={0.9}
        />
      </svg>
      <div className="absolute inset-0 grid place-content-center text-center">
        <span className="num text-xl font-semibold leading-none text-ink">{label ?? (value === null ? "—" : Math.round(value))}</span>
        {sublabel ? <span className="mt-1 text-[9px] uppercase tracking-[0.14em] text-dim">{sublabel}</span> : null}
      </div>
    </div>
  );
}
