"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * Shown when a page cannot load its data (for example CoinGecko is unreachable
 * or rate-limiting). Nothing is replaced with simulated figures. Error details
 * stay on the server; the browser only gets an opaque digest.
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Card className="mx-auto mt-6 max-w-xl">
      <div className="p-5">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-rose">Data unavailable</p>
        <h1 className="mt-1 text-[18px] font-semibold text-ink">This page could not load its market data</h1>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">
          The live source (CoinGecko) may be rate-limiting or temporarily unreachable. Longtail Scout does not fill the
          gap with simulated numbers — try again in a moment, or switch to the simulated dataset in Settings.
        </p>
        {error.digest ? <p className="mt-2 font-mono text-[10px] text-dim">reference {error.digest}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" size="sm" onClick={() => reset()}>
            Try again
          </Button>
          <Link
            href="/settings"
            className="inline-flex h-8 items-center rounded-lg px-3 text-[12px] text-muted ring-1 ring-inset ring-line hover:text-ink pointer-coarse:h-9"
          >
            Open Settings
          </Link>
        </div>
      </div>
    </Card>
  );
}
