import type { Metadata } from "next";
import { SettingsClient } from "@/app/settings/settings-client";
import { WhaleRealtimeProvider } from "@/components/alerts/whale-follow";
import { getDataSource } from "@/lib/data/resolve";
import { realtimeOn } from "@/lib/data/whales/realtime";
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
  // The sectors of the list this server already built: Settings never builds the ~3,000-token list itself
  // (every page's menu prefetches it). Without one (or during an outage) every known sector is offered.
  const tokens = provider.peekTokens();
  const sectors: Sector[] = tokens && tokens.length > 0 ? sectorsIn(tokens) : (Object.keys(SECTOR_ACCENT) as Sector[]);
  return (
    <WhaleRealtimeProvider value={realtimeOn()}>
      <SettingsClient sectors={sectors} />
    </WhaleRealtimeProvider>
  );
}
