"use client";

import Link from "next/link";
import { useReportError } from "@/components/telemetry/use-report-error";
import "./globals.css";

/**
 * Last-resort screen when the root layout itself fails (app/error.tsx cannot
 * catch that). It replaces the whole document, so it carries its own <html>.
 * No details leak to the browser: only Next's opaque digest is shown. The
 * error is counted once by the app's own telemetry (no personal data).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  return (
    <html lang="en" data-theme="dark">
      <body className="app-bg min-h-screen p-6 font-sans text-ink">
        <main className="card mx-auto mt-10 max-w-xl p-5">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-rose">Something went wrong</p>
          <h1 className="mt-1 text-[18px] font-semibold">Longtail Scout could not start this page</h1>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            An unexpected error stopped the app from loading. Try again; if it keeps happening, reload the page later.
          </p>
          {error.digest ? <p className="mt-2 font-mono text-[10px] text-dim">reference {error.digest}</p> : null}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => reset()}
              className="btn-brand inline-flex h-8 items-center rounded-lg px-3 text-[12px] font-semibold pointer-coarse:h-9"
            >
              Try again
            </button>
            <Link
              href="/"
              className="inline-flex h-8 items-center rounded-lg px-3 text-[12px] text-muted ring-1 ring-inset ring-line hover:text-ink pointer-coarse:h-9"
            >
              Go to overview
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
