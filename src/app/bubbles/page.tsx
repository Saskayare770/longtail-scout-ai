import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { BubblesClient } from "@/app/bubbles/bubbles-client";
import { getDataSource } from "@/lib/data/resolve";

export const metadata: Metadata = pageMetadata({
  title: "Token Bubbles",
  description:
    "Solana's most traded tokens as bubbles: see at a glance what moved up or down in the last hour, day or week, sized by move, volume or market cap.",
  path: "/bubbles",
});

export default async function BubblesPage() {
  const { info } = await getDataSource();
  // The bubbles rank the whole list, so the browser loads it once (GET /api/tokens, shared with the
  // Overview, Explorer and Scanner) and the page itself starts no list build.
  return <BubblesClient source={info.active} />;
}
