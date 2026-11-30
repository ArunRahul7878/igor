/**
 * Best-effort in-memory rate limiter for /api/ai.
 * Pure clock: callers pass `nowMs` so tests use a deterministic fake clock.
 * Only enforces limits when `isProduction` is true (VERCEL_ENV === "production").
 */

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
const MAX_TRACKED_ADDRESSES = 5_000;

export interface AiLimitOptions {
  readonly isProduction: boolean;
  readonly limitPerHour: number;
  readonly dailyCap: number;
}

export type AiLimitDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly scope: "address" | "daily" };

function pruneBefore(stamps: number[], cutoff: number): number[] {
  let first = 0;
  while (first < stamps.length && stamps[first] <= cutoff) first += 1;
  return first === 0 ? stamps : stamps.slice(first);
}

export class AiRateLimiter {
  private readonly perAddress = new Map<string, number[]>();
  private daily: number[] = [];

  /**
   * Checks whether `address` may make a request at `nowMs` and records it if allowed.
   * Outside production (`isProduction === false`), always allows without counting.
   */
  take(address: string, nowMs: number, options: AiLimitOptions): AiLimitDecision {
    if (!options.isProduction) return { allowed: true };

    const key = address.trim() === "" ? "unknown" : address.trim();
    this.daily = pruneBefore(this.daily, nowMs - DAY_MS);
    if (this.daily.length >= options.dailyCap) {
      return { allowed: false, scope: "daily" };
    }

    const existing = this.perAddress.get(key);
    const active = existing === undefined ? [] : pruneBefore(existing, nowMs - HOUR_MS);
    if (active.length === 0) {
      this.perAddress.delete(key);
    } else {
      this.perAddress.set(key, active);
    }

    if (active.length >= options.limitPerHour) {
      return { allowed: false, scope: "address" };
    }

    // Keep memory bounded if many distinct addresses visit in one hour.
    if (this.perAddress.size >= MAX_TRACKED_ADDRESSES && !this.perAddress.has(key)) {
      this.sweep(nowMs);
    }

    active.push(nowMs);
    this.perAddress.set(key, active);
    this.daily.push(nowMs);
    return { allowed: true };
  }

  private sweep(nowMs: number): void {
    const cutoff = nowMs - HOUR_MS;
    for (const [k, stamps] of this.perAddress.entries()) {
      const kept = pruneBefore(stamps, cutoff);
      if (kept.length === 0) this.perAddress.delete(k);
      else this.perAddress.set(k, kept);
    }
  }
}
