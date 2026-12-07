import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/**
 * Crawlers may index the screens but not token pages: each token page costs
 * several CoinGecko calls, and there are thousands of them.
 */
export default function robots(): MetadataRoute.Robots {
  const site = siteUrl();
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/token/"] }],
    ...(site ? { sitemap: new URL("/sitemap.xml", site).toString() } : {}),
  };
}
