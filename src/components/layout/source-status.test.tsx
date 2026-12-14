// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { WithSourceStatus } from "@/components/layout/source-status";
import type { SourceInfo, SourceStatus } from "@/lib/data/source";

afterEach(cleanup);

const LIVE: SourceInfo = { active: "coingecko", liveAvailable: true, error: null };

const label = (source: SourceInfo | null) =>
  source === null ? "checking" : source.error ? `error ${source.error}` : source.stale ? "delayed" : source.partial ? "partial" : "live";

describe("WithSourceStatus", () => {
  it("shows the checking state until the live data's health arrives, never plain live", async () => {
    let finish: (status: SourceStatus) => void = () => undefined;
    const status = new Promise<SourceStatus>((resolve) => (finish = resolve));
    await act(async () => {
      render(
        <WithSourceStatus source={LIVE} status={status}>
          {(source) => <p data-testid="status">{label(source)}</p>}
        </WithSourceStatus>,
      );
    });
    expect(screen.getByTestId("status").textContent).toBe("checking");

    await act(async () => finish({ error: null, stale: true, partial: false, staleReason: "old_data", staleAsOf: null }));
    expect(screen.getByTestId("status").textContent).toBe("delayed");
  });

  it("passes an unreachable source on as an error", async () => {
    await act(async () => {
      render(
        <WithSourceStatus source={LIVE} status={Promise.resolve({ error: "unauthorized", stale: false, partial: false, staleReason: null, staleAsOf: null })}>
          {(source) => <p data-testid="status">{label(source)}</p>}
        </WithSourceStatus>,
      );
    });
    expect(screen.getByTestId("status").textContent).toBe("error unauthorized");
  });
});
