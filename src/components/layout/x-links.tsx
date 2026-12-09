/**
 * The X accounts linked from the footer (owner decision, 2026-12-09): the
 * project's own account and the two it builds on. Fixed handles, https only;
 * nothing is loaded from X until a visitor clicks.
 */
export const X_ACCOUNTS = ["AliPer770", "coingecko_api", "solana"] as const;

export function xProfileUrl(handle: string): string {
  return `https://x.com/${encodeURIComponent(handle)}`;
}

function XLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-2.5 shrink-0" fill="currentColor" aria-hidden>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

/** "On X: @AliPer770 · @coingecko_api · @solana", each opening the profile in a new tab. */
export function XLinks() {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="flex items-center gap-1">
        <XLogo />
        <span>On X:</span>
      </span>
      {X_ACCOUNTS.map((handle) => (
        <a
          key={handle}
          href={xProfileUrl(handle)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`@${handle} on X (opens in a new tab)`}
          className="hover:text-muted pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
        >
          @{handle}
        </a>
      ))}
    </span>
  );
}
