"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { sendPageView } from "@/components/telemetry/send";

/** The last path counted in this page load (dedupes React's double effect run in development). */
let lastCountedPath: string | null = null;

/**
 * Counts page views without cookies or personal data: one beacon per route
 * change, carrying only the route template ("/token/[slug]") and whether the
 * viewport is mobile-sized. Skipped for Do Not Track, Global Privacy Control
 * and bots. Query strings are never read.
 */
export function PageViewBeacon() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname || pathname === lastCountedPath) return;
    lastCountedPath = pathname;
    sendPageView(pathname);
  }, [pathname]);
  return null;
}
