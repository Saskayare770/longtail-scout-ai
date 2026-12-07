import Link from "next/link";

export default function TokenNotFound() {
  return (
    <div className="flex min-h-[55vh] flex-col items-center justify-center gap-3 text-center">
      <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-dim">404 · unknown asset</p>
      <h2 className="text-[20px] font-semibold text-ink">That token isn’t in the tracked universe</h2>
      <p className="max-w-sm text-[11.5px] leading-relaxed text-muted">
        The slug may be mistyped, or the token is below the liquidity floor for this dataset.
      </p>
      <div className="mt-1 flex gap-2">
        <Link
          href="/explorer"
          className="inline-flex h-8 items-center rounded-lg bg-lime px-3 text-[11.5px] font-semibold text-[#0a1206] hover:brightness-105"
        >
          Browse explorer
        </Link>
        <Link
          href="/scanner"
          className="inline-flex h-8 items-center rounded-lg bg-white/[0.05] px-3 text-[11.5px] text-ink ring-1 ring-inset ring-line-strong hover:bg-white/[0.08]"
        >
          Open scanner
        </Link>
      </div>
    </div>
  );
}
