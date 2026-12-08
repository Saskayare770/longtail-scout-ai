import type { Metadata } from "next";
import { AlertsClient } from "@/app/alerts/alerts-client";
import { getDataSource } from "@/lib/data/resolve";

export const metadata: Metadata = {
  title: "Alerts",
  robots: { index: false },
};

export default async function AlertsPage() {
  const { provider } = await getDataSource();
  return <AlertsClient live={provider.live} />;
}
