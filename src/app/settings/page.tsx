import type { Metadata } from "next";
import { SettingsClient } from "@/app/settings/settings-client";
import { getDataSource } from "@/lib/data/resolve";
import { sectorsIn } from "@/lib/selectors";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const { provider, info } = await getDataSource();
  const sectors = sectorsIn(await provider.getTokens());
  return <SettingsClient sectors={sectors} source={info} />;
}
