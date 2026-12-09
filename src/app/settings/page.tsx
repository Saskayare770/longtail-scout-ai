import type { Metadata } from "next";
import { SettingsClient } from "@/app/settings/settings-client";
import { getDataSource } from "@/lib/data/resolve";
import { SECTOR_ACCENT } from "@/lib/score";
import { sectorsIn } from "@/lib/selectors";
import type { Sector } from "@/lib/types";

export const metadata: Metadata = {
  title: "Settings",
  // Personal and empty for a crawler.
  robots: { index: false },
};

export default async function SettingsPage() {
  const { provider } = await getDataSource();
  // Preferences must stay reachable during a live-data outage, so the sector list falls back to every known sector.
  let sectors: Sector[];
  try {
    sectors = sectorsIn(await provider.getTokens());
  } catch {
    sectors = Object.keys(SECTOR_ACCENT) as Sector[];
  }
  return <SettingsClient sectors={sectors} />;
}
