"use client";

import { usePreferences } from "@/components/providers/preferences-provider";

/**
 * Recharts `isAnimationActive` value: off when the in-app "Reduced motion"
 * setting is on, otherwise "auto" (which also respects the OS setting).
 */
export function useChartAnimation(): boolean | "auto" {
  const { preferences } = usePreferences();
  return preferences.reducedMotion ? false : "auto";
}
