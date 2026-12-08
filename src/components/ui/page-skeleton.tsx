/**
 * Shown while a page waits for its data (a cold live-data build can take up to
 * ~20 seconds). Placeholder shapes only — no numbers, so nothing can be
 * mistaken for data.
 *
 * Used by the loading.tsx of list pages only. Token pages deliberately have no
 * loading boundary: streaming would send HTTP 200 before an unknown slug can
 * return its 404.
 */
export function PageSkeleton() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-4">
      <span className="sr-only">Loading market data…</span>
      <div className="flex flex-col gap-2" aria-hidden>
        <div className="shimmer h-3 w-28 rounded" />
        <div className="shimmer h-6 w-72 max-w-full rounded-md" />
        <div className="shimmer h-3 w-96 max-w-full rounded" />
      </div>
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4" aria-hidden>
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="card h-[92px] p-3.5">
            <div className="shimmer h-2.5 w-20 rounded" />
            <div className="shimmer mt-4 h-5 w-24 rounded-md" />
          </div>
        ))}
      </div>
      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]" aria-hidden>
        <div className="card h-[300px] p-3.5">
          <div className="shimmer h-3 w-32 rounded" />
          <div className="shimmer mt-4 h-[220px] w-full rounded-lg" />
        </div>
        <div className="card h-[300px] p-3.5">
          <div className="shimmer h-3 w-28 rounded" />
          <div className="mt-4 grid grid-cols-3 gap-1.5">
            {Array.from({ length: 9 }, (_, item) => (
              <div key={item} className="shimmer h-14 rounded-lg" />
            ))}
          </div>
        </div>
      </div>
      {/* Neutral wording: the same skeleton shows while the simulated dataset loads. */}
      <p className="text-center text-[11px] text-dim" aria-hidden>
        Loading market data — a first load can take up to 20 seconds.
      </p>
    </div>
  );
}
