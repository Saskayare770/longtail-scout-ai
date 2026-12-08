import type { Metadata } from "next";
import { AlertsClient } from "@/app/alerts/alerts-client";
import { getDataSource } from "@/lib/data/resolve";

export const metadata: Metadata = {
  title: "Alerts",
  robots: { index: false },
};

export default async function AlertsPage() {
  // Alerts run on the server whenever live data is configured, whatever this visitor chose to view.
  const { provider, info } = await getDataSource();
  return <AlertsClient liveAvailable={info.liveAvailable} viewingDemo={!provider.live} />;
}
