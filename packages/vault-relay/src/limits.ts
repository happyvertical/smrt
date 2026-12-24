/**
 * Concurrent requests of the device API, overall or per key (#4819), counted
 * per process. Request rates use `BoundedSlidingWindowRateLimiter` from
 * `@happyvertical/smrt-core/http`.
 */
export class ConcurrencyLimit {
  private readonly active = new Map<string, number>();

  constructor(private readonly max: number) {}

  /** A release function, or `null` when `key` is already at the limit. */
  acquire(key = ''): (() => void) | null {
    const count = this.active.get(key) ?? 0;
    if (count >= this.max) return null;
    this.active.set(key, count + 1);
    return () => {
      const left = (this.active.get(key) ?? 1) - 1;
      if (left > 0) this.active.set(key, left);
      else this.active.delete(key);
    };
  }
}
