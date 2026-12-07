import { cn } from "@/lib/utils";
import { formatCompact, formatPct } from "@/lib/format";
import type { Currency } from "@/lib/types";

interface KpiTileProps {
  label: string;
  value: string;
  change?: number;
  changeLabel?: string;
  icon?: React.ReactNode;
  accent?: string;
  footer?: React.ReactNode;
  className?: string;
}

export function KpiTile({ label, value, change, changeLabel, icon, accent = "#b6f24a", footer, className }: KpiTileProps) {
  const positive = (change ?? 0) >= 0;
  return (
    <div
      className={cn(
        "card group relative flex flex-col justify-between gap-3 p-3.5 transition-colors hover:border-line-strong",
        className,
      )}
    >
      <div
        className="pointer-events-none absolute right-0 top-0 h-16 w-16 opacity-[0.07] transition-opacity group-hover:opacity-[0.12]"
        style={{ background: `radial-gradient(circle at 100% 0%, ${accent}, transparent 70%)` }}
      />
      <div className="flex items-start justify-between gap-2">
        <span className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">{label}</span>
        {icon ? <span className="text-dim/70">{icon}</span> : null}
      </div>
      <div>
        <div className="num text-[22px] font-semibold leading-none tracking-[-0.02em] text-ink">{value}</div>
        <div className="mt-2 flex items-center gap-2">
          {typeof change === "number" ? (
            <span
              className={cn(
                "num inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono text-[10px] font-medium",
                positive ? "bg-lime/10 text-lime" : "bg-rose/10 text-rose",
              )}
            >
              {positive ? "▲" : "▼"} {formatPct(Math.abs(change), { signed: false })}
            </span>
          ) : null}
          {changeLabel ? <span className="text-[10px] text-dim">{changeLabel}</span> : null}
        </div>
        {footer}
      </div>
    </div>
  );
}

export function MiniStat({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" | "neutral" }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] uppercase tracking-[0.12em] text-dim">{label}</span>
      <span
        className={cn(
          "num font-mono text-[12.5px]",
          tone === "up" ? "text-lime" : tone === "down" ? "text-rose" : "text-ink",
        )}
      >
        {value}
      </span>
    </div>
  );
}

export function StatLine({
  label,
  value,
  currency,
  tone,
}: {
  label: string;
  value: number;
  currency: Currency;
  tone?: "up" | "down";
}) {
  void currency;
  return (
    <div className="flex items-center justify-between py-1.5 text-[12px]">
      <span className="text-muted">{label}</span>
      <span className={cn("num font-mono", tone === "up" ? "text-lime" : tone === "down" ? "text-rose" : "text-ink")}>
        {formatCompact(value)}
      </span>
    </div>
  );
}
