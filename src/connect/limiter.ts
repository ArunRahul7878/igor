/**
 * Request limits for the HTTP transport (spec connect, Requirement 12).
 *
 * Per-instance caveat (Requirement 12.5, assumption A3): the buckets live in the memory
 * of one running instance. Each instance keeps its own buckets, a restart or a new
 * deployment empties them, and the effective limit for one client grows with the number
 * of instances the platform runs. There is no shared store, no database and no paid
 * service (Requirement 12.6).
 *
 * The limiter calls no clock: the caller passes the time (Requirement 12.4).
 */

/** Largest request body the HTTP transport reads: 64 KB. */
export const MAX_BODY_BYTES = 65_536;

export const DEFAULT_LIMITS = { capacity: 20, refillPerSec: 1 / 3, maxBuckets: 10_000 } as const;

export interface LimiterOptions {
  capacity: number;
  refillPerSec: number;
  maxBuckets: number;
}

interface Bucket {
  tokens: number;
  lastMs: number;
}

export type TakeResult = { allowed: true } | { allowed: false; retryAfterSec: number };

export class TokenBucketLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly opts: LimiterOptions = DEFAULT_LIMITS) {}

  /** Takes one token for `ip` at time `nowMs`. The least recently used bucket is evicted at `maxBuckets`. */
  take(ip: string, nowMs: number): TakeResult {
    const { capacity, refillPerSec, maxBuckets } = this.opts;
    const existing = this.buckets.get(ip);
    let bucket: Bucket;
    if (existing === undefined) {
      while (this.buckets.size >= maxBuckets) {
        const oldest = this.buckets.keys().next().value;
        if (oldest === undefined) break;
        this.buckets.delete(oldest);
      }
      bucket = { tokens: capacity, lastMs: nowMs };
    } else {
      const elapsedSec = Math.max(0, nowMs - existing.lastMs) / 1000;
      bucket = { tokens: Math.min(capacity, existing.tokens + elapsedSec * refillPerSec), lastMs: nowMs };
      this.buckets.delete(ip);
    }
    // Re-inserting moves the key to the end of the Map's order: the front is the least recently used.
    this.buckets.set(ip, bucket);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true };
    }
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((1 - bucket.tokens) / refillPerSec)) };
  }

  /** Number of buckets held (for tests). */
  get size(): number {
    return this.buckets.size;
  }
}
