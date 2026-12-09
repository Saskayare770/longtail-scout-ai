import { describe, expect, it } from "vitest";
import { jsonForScript, pageMetadata, SITE_TITLE, structuredData } from "@/lib/seo";

describe("pageMetadata", () => {
  it("gives link previews the page's own title and description, the shared image and the canonical address", () => {
    const meta = pageMetadata({ title: "Token Explorer", description: "Search tokens.", path: "/explorer" });
    expect(meta.title).toBe("Token Explorer");
    expect(meta.alternates).toEqual({ canonical: "/explorer" });
    expect(meta.openGraph).toMatchObject({
      title: "Token Explorer · Longtail Scout AI",
      description: "Search tokens.",
      url: "/explorer",
      siteName: "Longtail Scout AI",
      images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Token Explorer · Longtail Scout AI",
      images: [{ url: "/opengraph-image" }],
    });
  });

  it("uses an absolute title as is, for the home page", () => {
    const meta = pageMetadata({ title: "Market Overview", absoluteTitle: SITE_TITLE, description: "Overview.", path: "/" });
    expect(meta.title).toEqual({ absolute: SITE_TITLE });
    expect(meta.openGraph).toMatchObject({ title: SITE_TITLE });
  });
});

describe("structured data", () => {
  it("names the site, its logo and its X account with absolute URLs", () => {
    const [organization, website] = structuredData(new URL("https://www.longtail.example/some/path")) as Array<Record<string, unknown>>;
    expect(organization).toMatchObject({
      "@type": "Organization",
      name: "Longtail Scout AI",
      url: "https://www.longtail.example",
      logo: "https://www.longtail.example/brand/icon-512.png",
      sameAs: ["https://x.com/AliPer770"],
    });
    expect(website).toMatchObject({ "@type": "WebSite", url: "https://www.longtail.example" });
  });

  it("can never close the script element it sits in", () => {
    const text = jsonForScript({ name: "</script><script>alert(1)</script>" });
    expect(text).not.toContain("<");
    expect(JSON.parse(text)).toEqual({ name: "</script><script>alert(1)</script>" });
  });
});
