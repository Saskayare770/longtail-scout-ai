/**
 * Public base URL of the deployed site, from the optional SITE_URL env
 * variable (https only, e.g. https://longtail.example). Null when unset, so
 * nothing is advertised for a site that isn't hosted yet.
 */
export function siteUrl(): URL | null {
  const raw = process.env.SITE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? new URL(url.origin) : null;
  } catch {
    return null;
  }
}
