import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SectorHeatmap, sectorDirection } from "@/components/market/sector-heatmap";
import type { SectorRotation } from "@/lib/types";

function sector(name: SectorRotation["sector"], change24h: number | null): SectorRotation {
  return { sector: name, change24h, marketShare: 10, volumeShare: 10, breadth: 50, tokens: 12 };
}

/** The opening tag of the tile whose name is `name`. */
function tileOf(html: string, name: string): string {
  const end = html.indexOf(`>${name}<`);
  const start = html.lastIndexOf("<div data-direction", end);
  return html.slice(start, html.indexOf(">", start) + 1);
}

describe("sectorDirection", () => {
  it("is up for a gain or no move, down for a loss and unknown without data", () => {
    expect(sectorDirection(3)).toBe("up");
    expect(sectorDirection(0)).toBe("up");
    expect(sectorDirection(-0.4)).toBe("down");
    expect(sectorDirection(null)).toBe("unknown");
  });
});

describe("SectorHeatmap", () => {
  it("tints tiles by direction, never by sector colour", () => {
    // LST's own colour equals rose in the light theme: a gain must still be tinted mint.
    const html = renderToStaticMarkup(
      <SectorHeatmap rotation={[sector("LST", 3), sector("DeFi", -2), sector("AI", null)]} />,
    );
    const lst = tileOf(html, "LST");
    expect(lst).toContain('data-direction="up"');
    expect(lst).toContain("var(--color-mint)");
    expect(lst).not.toContain("--sector-lst");

    const defi = tileOf(html, "DeFi");
    expect(defi).toContain('data-direction="down"');
    expect(defi).toContain("var(--color-rose)");

    const ai = tileOf(html, "AI");
    expect(ai).toContain('data-direction="unknown"');
    expect(ai).toContain("var(--color-glass)");
    expect(html).toContain("—");
  });

  it("keeps the sector colour as a dot next to the name", () => {
    const html = renderToStaticMarkup(<SectorHeatmap rotation={[sector("LST", 3)]} />);
    expect(html).toContain("background-color:var(--sector-lst)");
  });
});
