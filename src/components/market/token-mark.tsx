import { cn } from "@/lib/utils";
import type { ScoreGrade } from "@/lib/types";

export function TokenMark({
  symbol,
  accent,
  size = 26,
  name,
}: {
  symbol: string;
  accent: string;
  size?: number;
  name?: string;
}) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full font-semibold ring-1 ring-inset"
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
  score: number;
  grade: ScoreGrade;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const style = GRADE_STYLE[grade];
  return (
    <span
      className={cn(
        "num inline-flex items-center gap-1 rounded-md font-semibold tabular-nums",
        size === "xs" ? "h-[18px] px-1.5 text-[10px]" : size === "md" ? "h-6 px-2 text-[12.5px]" : "h-[22px] px-1.5 text-[11px]",
        className,
      )}
      style={{ backgroundColor: style.bg, color: style.fg, boxShadow: `inset 0 0 0 1px ${style.ring}` }}
      title={`Longtail Score ${score}/100 · grade ${grade}`}
    >
      {score}
      <span className="text-[9px] font-bold opacity-60">{grade}</span>
    </span>
  );
}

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

export function gradeHint(grade: ScoreGrade): string {
  return grade === "A" ? "Strong" : grade === "B" ? "Solid" : grade === "C" ? "Watch" : "Fragile";
}
