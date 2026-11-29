/** Task 6.1: the token bucket (Requirements 12.2 to 12.5, 12.7). */
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, MAX_BODY_BYTES, TokenBucketLimiter } from "./limiter";

describe("TokenBucketLimiter", () => {
  it("allows a burst of 20, refuses the 21st with a positive integer Retry-After", () => {
    const l = new TokenBucketLimiter(DEFAULT_LIMITS);
    for (let i = 0; i < 20; i++) expect(l.take("1.1.1.1", 1000)).toEqual({ allowed: true });
    const r = l.take("1.1.1.1", 1000);
    expect(r).toEqual({ allowed: false, retryAfterSec: 3 });
    if (!r.allowed) expect(Number.isInteger(r.retryAfterSec) && r.retryAfterSec > 0).toBe(true);
  });

  it("refills one token every three seconds", () => {
    const l = new TokenBucketLimiter(DEFAULT_LIMITS);
    for (let i = 0; i < 20; i++) l.take("a", 0);
    expect(l.take("a", 2_000).allowed).toBe(false);
    expect(l.take("a", 3_100).allowed).toBe(true);
    expect(l.take("a", 3_100).allowed).toBe(false);
    for (let t = 0; t < 10; t++) expect(l.take("a", 3_100 + 3_000 * (t + 1)).allowed).toBe(true);
  });

  it("never holds more than the capacity after a long wait", () => {
    const l = new TokenBucketLimiter(DEFAULT_LIMITS);
    l.take("a", 0);
    for (let i = 0; i < 20; i++) expect(l.take("a", 10_000_000).allowed).toBe(true);
    expect(l.take("a", 10_000_000).allowed).toBe(false);
  });

  it("keeps clients apart", () => {
    const l = new TokenBucketLimiter(DEFAULT_LIMITS);
    for (let i = 0; i < 20; i++) l.take("a", 0);
    expect(l.take("a", 0).allowed).toBe(false);
    expect(l.take("b", 0).allowed).toBe(true);
  });

  it("evicts the least recently used bucket at the limit", () => {
    const l = new TokenBucketLimiter({ capacity: 1, refillPerSec: 0.001, maxBuckets: 2 });
    l.take("a", 0);
    l.take("b", 0);
    l.take("a", 1); // a is now the most recent; refused, but touched
    l.take("c", 2); // evicts b
    expect(l.size).toBe(2);
    expect(l.take("b", 3).allowed).toBe(true); // b is new again, so it has a full bucket
    expect(l.take("a", 4).allowed).toBe(true); // a was evicted when b came back, so it starts full again
  });

  it("states the body cap as 65 536 bytes", () => {
    expect(MAX_BODY_BYTES).toBe(65536);
  });
});
