import { SECTOR_ACCENT } from "@/lib/score";
import { formatPct, orDash } from "@/lib/format";
import type { SectorRotation } from "@/lib/types";

export type SectorDirection = "up" | "down" | "unknown";

export function sectorDirection(change: number | null): SectorDirection {
  if (change === null) return "unknown";
  return change >= 0 ? "up" : "down";
}

/**
 * Tile tint by direction only: mint for a gain, rose for a loss, neutral glass when no change was reported.
 * Sector colours are never used here, because some of them (LST, Gaming) are close to or equal to rose.
 */
export const DIRECTION_TINT: Record<SectorDirection, string> = {
  up: "var(--color-mint)",
  down: "var(--color-rose)",
  unknown: "var(--color-glass)",
};

/**
 * Intensity-mapped sector tiles — colour encodes 24h change direction; a sector without a reported change stays
 * neutral. The sector's own colour is kept only as a small dot next to its name.
 */
export function SectorHeatmap({ rotation }: { rotation: SectorRotation[] }) {
  const maxAbs = Math.max(...rotation.map((item) => (item.change24h === null ? 0 : Math.abs(item.change24h))), 1);

  return (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
      {rotation.map((item) => {
        const change = item.change24h;
        const direction = sectorDirection(change);
        const intensity = change === null ? 0 : Math.min(1, Math.abs(change) / maxAbs);
        const accent = SECTOR_ACCENT[item.sector] ?? "var(--color-brand)";
        return (
          <div
            key={item.sector}
            data-direction={direction}
            className="group relative overflow-hidden rounded-lg px-2 py-2 ring-1 ring-inset transition-transform hover:scale-[1.015]"
            style={{
              backgroundColor: `color-mix(in oklab, ${DIRECTION_TINT[direction]} ${change === null ? 5 : 8 + intensity * 16}%, transparent)`,
              borderColor: "transparent",
            }}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="flex min-w-0 items-center gap-1">
                <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: accent }} />
                <span className="truncate text-[10.5px] font-semibold text-ink/90">{item.sector}</span>
              </span>
              <span className="num font-mono text-[9px] text-ink/80">{orDash(item.marketShare, (share) => `${share.toFixed(0)}%`)}</span>
            </div>
            {/* Plain ink keeps the figure readable on both tints in both themes; the sign and the tile colour give the direction. */}
            <div className="num mt-1 font-mono text-[12px] font-medium text-ink">{orDash(change, formatPct)}</div>
            <div className="num mt-0.5 font-mono text-[9.5px] text-ink/80">
              breadth {orDash(item.breadth, (breadth) => `${breadth}%`)} · {item.tokens} tokens
            </div>
          </div>
        );
      })}
    </div>
  );
}
