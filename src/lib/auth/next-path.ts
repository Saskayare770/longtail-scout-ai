/**
 * Where to go after signing in: only same-site paths ("/watchlist"), never
 * another origin ("//evil.example", "https://…", "/\\evil") — an open redirect
 * would let a link send people to a look-alike site after they sign in.
 */
export function safeNextPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || value.length > 200) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  for (let i = 0; i < value.length; i += 1) {
    const char = value.charCodeAt(i);
    if (char < 0x20 || char === 0x7f) return fallback;
  }
  if (value.startsWith("/login") || value.startsWith("/api/")) return fallback;
  return value;
}
