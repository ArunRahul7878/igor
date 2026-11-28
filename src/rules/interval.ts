/**
 * Interval helpers. A quantity with a tolerance is a closed interval [min, max].
 * A limit check compares the interval's worst end. Never compare floats with ===.
 *
 * Operations are exact (no hidden widening). `outward` and the rounding helpers
 * move results toward safety: maximums up, minimums down.
 */

/** Decimal places kept in reports. Fine enough for millivolts and microamps. */
export const REPORT_DECIMALS = 6;

export interface Interval {
  min: number;
  max: number;
}

/** Relative size of one rounding step used when comparing and widening. */
const REL_EPS = Number.EPSILON * 8;

export function interval(a: number, b: number): Interval {
  if (Number.isNaN(a) || Number.isNaN(b)) {
    throw new RangeError("interval: NaN bound");
  }
  return a <= b ? { min: a, max: b } : { min: b, max: a };
}

export function point(v: number): Interval {
  return interval(v, v);
}

/** Nominal value with a symmetric percentage tolerance. */
export function withTolerance(nominal: number, tolerancePct: number): Interval {
  const t = Math.abs(tolerancePct) / 100;
  return interval(nominal * (1 - t), nominal * (1 + t));
}

export function add(a: Interval, b: Interval): Interval {
  return { min: a.min + b.min, max: a.max + b.max };
}

export function sub(a: Interval, b: Interval): Interval {
  return { min: a.min - b.max, max: a.max - b.min };
}

export function mul(a: Interval, b: Interval): Interval {
  const p = [a.min * b.min, a.min * b.max, a.max * b.min, a.max * b.max];
  return { min: Math.min(...p), max: Math.max(...p) };
}

/**
 * Division. A divisor interval that contains 0 gives the widest interval
 * (-Infinity, Infinity), so a check built on it fails closed.
 */
export function div(a: Interval, b: Interval): Interval {
  if (b.min <= 0 && b.max >= 0) {
    return { min: -Infinity, max: Infinity };
  }
  return mul(a, { min: 1 / b.max, max: 1 / b.min });
}

/** Smallest interval containing both. */
export function hull(a: Interval, b: Interval): Interval {
  return { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
}

export function hullAll(items: readonly Interval[]): Interval {
  if (items.length === 0) throw new RangeError("hullAll: empty list");
  return items.reduce(hull);
}

/** True when `v` lies in [min, max]. */
export function contains(i: Interval, v: number): boolean {
  return v >= i.min && v <= i.max;
}

/** True when `inner` lies completely inside `outer`. */
export function containsInterval(outer: Interval, inner: Interval): boolean {
  return inner.min >= outer.min && inner.max <= outer.max;
}

/** True when the two intervals share at least one point. */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.min <= b.max && b.min <= a.max;
}

export function width(i: Interval): number {
  return i.max - i.min;
}

/** Widen by a few units in the last place on each side. For results that must never be too small. */
export function outward(i: Interval): Interval {
  return {
    min: i.min - Math.abs(i.min) * REL_EPS,
    max: i.max + Math.abs(i.max) * REL_EPS,
  };
}

/** Round a maximum up to `decimals` places. */
export function roundMaxUp(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.ceil(value * f - REL_EPS * Math.abs(value * f)) / f;
}

/** Round a minimum down to `decimals` places. */
export function roundMinDown(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.floor(value * f + REL_EPS * Math.abs(value * f)) / f;
}

/** Round an interval outward to `decimals` places. */
export function roundOutward(i: Interval, decimals: number): Interval {
  return { min: roundMinDown(i.min, decimals), max: roundMaxUp(i.max, decimals) };
}

/** Margin of a value below an upper limit, rounded down. Negative when the limit is exceeded. */
export function marginBelow(limit: number, worstMax: number, decimals: number): number {
  return roundMinDown(limit - worstMax, decimals);
}

/** Margin of a value above a lower limit, rounded down. Negative when the limit is missed. */
export function marginAbove(worstMin: number, limit: number, decimals: number): number {
  return roundMinDown(worstMin - limit, decimals);
}
