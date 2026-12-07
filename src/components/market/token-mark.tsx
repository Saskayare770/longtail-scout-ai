import Image from "next/image";
import { cn } from "@/lib/utils";
import type { ScoreGrade } from "@/lib/types";

/**
 * Token logo. Shows the CoinGecko image when there is one; the initials sit
 * underneath, so a missing or broken image falls back to them.
 */
export function TokenMark({
  symbol,
  accent,
  size = 26,
  name,
  image,
}: {
  symbol: string;
  accent: string;
  size?: number;
  name?: string;
  /** Logo URL (already restricted to CoinGecko image hosts). */
  image?: string | null;
}) {
  return (
    <span
      className="relative grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold ring-1 ring-inset"
      style={{
        width: size,
        height: size,
        backgroundColor: `${accent}1f`,
        color: accent,
        borderColor: `${accent}33`,
        fontSize: size <= 22 ? 8 : size <= 28 ? 9.5 : 11,
        letterSpacing: "-0.02em",
        fontFamily: "var(--font-jetbrains)",
        boxShadow: `inset 0 0 0 1px ${accent}22`,
      }}
      aria-hidden
      title={name}
    >
      {symbol.slice(0, size <= 22 ? 2 : 3)}
      {image ? (
        <Image
          src={image}
          alt=""
          width={size}
          height={size}
          unoptimized
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute inset-0 size-full rounded-full bg-void object-cover"
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      ) : null}
    </span>
  );
}

const GRADE_STYLE: Record<ScoreGrade, { bg: string; fg: string; ring: string }> = {
  A: { bg: "rgba(182,242,74,0.16)", fg: "#c8ff70", ring: "rgba(182,242,74,0.32)" },
  B: { bg: "rgba(52,211,153,0.14)", fg: "#5fe7b6", ring: "rgba(52,211,153,0.28)" },
  C: { bg: "rgba(255,181,69,0.13)", fg: "#ffc670", ring: "rgba(255,181,69,0.28)" },
  D: { bg: "rgba(255,92,122,0.13)", fg: "#ff8ba1", ring: "rgba(255,92,122,0.28)" },
};

export function ScorePill({
  score,
  grade,
  size = "sm",
  className,
}: {
  /** Null when there was not enough data to score the token. */
  score: number | null;
  grade: ScoreGrade | null;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const scored = score !== null && grade !== null;
  const style = scored ? GRADE_STYLE[grade] : UNSCORED_STYLE;
  return (
    <span
      className={cn(
        "num inline-flex items-center gap-1 rounded-md font-semibold tabular-nums",
        size === "xs" ? "h-[18px] px-1.5 text-[10px]" : size === "md" ? "h-6 px-2 text-[12.5px]" : "h-[22px] px-1.5 text-[11px]",
        className,
      )}
      style={{ backgroundColor: style.bg, color: style.fg, boxShadow: `inset 0 0 0 1px ${style.ring}` }}
      title={scored ? `Longtail Score ${score}/100 · grade ${grade}` : "Not enough data to score this token"}
    >
      {scored ? score : "—"}
      <span className="text-[9px] font-bold opacity-60">{scored ? grade : "n/a"}</span>
    </span>
  );
}

const UNSCORED_STYLE = { bg: "rgba(255,255,255,0.04)", fg: "#8b93a7", ring: "rgba(255,255,255,0.10)" };

export function GradeLegend() {
  return (
    <div className="flex items-center gap-2 text-[9.5px] text-dim">
      {(["A", "B", "C", "D"] as ScoreGrade[]).map((grade) => {
        const style = GRADE_STYLE[grade];
        return (
          <span key={grade} className="flex items-center gap-1">
            <span className="size-1.5 rounded-sm" style={{ backgroundColor: style.fg }} />
            {grade}
          </span>
        );
      })}
    </div>
  );
}

export function gradeHint(grade: ScoreGrade | null): string {
  if (grade === null) return "Insufficient data";
  return grade === "A" ? "Strong" : grade === "B" ? "Solid" : grade === "C" ? "Watch" : "Fragile";
}

/** Meter colour for a score factor: grey when it has no data, else lime / amber / rose by strength. */
export function factorColor(value: number | null): string {
  if (value === null) return "rgba(255,255,255,0.12)";
  return value >= 70 ? "#b6f24a" : value >= 45 ? "#ffb545" : "#ff5c7a";
}

/** Text colour for a price change: lime up, rose down, dim when unknown. */
export function changeTone(change: number | null): string {
  if (change === null) return "text-dim";
  return change >= 0 ? "text-lime" : "text-rose";
}

/** Line colour for a trend: lime up, rose down, grey when unknown. */
export function trendColor(change: number | null): string {
  if (change === null) return "#8b93a7";
  return change >= 0 ? "#b6f24a" : "#ff5c7a";
}
