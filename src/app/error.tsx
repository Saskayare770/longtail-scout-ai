"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";
import { useReportError } from "@/components/telemetry/use-report-error";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SOURCE_COOKIE, writeSourceCookie } from "@/lib/data/source";

function readSource(): "mock" | "live" {
  return document.cookie.split("; ").includes(`${SOURCE_COOKIE}=mock`) ? "mock" : "live";
}

/**
 * Shown when a page cannot load its data (for example the live source is
 * unreachable, rate-limiting, or misconfigured). Nothing is replaced with simulated
 * figures. Error details stay on the server; the browser only gets an opaque
 * digest. The simulated dataset is one click away, so an outage never locks
 * the user out of the app. The error is counted once by the app's own
 * telemetry (scrubbed message, route template, digest; no personal data).
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  const router = useRouter();
  // Server render has no cookie access here; assume live (the common case) until hydrated.
  const source = useSyncExternalStore(
    () => () => {},
    readSource,
    () => "live" as const,
  );
  const live = source === "live";

  const useSimulated = () => {
    writeSourceCookie("mock");
    router.refresh();
    reset();
  };

  return (
    <Card className="mx-auto mt-6 max-w-xl">
      <div className="p-5">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-rose">Data unavailable</p>
        {/* h2: this renders inside the shell, whose top bar already holds the page's h1. */}
        <h2 className="mt-1 text-[18px] font-semibold text-ink">This page could not load its data</h2>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">
          {live
            ? "The live data service may be busy, temporarily unreachable, or misconfigured on the server. Longtail Scout does not fill the gap with simulated numbers — try again in a moment, or switch to the clearly labelled simulated dataset."
            : "Something went wrong while building this page from the simulated dataset. Try again, or reload the app."}
        </p>
        {error.digest ? <p className="mt-2 font-mono text-[10px] text-dim">reference {error.digest}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" size="sm" onClick={() => reset()}>
            Try again
          </Button>
          {live ? (
            <Button variant="secondary" size="sm" onClick={useSimulated}>
              Use simulated data
            </Button>
          ) : null}
          <Link
            href="/"
            className="inline-flex h-8 items-center rounded-lg px-3 text-[12px] text-muted ring-1 ring-inset ring-line hover:text-ink pointer-coarse:h-9"
          >
            Go to overview
          </Link>
        </div>
      </div>
    </Card>
  );
}
