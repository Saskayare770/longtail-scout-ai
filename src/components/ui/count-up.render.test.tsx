// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CountUp } from "@/components/ui/count-up";
import { PreferencesProvider } from "@/components/providers/preferences-provider";

const frames: FrameRequestCallback[] = [];

beforeEach(() => {
  frames.length = 0;
  window.localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CountUp", () => {
  it("never shows a negative number when the first frame is stamped before the animation started", () => {
    const { container } = render(
      <PreferencesProvider>
        <CountUp text="$354.1B" />
      </PreferencesProvider>,
    );
    const span = container.querySelector("span");
    expect(frames.length).toBeGreaterThan(0);
    // rAF hands over the frame's start time, which can predate performance.now() at effect time.
    act(() => frames.shift()?.(performance.now() - 200));
    expect(span?.textContent).toBe("$0.0B");
    expect(span?.textContent).not.toContain("-");
    // Finishing the animation lands exactly on the real value.
    act(() => frames.shift()?.(performance.now() + 5_000));
    expect(span?.textContent).toBe("$354.1B");
  });
});
