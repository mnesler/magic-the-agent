// Per-process sliding-window rate limiter.
// Unlike the previous inline Map in api/chat/route.ts:
// - Rejected (429) requests do NOT append a timestamp, so client retries
//   cannot extend the user's own lockout window indefinitely.
// - Expired keys are swept periodically so inactive users do not leak memory.
// Note: still single-instance; multi-instance Cloud Run deployments enforce
// per-instance budgets until backed by a shared store (Redis/Postgres).

export interface RateLimiter {
  check(key: string, now?: number): { allowed: boolean; retryAfterSec: number };
  size(): number;
}

export function createSlidingWindowLimiter(opts: {
  windowMs: number;
  maxRequests: number;
  sweepIntervalMs?: number;
}): RateLimiter {
  const { windowMs, maxRequests, sweepIntervalMs = Math.max(windowMs * 2, 60_000) } = opts;
  const buckets = new Map<string, number[]>();
  let lastSweep: number | null = null;

  function sweep(now: number) {
    if (lastSweep === null) {
      lastSweep = now;
      return;
    }
    if (now - lastSweep < sweepIntervalMs) return;
    lastSweep = now;
    for (const [key, timestamps] of buckets) {
      const fresh = timestamps.filter((t) => now - t < windowMs);
      if (fresh.length === 0) buckets.delete(key);
      else buckets.set(key, fresh);
    }
  }

  return {
    check(key: string, now = Date.now()) {
      sweep(now);
      const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= maxRequests) {
        if (recent.length === 0) buckets.delete(key);
        else buckets.set(key, recent);
        const oldest = recent[0] ?? now;
        const retryAfterMs = Math.max(1000, windowMs - (now - oldest));
        return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
      }
      recent.push(now);
      buckets.set(key, recent);
      return { allowed: true, retryAfterSec: 0 };
    },
    size() {
      return buckets.size;
    },
  };
}
