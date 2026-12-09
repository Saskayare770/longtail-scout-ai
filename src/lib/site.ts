type Env = Record<string, string | undefined>;

/**
 * Public base URL of the deployed site, from the optional SITE_URL env
 * variable (https only, e.g. https://longtail.example). Null when unset, so
 * nothing is advertised for a site that isn't hosted yet.
 */
export function siteUrl(env: Env = process.env): URL | null {
  const raw = env.SITE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? new URL(url.origin) : null;
  } catch {
    return null;
  }
}

/**
 * Where a page request should go instead when it reached the production
 * deployment through its `*.vercel.app` address while SITE_URL names another
 * host (a custom domain). One public address keeps search results in one
 * place, and it is the address sign-in expects (same-origin checks, the
 * domain in wallet messages). Null when the request can stay: local runs,
 * preview deployments, the site's own host, or no SITE_URL.
 */
export function canonicalRedirect(url: URL, host: string | null, env: Env = process.env): URL | null {
  if (env.VERCEL_ENV !== "production") return null;
  const site = siteUrl(env);
  const requestHost = host?.trim().toLowerCase() ?? "";
  if (!site || !requestHost.endsWith(".vercel.app") || requestHost === site.host) return null;
  // Set the path on a copy of the site's origin; never resolve it against the site, where a path like
  // "//evil.example/x" would become an authority and send the visitor to another host.
  const target = new URL(site.origin);
  target.pathname = url.pathname;
  target.search = url.search;
  return target;
}
