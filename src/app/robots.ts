import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/**
 * Crawlers may index the screens but not token pages (each costs several
 * upstream calls, and there are thousands), account pages or the API.
 */
export default function robots(): MetadataRoute.Robots {
  const site = siteUrl();
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/token/", "/login", "/profile", "/alerts", "/api/"] }],
    ...(site ? { sitemap: new URL("/sitemap.xml", site).toString() } : {}),
  };
}
