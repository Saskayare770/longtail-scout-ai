/**
 * Parsed upstream answers kept in this process while they are within their cache lifetime, counted from when
 * the upstream produced them (`fetchedAt`, never later than when Next stored the copy). Until then Next's
 * fetch cache would hand back that same copy, but each read of it is a Data Cache round trip plus a JSON
 * parse, and the host bills that CPU: a list build read ~130 of them (12 market pages, ~80 hourly liquidity
 * batches, ~40 hourly trending token infos), most unchanged since the previous build. Past its lifetime an
 * answer is asked for again (and Next's cache decides, as before). Failures are never kept. Bounded: expired
 * answers go first, then the least recently used.
 *
 * Callers must treat the answers as read-only: one parsed object is shared by every request that reads it.
 */

export interface TimedAnswer {
  /** When the upstream produced the answer (ISO). */
  fetchedAt: string;
}

export interface FreshAnswers {
  /** The kept answer for `key` while it is younger than `lifetimeMs`, else `load()`'s answer (kept when still young). */
  get<T extends TimedAnswer>(key: string, lifetimeMs: number, load: () => Promise<T>): Promise<T>;
  /** How many answers are kept (tests). */
  readonly size: number;
}

export const FRESH_ANSWERS_MAX = 400;

export function createFreshAnswers(options: { max?: number; now?: () => number } = {}): FreshAnswers {
  const max = Math.max(1, options.max ?? FRESH_ANSWERS_MAX);
  const now = options.now ?? Date.now;
  const kept = new Map<string, { answer: TimedAnswer; expires: number }>();

  function keep(key: string, answer: TimedAnswer, expires: number): void {
    kept.delete(key);
    if (kept.size >= max) {
      const at = now();
      for (const [other, entry] of kept) if (entry.expires <= at) kept.delete(other);
    }
    while (kept.size >= max) {
      const oldest = kept.keys().next().value;
      if (oldest === undefined) break;
      kept.delete(oldest);
    }
    kept.set(key, { answer, expires });
  }

  return {
    async get<T extends TimedAnswer>(key: string, lifetimeMs: number, load: () => Promise<T>): Promise<T> {
      const entry = kept.get(key);
      if (entry && entry.expires > now()) {
        // Most recently used last, so eviction drops the answers nobody reads any more.
        kept.delete(key);
        kept.set(key, entry);
        return entry.answer as T;
      }
      if (entry) kept.delete(key);
      const answer = await load();
      const produced = Date.parse(answer.fetchedAt);
      const expires = produced + lifetimeMs;
      if (lifetimeMs > 0 && Number.isFinite(produced) && expires > now()) keep(key, answer, expires);
      return answer;
    },
    get size() {
      return kept.size;
    },
  };
}
