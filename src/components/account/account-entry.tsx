"use client";

import Image from "next/image";
import Link from "next/link";
import { useSession } from "@/components/providers/session-provider";
import { displayName } from "@/lib/auth/types";
import { cn } from "@/lib/utils";

/** Round avatar: the uploaded photo, or initials on a brand gradient. */
export function Avatar({ name, src, size = 28 }: { name: string; src: string | null; size?: number }) {
  const initials =
    name
      .replace(/@.*/, "")
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?";
  return src ? (
    // Same-origin avatar endpoint; the photo was resized in the browser before upload.
    <Image src={src} alt="" width={size} height={size} unoptimized className="shrink-0 rounded-full object-cover ring-1 ring-line" style={{ width: size, height: size }} />
  ) : (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#a78bfa,#6d28d9)] font-semibold text-white"
      style={{ width: size, height: size, fontSize: Math.max(9, size * 0.38) }}
    >
      {initials}
    </span>
  );
}

/**
 * The account link used in menus: avatar + name linking to /profile when
 * signed in, or a "Sign in" link to /login when signed out.
 * `variant="row"` fits lists and menus; `variant="compact"` is the avatar only.
 */
export function AccountEntry({ variant = "row", className }: { variant?: "row" | "compact"; className?: string }) {
  const { user } = useSession();
  if (!user) {
    return (
      <Link
        href="/login"
        className={cn(
          variant === "compact"
            ? "grid size-8 place-items-center rounded-lg text-muted ring-1 ring-inset ring-line hover:text-ink pointer-coarse:size-9"
            : "flex min-h-8 items-center gap-2.5 rounded-[9px] px-2.5 text-[12px] text-muted hover:bg-glass/[0.05] hover:text-ink pointer-coarse:min-h-9",
          className,
        )}
        aria-label="Sign in"
      >
        <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <circle cx="8" cy="5.5" r="2.8" />
          <path d="M2.8 14c.6-2.7 2.7-4.2 5.2-4.2s4.6 1.5 5.2 4.2" strokeLinecap="round" />
        </svg>
        {variant === "row" ? <span>Sign in</span> : null}
      </Link>
    );
  }
  const label = displayName(user);
  return (
    <Link
      href="/profile"
      aria-label={`Profile: ${label}`}
      className={cn(
        variant === "compact"
          ? "grid place-items-center rounded-full pointer-coarse:min-h-9"
          : "flex min-h-8 items-center gap-2.5 rounded-[9px] px-2 text-[12px] text-ink hover:bg-glass/[0.05] pointer-coarse:min-h-9",
        className,
      )}
    >
      <Avatar name={label} src={user.avatarUrl} size={variant === "compact" ? 30 : 24} />
      {variant === "row" ? <span className="min-w-0 truncate">{label}</span> : null}
    </Link>
  );
}
