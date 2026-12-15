// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SOLANA_MARK_PATH, SolanaMark } from "@/components/ui/solana-mark";

afterEach(cleanup);

describe("SolanaMark", () => {
  it("draws the brand kit's logomark unaltered", () => {
    // SHA-256 of the path in https://solana.com/branding's solanaLogoMark.svg (2026-12-15).
    expect(createHash("sha256").update(SOLANA_MARK_PATH).digest("hex")).toBe(
      "64d7022cda3df4e1e29675df6719ca9ca80c89cbd79d64a7472bd510786ac139",
    );
    const { container } = render(<SolanaMark className="h-3.5 w-4" />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 101 88");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.querySelector("path")!.getAttribute("d")).toBe(SOLANA_MARK_PATH);
    const gradient = svg.querySelector("linearGradient")!;
    expect(svg.querySelector("path")!.getAttribute("fill")).toBe(`url(#${gradient.id})`);
    expect([...gradient.querySelectorAll("stop")].map((stop) => [stop.getAttribute("offset"), stop.getAttribute("stop-color")])).toEqual([
      ["0.08", "#9945FF"],
      ["0.3", "#8752F3"],
      ["0.5", "#5497D5"],
      ["0.6", "#43B4CA"],
      ["0.72", "#28E0B9"],
      ["0.97", "#19FB9B"],
    ]);
  });
});
