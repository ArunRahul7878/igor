import { describe, expect, it } from "vitest";
import { corners, cornerCount, MAX_QUANTITIES } from "./corners";
import type { Quantity } from "./corners";
import {
  add,
  contains,
  div,
  hull,
  interval,
  mul,
  outward,
  roundMaxUp,
  roundMinDown,
  sub,
  withTolerance,
} from "./interval";

describe("interval arithmetic", () => {
  it("orders bounds and rejects NaN", () => {
    expect(interval(3, 1)).toEqual({ min: 1, max: 3 });
    expect(() => interval(NaN, 1)).toThrow(RangeError);
  });

  it("adds, subtracts and multiplies", () => {
    const a = interval(1, 2);
    const b = interval(-3, 4);
    expect(add(a, b)).toEqual({ min: -2, max: 6 });
    expect(sub(a, b)).toEqual({ min: -3, max: 5 });
    expect(mul(a, b)).toEqual({ min: -6, max: 8 });
  });

  it("divides, and fails closed when the divisor contains 0", () => {
    expect(div(interval(2, 4), interval(1, 2))).toEqual({ min: 1, max: 4 });
    expect(div(interval(1, 1), interval(-1, 1))).toEqual({ min: -Infinity, max: Infinity });
  });

  it("hull and contains", () => {
    expect(hull(interval(0, 1), interval(3, 4))).toEqual({ min: 0, max: 4 });
    expect(contains(interval(0, 1), 1)).toBe(true);
    expect(contains(interval(0, 1), 1.0001)).toBe(false);
  });

  it("rounds toward safety and widens outward", () => {
    expect(roundMaxUp(3.2751, 3)).toBe(3.276);
    expect(roundMinDown(2.4758, 3)).toBe(2.475);
    const o = outward(interval(2, 3));
    expect(o.min).toBeLessThan(2);
    expect(o.max).toBeGreaterThan(3);
  });
});

describe("2.2k over 3.3k divider, 5 % resistors, rail 4.3 to 5.25 V", () => {
  // R1 = 2.2k +-5 % = [2090, 2310]; R2 = 3.3k +-5 % = [3135, 3465]; Vin = [4.3, 5.25].
  // tap = Vin * R2 / (R1 + R2).
  // Highest: Vin 5.25, R1 2090, R2 3465 -> 5.25 * 3465 / 5555 = 3.2747 V.
  // Lowest:  Vin 4.3,  R1 2310, R2 3135 -> 4.3 * 3135 / 5445 = 2.4758 V.
  const quantities: Quantity[] = [
    { name: "vin", range: interval(4.3, 5.25) },
    { name: "r1", range: withTolerance(2200, 5) },
    { name: "r2", range: withTolerance(3300, 5) },
  ];

  it("brute force over the 8 corners gives 2.476 to 3.275 V", () => {
    const taps = corners(quantities).map((c) => (c.vin * c.r2) / (c.r1 + c.r2));
    expect(taps).toHaveLength(8);
    expect(Math.min(...taps)).toBeCloseTo(2.4758, 3);
    expect(Math.max(...taps)).toBeCloseTo(3.2747, 3);
  });

  it("interval arithmetic encloses every corner (it may be wider)", () => {
    const [vin, r1, r2] = quantities.map((q) => q.range);
    const tap = mul(vin, div(r2, add(r1, r2)));
    for (const c of corners(quantities)) {
      expect(contains(tap, (c.vin * c.r2) / (c.r1 + c.r2))).toBe(true);
    }
  });
});

describe("corners", () => {
  const q = (name: string, a: number, b: number): Quantity => ({ name, range: interval(a, b) });

  it("returns 2^n distinct corners", () => {
    for (let n = 0; n <= 5; n++) {
      const qs = Array.from({ length: n }, (_, i) => q(`q${i}`, 0, 1));
      const result = corners(qs);
      expect(result).toHaveLength(2 ** n);
      expect(new Set(result.map((c) => JSON.stringify(c))).size).toBe(2 ** n);
      expect(cornerCount(qs)).toBe(2 ** n);
    }
  });

  it("does not double a fixed quantity", () => {
    expect(corners([q("a", 1, 1), q("b", 0, 1)])).toHaveLength(2);
  });

  it("accepts exactly 12 quantities and throws above 12", () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => q(`q${i}`, 0, 1));
    expect(MAX_QUANTITIES).toBe(12);
    expect(corners(make(12))).toHaveLength(4096);
    expect(() => corners(make(13))).toThrow(RangeError);
  });

  it("rejects duplicate names and NaN bounds", () => {
    expect(() => corners([q("a", 0, 1), q("a", 0, 1)])).toThrow(RangeError);
    expect(() => corners([{ name: "a", range: { min: NaN, max: 1 } }])).toThrow(RangeError);
  });
});
