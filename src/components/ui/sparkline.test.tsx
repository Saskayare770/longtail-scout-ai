import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Sparkline, describeTrend } from "@/components/ui/sparkline";

describe("describeTrend", () => {
  it("states direction and change from the first to the last point", () => {
    expect(describeTrend([100, 90, 112.4])).toBe("up 12.4%");
    expect(describeTrend([2, 1.9, 1.5])).toBe("down 25.0%");
    expect(describeTrend([5, 6, 5])).toBe("flat");
    expect(describeTrend([3])).toBe("flat");
  });
});

describe("Sparkline", () => {
  it("is hidden from assistive tech unless it is given a label", () => {
    const decorative = renderToStaticMarkup(<Sparkline data={[1, 2, 3]} />);
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).not.toContain('role="img"');

    const labelled = renderToStaticMarkup(<Sparkline data={[1, 2, 3]} label="7-day trend up 200.0%" />);
    expect(labelled).toContain('role="img"');
    expect(labelled).toContain('aria-label="7-day trend up 200.0%"');
    expect(labelled).not.toContain("aria-hidden");
  });
});
