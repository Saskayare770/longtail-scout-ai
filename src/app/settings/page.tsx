import type { Metadata } from "next";
import { SettingsClient } from "@/app/settings/settings-client";
import { getDataSource } from "@/lib/data/resolve";
import { SECTOR_ACCENT } from "@/lib/score";
import { sectorsIn } from "@/lib/selectors";
import type { Sector } from "@/lib/types";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const { provider, info } = await getDataSource();
  // Settings is the way out of a live-data outage (switch to simulated data), so it must never depend on it.
  let sectors: Sector[];
  try {
    sectors = sectorsIn(await provider.getTokens());
  } catch {
    sectors = Object.keys(SECTOR_ACCENT) as Sector[];
  }
  return <SettingsClient sectors={sectors} source={info} />;
}
