import { SupportKitError } from './errors.js';

export interface SupportRateLimitInput {
  /** `guest-session`, `submit`, `reply`, `transcribe` or `claim`. */
  action: string;
  /** The caller's external user id; absent for the unauthenticated guest route. */
  subject?: string;
  /** From the handler's `clientIp` hook; absent when the product gave none. */
  ip?: string;
}

/** Throws a `SupportKitError` (429) to refuse; returns to allow. */
export type SupportRateLimiter = (
  input: SupportRateLimitInput,
) => void | Promise<void>;

/**
 * A per-process fixed-window limiter. Enough to blunt abuse of one replica;
 * products that run several replicas and need a shared budget pass their own
 * `rateLimit` to the handler.
 */
export function createMemoryRateLimiter(
  options: {
    maxPerSubject?: number;
    maxPerIp?: number;
    windowMs?: number;
    now?: () => number;
  } = {},
): SupportRateLimiter {
  const maxPerSubject = options.maxPerSubject ?? 12;
  const maxPerIp = options.maxPerIp ?? 24;
  const windowMs = options.windowMs ?? 60_000;
  const now = options.now ?? (() => Date.now());
  const buckets = new Map<string, { count: number; resetAt: number }>();

  function hit(key: string, max: number): void {
    const at = now();
    if (buckets.size > 10_000) {
      for (const [k, v] of buckets) if (v.resetAt <= at) buckets.delete(k);
    }
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= at) {
      buckets.set(key, { count: 1, resetAt: at + windowMs });
      return;
    }
    bucket.count += 1;
    if (bucket.count > max) {
      throw new SupportKitError(
        429,
        'rate_limited',
        'Too many support requests; please try again shortly',
        Math.max(1, Math.ceil((bucket.resetAt - at) / 1000)),
      );
    }
  }

  return ({ action, subject, ip }) => {
    if (subject) hit(`s|${action}|${subject}`, maxPerSubject);
    if (ip) hit(`i|${action}|${ip}`, maxPerIp);
    // The guest route has no subject; without an ip it is limited globally.
    if (!subject && !ip) hit(`g|${action}`, maxPerIp);
  };
}
