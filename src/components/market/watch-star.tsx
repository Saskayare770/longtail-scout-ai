"use client";

import { useToast } from "@/components/providers/toast-provider";
import { useWatchlist, WATCHLIST_MAX } from "@/components/providers/watchlist-provider";
import { cn } from "@/lib/utils";

export function WatchStar({
  tokenId,
  symbol,
  name,
  size = "sm",
  withLabel,
}: {
  tokenId: string;
  symbol?: string;
  /** Saved with the item so the watchlist can label it if the token leaves the current list. */
  name?: string;
  size?: "sm" | "md";
  withLabel?: boolean;
}) {
  const { has, toggle } = useWatchlist();
  const { push } = useToast();
  const active = has(tokenId);

  const onClick = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const result = toggle(tokenId, { symbol, name });
    if (result === "full") {
      push({
        title: "Your watchlist is full",
        description: `It holds up to ${WATCHLIST_MAX} tokens. Remove some on the Watchlist page to add more.`,
        tone: "info",
      });
      return;
    }
    const removed = result === "removed";
    push({
      title: removed ? `Removed ${symbol ?? "token"} from watchlist` : `Added ${symbol ?? "token"} to watchlist`,
      description: removed
        ? "Alerts for this token are now off."
        : "Find it on your Watchlist (the star at the top), where you can also set price alerts.",
      tone: removed ? "info" : "success",
    });
  };

  return (
    <button
      type="button"
      onClick={onClick}
      // A toggle keeps one name ("Watch ZETA", starting with the visible "Watch"/"Watching") and
      // reports its state through aria-pressed, instead of switching between "Add…" and "Remove…".
      aria-pressed={active}
      aria-label={`Watch ${symbol ?? "token"}`}
      title={active ? "On your watchlist · click to remove" : "Add to watchlist"}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md transition-colors",
        size === "md" ? "h-8 px-2" : "size-6 justify-center",
        // Touch screens get a 36px hit area; the glyph and desktop layout stay put. A labelled
        // button keeps its own width (a fixed 36px square cut "Watching" in half on phones).
        withLabel ? "pointer-coarse:h-9 pointer-coarse:min-w-9" : "pointer-coarse:size-9",
        active
          ? "text-amber hover:bg-amber/10"
          : "text-dim hover:bg-glass/[0.06] hover:text-muted",
        withLabel && "ring-1 ring-inset ring-line",
      )}
    >
      <svg
        viewBox="0 0 24 24"
        className={size === "md" ? "size-3.5" : "size-3"}
        fill={active ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M12 3.6l2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 17.1l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9z" />
      </svg>
      {withLabel ? (
        <span className="text-[11.5px] font-medium">{active ? "Watching" : "Watch"}</span>
      ) : null}
    </button>
  );
}
