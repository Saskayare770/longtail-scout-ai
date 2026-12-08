import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

const SCREENS = ["/", "/explorer", "/scanner", "/new", "/research", "/watchlist", "/settings", "/privacy", "/terms"];

/** The static screens only (token pages are excluded in robots.ts). Empty until SITE_URL is set. */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  if (!site) return [];
  return SCREENS.map((path) => ({ url: new URL(path, site).toString(), changeFrequency: "hourly" as const }));
}
