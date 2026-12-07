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
        // color-mix works for hex accents and CSS variables alike; text leans to ink so it stays readable in both themes.
        backgroundColor: `color-mix(in srgb, ${accent} 13%, transparent)`,
        color: `color-mix(in srgb, ${accent} var(--mark-mix), var(--color-ink))`,
        borderColor: `color-mix(in srgb, ${accent} 22%, transparent)`,
        fontSize: size <= 22 ? 8 : size <= 28 ? 9.5 : 11,
        letterSpacing: "-0.02em",
        fontFamily: "var(--font-jetbrains)",
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${accent} 15%, transparent)`,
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
  A: { bg: "color-mix(in srgb, var(--color-mint) 16%, transparent)", fg: "var(--color-mint)", ring: "color-mix(in srgb, var(--color-mint) 32%, transparent)" },
  B: { bg: "color-mix(in srgb, var(--color-cyan) 14%, transparent)", fg: "var(--color-cyan)", ring: "color-mix(in srgb, var(--color-cyan) 28%, transparent)" },
  C: { bg: "color-mix(in srgb, var(--color-amber) 13%, transparent)", fg: "var(--color-amber)", ring: "color-mix(in srgb, var(--color-amber) 28%, transparent)" },
  D: { bg: "color-mix(in srgb, var(--color-rose) 13%, transparent)", fg: "var(--color-rose)", ring: "color-mix(in srgb, var(--color-rose) 28%, transparent)" },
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
      <span className="text-[9px] font-bold opacity-100">{scored ? grade : "n/a"}</span>
    </span>
  );
}

const UNSCORED_STYLE = { bg: "color-mix(in srgb, var(--color-glass) 4%, transparent)", fg: "var(--color-muted)", ring: "color-mix(in srgb, var(--color-glass) 10%, transparent)" };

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

/** Meter colour for a score factor: grey when it has no data, else mint / amber / rose by strength. */
export function factorColor(value: number | null): string {
  if (value === null) return "color-mix(in srgb, var(--color-glass) 12%, transparent)";
  return value >= 70 ? "var(--color-mint)" : value >= 45 ? "var(--color-amber)" : "var(--color-rose)";
}

/** Text colour for a price change: mint up, rose down, dim when unknown. */
export function changeTone(change: number | null): string {
  if (change === null) return "text-dim";
  return change >= 0 ? "text-mint" : "text-rose";
}

/** Line colour for a trend: mint up, rose down, grey when unknown. */
export function trendColor(change: number | null): string {
  if (change === null) return "var(--color-muted)";
  return change >= 0 ? "var(--color-mint)" : "var(--color-rose)";
}
