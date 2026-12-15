import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PriceChart } from "@/components/charts/price-chart";
import { PreferencesProvider } from "@/components/providers/preferences-provider";
import type { MarketPoint } from "@/lib/types";

function renderChart(data: MarketPoint[]): string {
  return renderToStaticMarkup(
    <PreferencesProvider>
      <PriceChart data={data} label="NEW price, 30 days" height={252} />
    </PreferencesProvider>,
  );
}

describe("PriceChart", () => {
  it("shows an explicit empty state, with its text alternative, when there is no price history", () => {
    const html = renderChart([]);
    expect(html).toContain("No price history for this window");
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="NEW price, 30 days: no data available"');
    expect(html).toContain("height:252px");
    expect(html).not.toContain("recharts");
  });

  it("treats a single point as no history rather than drawing an empty frame", () => {
    const html = renderChart([{ date: "2026-12-08", marketCap: 0.5, volume: null }]);
    expect(html).toContain("No price history for this window");
    expect(html).toContain("a single data point");
  });
});

describe("PriceChart levels", () => {
  const series: MarketPoint[] = [
    { date: "2026-12-08", marketCap: 58, volume: null },
    { date: "2026-12-09", marketCap: 60, volume: null },
  ];

  it("names each level in the text alternative", () => {
    const html = renderToStaticMarkup(
      <PreferencesProvider>
        <PriceChart
          data={series}
          label="SOL price, 30 days"
          levels={[
            { valueUsd: 54.3, tone: "danger", label: "Liq. $54.30", description: "estimated liquidation price $54.30 (long, 10×)" },
            { valueUsd: 60, tone: "muted", label: "Entry $60.00", description: "entry $60.00" },
          ]}
        />
      </PreferencesProvider>,
    );
    expect(html).toContain(
      'aria-label="SOL price, 30 days: from $58.00 to $60.00, low $58.00, high $60.00; estimated liquidation price $54.30 (long, 10×); entry $60.00"',
    );
  });

  it("says nothing about levels when there are none", () => {
    expect(renderChart(series)).toContain('aria-label="NEW price, 30 days: from $58.00 to $60.00, low $58.00, high $60.00"');
  });
});
