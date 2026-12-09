import type { Metadata } from "next";

export const SITE_NAME = "Longtail Scout AI";
/** The home page's title in search results and link previews. */
export const SITE_TITLE = "Longtail Scout AI — Solana token discovery and market intelligence";
export const SITE_DESCRIPTION =
  "Find Solana tokens early: 1,500+ coins and fresh launches, a transparent Longtail Score and honest risk flags.";

/** The X account named in link previews (owner decision, 2026-12-09). */
export const X_HANDLE = "@AliPer770";

export const OG_IMAGE_ALT = "Longtail Scout AI: Solana token discovery with a transparent score and honest risk flags";

/**
 * The link-preview image drawn by src/app/opengraph-image.tsx. Named
 * explicitly because a page that sets its own `openGraph` loses the image
 * Next would otherwise add from that file.
 */
const OG_IMAGE = { url: "/opengraph-image", width: 1200, height: 630, alt: OG_IMAGE_ALT, type: "image/png" };

/**
 * Shared link-preview fields. Next replaces a parent's `openGraph` / `twitter`
 * object with a page's own rather than merging it, so every page that sets
 * its own title spreads these back in, image included.
 */
export const OPEN_GRAPH_BASE = { type: "website" as const, siteName: SITE_NAME, locale: "en_US", images: [OG_IMAGE] };
export const TWITTER_BASE = { card: "summary_large_image" as const, site: X_HANDLE, creator: X_HANDLE, images: [OG_IMAGE] };

/**
 * Metadata for a public screen: its title and description in search results,
 * the same text in link previews (WhatsApp, Telegram, X), and its canonical
 * address. `absoluteTitle` replaces the "… · Longtail Scout AI" template.
 */
export function pageMetadata({
  title,
  description,
  path,
  absoluteTitle,
}: {
  title: string;
  description: string;
  path: string;
  absoluteTitle?: string;
}): Metadata {
  const shareTitle = absoluteTitle ?? `${title} · ${SITE_NAME}`;
  return {
    title: absoluteTitle ? { absolute: absoluteTitle } : title,
    description,
    alternates: { canonical: path },
    openGraph: { ...OPEN_GRAPH_BASE, title: shareTitle, description, url: path },
    twitter: { ...TWITTER_BASE, title: shareTitle, description },
  };
}
