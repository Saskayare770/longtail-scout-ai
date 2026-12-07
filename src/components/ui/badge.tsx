import { cn } from "@/lib/utils";

type Tone = "neutral" | "lime" | "mint" | "rose" | "amber" | "violet" | "cyan" | "outline";
type Size = "xs" | "sm" | "md";

const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-white/[0.06] text-muted ring-white/10",
  lime: "bg-lime/10 text-lime ring-lime/25",
  mint: "bg-mint/10 text-mint ring-mint/25",
  rose: "bg-rose/10 text-rose ring-rose/25",
  amber: "bg-amber/10 text-amber ring-amber/25",
  violet: "bg-violet/12 text-violet ring-violet/25",
  cyan: "bg-cyan/10 text-cyan ring-cyan/25",
  outline: "bg-transparent text-muted ring-line-strong",
};

const SIZE_CLASS: Record<Size, string> = {
  xs: "min-h-[18px] px-1.5 py-px text-[9.5px] tracking-[0.06em]",
  sm: "min-h-[22px] px-2 py-0.5 text-[10.5px] tracking-[0.04em]",
  md: "min-h-[26px] px-2.5 py-1 text-[11.5px]",
};

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  size?: Size;
  mono?: boolean;
}

export function Badge({ tone = "neutral", size = "sm", mono, className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md font-medium ring-1 ring-inset whitespace-nowrap",
        TONE_CLASS[tone],
        SIZE_CLASS[size],
        mono && "font-mono text-[10px] uppercase",
        className,
      )}
      {...props}
    />
  );
}

export function ToneDot({ tone = "lime", pulse }: { tone?: Tone; pulse?: boolean }) {
  const color =
    tone === "lime"
      ? "#b6f24a"
      : tone === "rose"
        ? "#ff5c7a"
        : tone === "amber"
          ? "#ffb545"
          : tone === "violet"
            ? "#a78bfa"
            : tone === "cyan"
              ? "#4cc9f0"
              : tone === "mint"
                ? "#34d399"
                : "#8b93a7";
  return (
    <span
      className={cn("inline-block size-1.5 rounded-full", pulse && "animate-[pulse-dot_2s_ease-in-out_infinite]")}
      style={{ backgroundColor: color }}
    />
  );
}

export function Delta({ value, className, size = "sm" }: { value: number; className?: string; size?: "xs" | "sm" | "md" }) {
  const positive = value >= 0;
  return (
    <span
      className={cn(
        "num inline-flex items-center gap-1 font-medium",
        positive ? "text-lime" : "text-rose",
        size === "xs" ? "text-[10.5px]" : size === "md" ? "text-sm" : "text-[11.5px]",
        className,
      )}
    >
      <svg viewBox="0 0 10 10" className="size-2" aria-hidden>
        <path d={positive ? "M5 1.5 L9 8.5 H1 Z" : "M5 8.5 L9 1.5 H1 Z"} fill="currentColor" />
      </svg>
      {positive ? "+" : "−"}
      {Math.abs(value).toFixed(2)}%
    </span>
  );
}
