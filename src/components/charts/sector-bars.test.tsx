import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SectorBars, describeSectorBars } from "@/components/charts/sector-bars";
import { describeScoreFactors } from "@/components/charts/score-radar";
import { PreferencesProvider } from "@/components/providers/preferences-provider";
import type { ScoreFactor, SectorRotation } from "@/lib/types";

describe("describeSectorBars", () => {
  it("lists every bar with its change", () => {
    expect(
      describeSectorBars([
        { sector: "Meme", change: 12.92 },
        { sector: "LST", change: -2.99 },
      ]),
    ).toBe("Average 24h change by sector: Meme +12.92%, LST −2.99%");
  });
});

describe("SectorBars", () => {
  it("says so instead of drawing empty axes when no sector reported a change", () => {
    const rotation: SectorRotation[] = [
      { sector: "DeFi", change24h: null, marketShare: null, volumeShare: null, breadth: null, tokens: 4 },
    ];
    const html = renderToStaticMarkup(
      <PreferencesProvider>
        <SectorBars rotation={rotation} height={132} />
      </PreferencesProvider>,
    );
    expect(html).toContain("No sector reported a 24h change");
    expect(html).not.toContain('role="application"');
  });
});

describe("describeScoreFactors", () => {
  const factor = (label: string, value: number | null): ScoreFactor => ({
    key: "volume",
    label,
    weight: 20,
    value,
    contribution: value === null ? 0 : value * 0.2,
    reason: "",
  });

  it("states each factor value and names the ones without data", () => {
    expect(describeScoreFactors([factor("Volume", 72), factor("Momentum", 55), factor("Liquidity quality", null)])).toBe(
      "Score factors out of 100: Volume 72, Momentum 55; no data: Liquidity quality",
    );
    expect(describeScoreFactors([factor("Volume", null)])).toBe("Score factors: no data");
  });
});
