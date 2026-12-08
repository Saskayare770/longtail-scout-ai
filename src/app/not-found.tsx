import Link from "next/link";
import { Card } from "@/components/ui/card";

/** Any unknown URL (token pages have their own not-found screen). Served with HTTP 404. */
export default function NotFound() {
  return (
    <Card className="mx-auto mt-6 max-w-xl">
      <div className="p-5">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-accent">404</p>
        {/* h2: the shell's top bar already holds the page's h1. */}
        <h2 className="mt-1 text-[18px] font-semibold text-ink">This page doesn&apos;t exist</h2>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">
          The link may be mistyped or out of date. Pick a screen below, or find a token in the Token explorer
          {/* The shortcut only where there is likely a keyboard (phones have none). */}
          <span className="hidden pointer-fine:inline"> or with Ctrl+K / ⌘K</span>.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/" className="btn-brand inline-flex h-8 items-center rounded-lg px-3 text-[12px] font-semibold pointer-coarse:h-9">
            Market overview
          </Link>
          <Link
            href="/explorer"
            className="inline-flex h-8 items-center rounded-lg px-3 text-[12px] text-muted ring-1 ring-inset ring-line hover:text-ink pointer-coarse:h-9"
          >
            Token explorer
          </Link>
          <Link
            href="/new"
            className="inline-flex h-8 items-center rounded-lg px-3 text-[12px] text-muted ring-1 ring-inset ring-line hover:text-ink pointer-coarse:h-9"
          >
            New
          </Link>
        </div>
      </div>
    </Card>
  );
}
