"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { writeSourceCookie } from "@/lib/data/source";

/**
 * Slim notice at the top of every page while the simulated dataset is active,
 * so demo figures are never mistaken for live ones. Offers the way back to
 * live data when the server has it.
 */
export function DemoBanner({ liveAvailable }: { liveAvailable: boolean }) {
  const router = useRouter();
  const [switching, startSwitch] = useTransition();

  const switchToLive = () => {
    writeSourceCookie("coingecko");
    startSwitch(() => router.refresh());
  };

  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-amber/25 bg-amber/[0.07] px-3 py-1.5 sm:mb-4">
      <p className="flex min-w-0 items-center gap-2 text-[11.5px] font-medium text-amber">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-amber" />
        You&apos;re viewing simulated demo data.
      </p>
      {liveAvailable ? (
        <button
          type="button"
          onClick={switchToLive}
          disabled={switching}
          aria-busy={switching}
          className="btn-brand ml-auto inline-flex min-h-7 items-center rounded-md px-2.5 text-[11px] font-semibold transition hover:brightness-110 disabled:opacity-60 pointer-coarse:min-h-9 pointer-coarse:px-3"
        >
          {switching ? "Switching…" : "Switch to live data"}
        </button>
      ) : null}
    </div>
  );
}
