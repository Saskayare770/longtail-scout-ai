/**
 * When an upstream response was actually produced: its HTTP Date header minus
 * its Age header (time spent in a CDN cache). Responses replayed from Next's
 * fetch cache keep their original headers, so a cached answer shows its real
 * time instead of "now". Falls back to `nowMs` when the headers are missing
 * or nonsensical, and never returns a time in the future.
 */
export function observedAt(headers: Headers, nowMs: number): string {
  const date = Date.parse(headers.get("date") ?? "");
  const age = Number(headers.get("age") ?? "0");
  let at = Number.isFinite(date) ? date - (Number.isFinite(age) && age > 0 ? age * 1000 : 0) : nowMs;
  if (!Number.isFinite(at) || at > nowMs) at = nowMs;
  return new Date(at).toISOString();
}
