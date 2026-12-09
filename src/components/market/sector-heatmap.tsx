import { SECTOR_ACCENT } from "@/lib/score";
import { formatPct, orDash } from "@/lib/format";
import type { SectorRotation } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Intensity-mapped sector tiles — colour encodes 24h change direction; a sector without a reported change stays neutral. */
export function SectorHeatmap({ rotation }: { rotation: SectorRotation[] }) {
  const maxAbs = Math.max(...rotation.map((item) => (item.change24h === null ? 0 : Math.abs(item.change24h))), 1);

  return (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
      {rotation.map((item) => {
        const change = item.change24h;
        const intensity = change === null ? 0 : Math.min(1, Math.abs(change) / maxAbs);
        const accent = SECTOR_ACCENT[item.sector] ?? "var(--color-brand)";
        const tint = change === null ? "var(--color-glass)" : change >= 0 ? accent : "var(--color-rose)";
        return (
          <div
            key={item.sector}
            className="group relative overflow-hidden rounded-lg px-2 py-2 ring-1 ring-inset transition-transform hover:scale-[1.015]"
            style={{
              backgroundColor: `color-mix(in oklab, ${tint} ${change === null ? 5 : 8 + intensity * 16}%, transparent)`,
              borderColor: "transparent",
            }}
          >
            <div className="flex items-center justify-between">
              <span className="truncate text-[10.5px] font-semibold text-ink/90">{item.sector}</span>
              <span className="num font-mono text-[9px] text-ink/80">{orDash(item.marketShare, (share) => `${share.toFixed(0)}%`)}</span>
            </div>
            <div
              className={cn(
                "num mt-1 font-mono text-[12px] font-medium text-ink",
              )}
            >
              {orDash(change, formatPct)}
            </div>
            <div className="num mt-0.5 font-mono text-[9.5px] text-ink/80">
              breadth {orDash(item.breadth, (breadth) => `${breadth}%`)} · {item.tokens} tokens
            </div>
          </div>
        );
      })}
    </div>
  );
}
