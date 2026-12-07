import type { Metadata } from "next";
import { SettingsClient } from "@/app/settings/settings-client";
import { resolveProvider } from "@/lib/data/mock-provider";
import { sectorsIn } from "@/lib/selectors";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const sectors = sectorsIn(await resolveProvider().getTokens());
  return <SettingsClient sectors={sectors} />;
}
