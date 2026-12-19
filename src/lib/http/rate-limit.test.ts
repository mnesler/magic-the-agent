import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createSlidingWindowLimiter } from "./rate-limit";

describe("createSlidingWindowLimiter", () => {
  it("allows up to maxRequests and rejects further requests without extending lockout", () => {
    const limiter = createSlidingWindowLimiter({ windowMs: 10_000, maxRequests: 2 });

    assert.equal(limiter.check("u1", 1000).allowed, true);
    assert.equal(limiter.check("u1", 2000).allowed, true);

    // Rejected requests at t=5000 and t=9000 must NOT extend the lockout window.
    const r1 = limiter.check("u1", 5000);
    assert.equal(r1.allowed, false);
    assert.equal(r1.retryAfterSec, 6);

    assert.equal(limiter.check("u1", 9000).allowed, false);

    // Once t=1000 expires at t=11_000, a new request is immediately allowed.
    assert.equal(limiter.check("u1", 11_000).allowed, true);
  });

  it("sweeps stale buckets so inactive users do not leak memory", () => {
    const limiter = createSlidingWindowLimiter({
      windowMs: 1_000,
      maxRequests: 5,
      sweepIntervalMs: 1_000,
    });
    limiter.check("stale-user", 1_000);
    assert.equal(limiter.size(), 1);

    // Next check after sweep interval evicts expired bucket.
    limiter.check("active-user", 10_000);
    assert.equal(limiter.size(), 1);
  });
});
