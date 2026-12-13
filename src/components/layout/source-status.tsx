"use client";

import { Suspense, use, type ReactNode } from "react";
import type { SourceInfo, SourceStatus } from "@/lib/data/source";

/**
 * The live data's health (error / delayed / partial) streams in after the page's first byte: it needs the
 * ~3,000-token list, which a server that just started takes seconds to build, so only the status labels
 * wait for it. `children` gets the source with its status, or null while it is still being checked (shown
 * as "checking", never as plain "Live").
 */
export function WithSourceStatus({
  source,
  status,
  children,
}: {
  source: SourceInfo;
  status: Promise<SourceStatus>;
  children: (source: SourceInfo | null) => ReactNode;
}) {
  return (
    <Suspense fallback={children(null)}>
      <Resolved source={source} status={status}>
        {children}
      </Resolved>
    </Suspense>
  );
}

function Resolved({
  source,
  status,
  children,
}: {
  source: SourceInfo;
  status: Promise<SourceStatus>;
  children: (source: SourceInfo) => ReactNode;
}) {
  const resolved = use(status);
  return children({ ...source, ...resolved });
}
