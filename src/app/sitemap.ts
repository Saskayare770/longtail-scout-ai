import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

const SCREENS = ["/", "/explorer", "/bubbles", "/whales", "/scanner", "/new", "/research", "/privacy", "/terms"];

/**
 * The public screens worth finding in search. Token pages are excluded in
 * robots.ts (each costs API calls); watchlist and settings are personal and
 * marked noindex. Empty until SITE_URL is set.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  if (!site) return [];
  return SCREENS.map((path) => ({ url: new URL(path, site).toString(), changeFrequency: "hourly" as const }));
}
