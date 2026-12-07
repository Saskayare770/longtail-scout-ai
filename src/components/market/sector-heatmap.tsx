import { SECTOR_ACCENT } from "@/lib/score";
import { formatPct } from "@/lib/format";
import type { SectorRotation } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Intensity-mapped sector tiles — colour encodes 24h change direction. */
export function SectorHeatmap({ rotation }: { rotation: SectorRotation[] }) {
  const maxAbs = Math.max(...rotation.map((item) => Math.abs(item.change24h)), 1);

  return (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
      {rotation.map((item) => {
        const intensity = Math.min(1, Math.abs(item.change24h) / maxAbs);
        const positive = item.change24h >= 0;
        const accent = SECTOR_ACCENT[item.sector] ?? "#b6f24a";
        return (
          <div
            key={item.sector}
            className="group relative overflow-hidden rounded-lg px-2 py-2 ring-1 ring-inset transition-transform hover:scale-[1.015]"
            style={{
              backgroundColor: positive
                ? `color-mix(in oklab, ${accent} ${10 + intensity * 30}%, transparent)`
                : `color-mix(in oklab, #ff5c7a ${8 + intensity * 26}%, transparent)`,
              borderColor: "transparent",
            }}
          >
            <div className="flex items-center justify-between">
              <span className="truncate text-[10.5px] font-semibold text-ink/90">{item.sector}</span>
              <span className="num font-mono text-[9px] text-ink/60">{item.marketShare.toFixed(0)}%</span>
            </div>
            <div
              className={cn(
                "num mt-1 font-mono text-[12px] font-medium",
                positive ? "text-lime" : "text-rose",
              )}
            >
              {formatPct(item.change24h)}
            </div>
            <div className="num mt-0.5 font-mono text-[9.5px] text-ink/45">
              breadth {item.breadth}% · {item.tokens} tokens
            </div>
          </div>
        );
      })}
    </div>
  );
}
