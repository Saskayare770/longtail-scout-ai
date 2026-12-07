/**
 * In-memory limits for AI research (per server process, best effort):
 * per-visitor runs per rolling hour, a global daily cap (UTC day), a
 * concurrency cap, and a pause after the provider says the quota is used up.
 * Sized for the Gemini free tier (roughly 500 requests a day per project).
 */

export interface LimitOptions {
  perVisitorPerHour: number;
  perDay: number;
  concurrency: number;
}

export const DEFAULT_LIMITS: LimitOptions = { perVisitorPerHour: 5, perDay: 300, concurrency: 2 };

export type Rejection = { kind: "rate_limited" | "quota" | "busy"; retryAfterSeconds: number; message: string };

const HOUR_MS = 3_600_000;

export class ResearchLimiter {
  private readonly visitors = new Map<string, number[]>();
  private day = "";
  private dayCount = 0;
  private running = 0;
  private pausedUntil = 0;

  constructor(
    private readonly options: LimitOptions = DEFAULT_LIMITS,
    private readonly now: () => number = Date.now,
  ) {}

  private recent(visitor: string): number[] {
    const cutoff = this.now() - HOUR_MS;
    const list = (this.visitors.get(visitor) ?? []).filter((at) => at > cutoff);
    if (list.length === 0) this.visitors.delete(visitor);
    else this.visitors.set(visitor, list);
    return list;
  }

  remaining(visitor: string): number {
    return Math.max(0, this.options.perVisitorPerHour - this.recent(visitor).length);
  }

  /**
   * Reserves one run, or says why not. Call release() when the run ends, or
   * refund() when it failed before reaching the model (it then costs nothing).
   */
  acquire(visitor: string): { release: () => void; refund: () => void; remaining: number } | Rejection {
    const now = this.now();
    if (now < this.pausedUntil) {
      return { kind: "quota", retryAfterSeconds: Math.ceil((this.pausedUntil - now) / 1000), message: "The AI provider's free quota is used up for now." };
    }
    const today = new Date(now).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.dayCount = 0;
    }
    if (this.dayCount >= this.options.perDay) {
      const midnight = Date.parse(`${today}T00:00:00.000Z`) + 24 * HOUR_MS;
      return { kind: "quota", retryAfterSeconds: Math.ceil((midnight - now) / 1000), message: "Today's AI research budget is used up." };
    }
    const recent = this.recent(visitor);
    if (recent.length >= this.options.perVisitorPerHour) {
      return {
        kind: "rate_limited",
        retryAfterSeconds: Math.ceil((recent[0] + HOUR_MS - now) / 1000),
        message: `You can run ${this.options.perVisitorPerHour} AI research runs an hour.`,
      };
    }
    if (this.running >= this.options.concurrency) {
      return { kind: "busy", retryAfterSeconds: 10, message: "Other research runs are in progress." };
    }
    if (this.visitors.size > 10_000) this.visitors.clear();
    this.visitors.set(visitor, [...recent, now]);
    this.dayCount += 1;
    this.running += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.running -= 1;
    };
    return {
      remaining: this.options.perVisitorPerHour - recent.length - 1,
      release,
      refund: () => {
        if (released) return;
        release();
        const list = this.visitors.get(visitor) ?? [];
        const index = list.lastIndexOf(now);
        if (index >= 0) list.splice(index, 1);
        if (list.length === 0) this.visitors.delete(visitor);
        if (this.day === today) this.dayCount = Math.max(0, this.dayCount - 1);
      },
    };
  }

  /** Stops new runs until the provider's quota window has passed. */
  pause(seconds: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + seconds * 1000);
  }
}

/** Small TTL + size-bounded cache for identical requests. */
export class TtlCache<T> {
  private readonly entries = new Map<string, { value: T; at: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly max: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): T | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() - entry.at > this.ttlMs) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    while (this.entries.size >= this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value, at: this.now() });
  }
}
