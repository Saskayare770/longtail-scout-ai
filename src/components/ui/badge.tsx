import { cn } from "@/lib/utils";

/** accent = brand purple; mint = up / good; rose = down / bad; amber = caution. */
type Tone = "neutral" | "accent" | "mint" | "rose" | "amber" | "violet" | "cyan" | "outline";
type Size = "xs" | "sm" | "md";

const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-glass/[0.06] text-muted ring-glass/10",
  accent: "bg-accent/12 text-accent ring-accent/25",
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

const DOT_COLOR: Record<Tone, string> = {
  neutral: "var(--color-muted)",
  outline: "var(--color-muted)",
  accent: "var(--color-accent)",
  mint: "var(--color-mint)",
  rose: "var(--color-rose)",
  amber: "var(--color-amber)",
  violet: "var(--color-violet)",
  cyan: "var(--color-cyan)",
};

export function ToneDot({ tone = "mint", pulse }: { tone?: Tone; pulse?: boolean }) {
  const color = DOT_COLOR[tone];
  return (
    <span
      className={cn("inline-block size-1.5 rounded-full", pulse && "animate-[pulse-dot_2s_ease-in-out_infinite]")}
      // `color` drives the pulse ring (currentColor in the keyframes).
      style={{ backgroundColor: color, color }}
    />
  );
}

export function Delta({ value, className, size = "sm" }: { value: number; className?: string; size?: "xs" | "sm" | "md" }) {
  const positive = value >= 0;
  return (
    <span
      className={cn(
        "num inline-flex items-center gap-1 font-medium",
        positive ? "text-mint" : "text-rose",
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
