/**
 * Small helpers shared by the scheduled refreshes (token facts, whale
 * trades), which run beside the alert check inside a fixed time budget.
 */

/** The promise's value, or null when it fails or takes longer than `ms` (a cold list build must not eat the whole run). */
export function withinMs<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([promise.catch(() => null), late]).finally(() => clearTimeout(timer));
}

/** One upstream call: "stop" ends the run (refused key, rate limit). */
export type Job = () => Promise<"ok" | "failed" | "stop">;

/** Runs jobs `concurrency` at a time; no job starts after `deadline` or once one says stop. */
export async function runJobs(
  jobs: readonly Job[],
  deadline: number,
  clock: () => number,
  concurrency: number,
): Promise<{ done: number; failed: number }> {
  let next = 0;
  let done = 0;
  let failed = 0;
  let stopped = false;
  async function lane(): Promise<void> {
    while (!stopped && next < jobs.length && clock() < deadline) {
      const job = jobs[next];
      next += 1;
      const outcome = await job();
      if (outcome === "ok") done += 1;
      else failed += 1;
      if (outcome === "stop") stopped = true;
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, lane));
  return { done, failed };
}
