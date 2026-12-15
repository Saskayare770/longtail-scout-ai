import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/**
 * Crawlers may index the screens but not token pages (each costs several
 * upstream calls, and there are thousands), whale wallet pages (any address
 * is one, and they are noindex) or the API. Account pages (login,
 * profile, alerts) are not blocked here: they carry a noindex tag, which a
 * crawler can only see when it may fetch the page.
 */
export default function robots(): MetadataRoute.Robots {
  const site = siteUrl();
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/token/", "/whales/wallet/", "/api/"] }],
    ...(site ? { sitemap: new URL("/sitemap.xml", site).toString() } : {}),
  };
}
