import { cn } from "@/lib/utils";

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: "default" | "raised" | "ai" | "quiet";
  interactive?: boolean;
}

export function Card({ className, tone = "default", interactive, ...props }: CardProps) {
  return (
    <div
      className={cn(
        "card reveal relative overflow-hidden",
        tone === "raised" && "bg-raised",
        tone === "quiet" && "bg-surface/60",
        tone === "ai" &&
          "border-violet/25 bg-[linear-gradient(155deg,color-mix(in_srgb,var(--color-violet)_14%,transparent),var(--color-panel)_58%)]",
        interactive && "card-hover",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  hint,
  action,
  className,
}: {
  title: React.ReactNode;
  hint?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <h3 className="truncate text-[13px] font-semibold tracking-tight text-ink">{title}</h3>
        {/* Hints wrap rather than truncate: some carry disclosures (unverified counts, stored currency) that must stay readable on phones. */}
        {hint ? <p className="mt-0.5 text-[11px] leading-snug text-dim">{hint}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
