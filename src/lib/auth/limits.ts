/**
 * Sliding-window rate limits for sign-in and account routes (in memory, per
 * server process, best effort — like the other limits in this app).
 *
 * Memory is bounded: past `maxKeys` keys, expired entries are swept first and
 * then the least-recently-used keys are evicted (every check or hit
 * re-inserts its key, so Map order is LRU). Busy keys such as the global caps,
 * and exhausted keys someone keeps retrying, therefore survive a flood of
 * one-off keys; nothing is ever wiped wholesale.
 */

export type LimitCheck = { ok: true } | { ok: false; retryAfterSeconds: number };
/** [key, limit, windowMs] */
export type LimitSpec = readonly [key: string, limit: number, windowMs: number];

interface Entry {
  times: number[];
  windowMs: number;
}

export class SlidingWindow {
  private readonly hits = new Map<string, Entry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 20_000,
  ) {}

  /** Number of keys currently tracked (for tests and diagnostics). */
  get size(): number {
    return this.hits.size;
  }

  private recent(key: string, windowMs: number, now: number): number[] {
    return (this.hits.get(key)?.times ?? []).filter((at) => at > now - windowMs);
  }

  /**
   * Would one more hit for `key` be allowed? Records nothing, but marks the
   * key as recently used, so a key that keeps being refused (someone
   * hammering an exhausted limit) is the last to be evicted.
   */
  peek(key: string, limit: number, windowMs: number): LimitCheck {
    const now = this.now();
    const entry = this.hits.get(key);
    if (entry) {
      this.hits.delete(key);
      this.hits.set(key, entry);
    }
    const recent = this.recent(key, windowMs, now);
    if (recent.length < limit) return { ok: true };
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[recent.length - limit] + windowMs - now) / 1000)) };
  }

  /** Counts one hit for `key` (no check). */
  record(key: string, windowMs: number): void {
    const now = this.now();
    const entry = this.hits.get(key);
    const window = Math.max(windowMs, entry?.windowMs ?? 0);
    const times = this.recent(key, window, now);
    times.push(now);
    // Re-insert so the Map's iteration order is least-recently-used first.
    this.hits.delete(key);
    this.hits.set(key, { times, windowMs: window });
    if (this.hits.size > this.maxKeys) this.evict(now);
  }

  /** Records a hit for `key` unless it already has `limit` hits within `windowMs`. */
  hit(key: string, limit: number, windowMs: number): LimitCheck {
    const check = this.peek(key, limit, windowMs);
    if (check.ok) this.record(key, windowMs);
    return check;
  }

  /**
   * All-or-nothing: checks every limit first and records a hit on each only
   * when all of them allow it. On refusal, says which key refused.
   */
  hitAll(specs: readonly LimitSpec[]): { ok: true } | { ok: false; key: string; retryAfterSeconds: number } {
    for (const [key, limit, windowMs] of specs) {
      const check = this.peek(key, limit, windowMs);
      if (!check.ok) return { ok: false, key, retryAfterSeconds: check.retryAfterSeconds };
    }
    for (const [key, , windowMs] of specs) this.record(key, windowMs);
    return { ok: true };
  }

  /** Takes back the most recent hit for `key` (e.g. a reserved send that failed). */
  refund(key: string): void {
    const entry = this.hits.get(key);
    if (!entry) return;
    entry.times.pop();
    if (entry.times.length === 0) this.hits.delete(key);
  }

  private evict(now: number): void {
    for (const [key, entry] of this.hits) {
      const newest = entry.times[entry.times.length - 1] ?? 0;
      if (newest <= now - entry.windowMs) this.hits.delete(key);
    }
    // Still full of live keys: drop the least recently used down to 90%, so
    // the sweep does not run again on every new key.
    const target = Math.floor(this.maxKeys * 0.9);
    for (const key of this.hits.keys()) {
      if (this.hits.size <= target) break;
      this.hits.delete(key);
    }
  }
}

/** One limiter for all account routes; keys are namespaced ("email-start:ip:…"). */
export const authLimits = new SlidingWindow();
