import { describe, expect, it } from "vitest";
import { AiRateLimiter, DAY_MS, HOUR_MS } from "./limiter";

describe("AiRateLimiter", () => {
  it("enforces per-address hourly limit in production and resets after an hour", () => {
    const limiter = new AiRateLimiter();
    const opts = { isProduction: true, limitPerHour: 2, dailyCap: 100 };
    const t0 = 1_700_000_000_000;

    expect(limiter.take("1.2.3.4", t0, opts)).toEqual({ allowed: true });
    expect(limiter.take("1.2.3.4", t0 + 1000, opts)).toEqual({ allowed: true });
    expect(limiter.take("1.2.3.4", t0 + 2000, opts)).toEqual({
      allowed: false,
      scope: "address",
    });

    // Another address is unaffected.
    expect(limiter.take("5.6.7.8", t0 + 2000, opts)).toEqual({ allowed: true });

    // After one hour from the first request, the original address gets a slot back.
    expect(limiter.take("1.2.3.4", t0 + HOUR_MS + 1, opts)).toEqual({ allowed: true });
  });

  it("enforces the global daily cap across addresses and resets after a day", () => {
    const limiter = new AiRateLimiter();
    const opts = { isProduction: true, limitPerHour: 10, dailyCap: 3 };
    const t0 = 1_700_000_000_000;

    expect(limiter.take("10.0.0.1", t0, opts)).toEqual({ allowed: true });
    expect(limiter.take("10.0.0.2", t0 + 10, opts)).toEqual({ allowed: true });
    expect(limiter.take("10.0.0.3", t0 + 20, opts)).toEqual({ allowed: true });
    expect(limiter.take("10.0.0.4", t0 + 30, opts)).toEqual({
      allowed: false,
      scope: "daily",
    });

    // After 24 hours, the earliest daily slot expires.
    expect(limiter.take("10.0.0.4", t0 + DAY_MS + 1, opts)).toEqual({ allowed: true });
  });

  it("applies no limit outside production (preview and local runs)", () => {
    const limiter = new AiRateLimiter();
    const opts = { isProduction: false, limitPerHour: 1, dailyCap: 1 };
    const t0 = 1_700_000_000_000;

    for (let i = 0; i < 25; i += 1) {
      expect(limiter.take("127.0.0.1", t0 + i, opts)).toEqual({ allowed: true });
    }
  });
});
