/**
 * Corner enumeration for worst-case analysis.
 * A corner picks the minimum or the maximum of every toleranced quantity.
 */
import type { Interval } from "./interval";

export interface Quantity {
  name: string;
  range: Interval;
}

export type Corner = { [quantity: string]: number };

/** Most quantities one constraint may depend on: 2^12 = 4096 corners. */
export const MAX_QUANTITIES = 12;

/**
 * All corners of the given quantities. A quantity whose min equals its max has one
 * choice, so it does not double the count. Order is fixed: quantity 0 changes fastest,
 * minimum before maximum.
 *
 * Throws RangeError for more than MAX_QUANTITIES quantities, a duplicate name or a NaN bound.
 */
export function corners(quantities: readonly Quantity[]): Corner[] {
  if (quantities.length > MAX_QUANTITIES) {
    throw new RangeError(
      `corners: ${quantities.length} quantities, the limit is ${MAX_QUANTITIES}`,
    );
  }
  const seen = new Set<string>();
  for (const q of quantities) {
    if (seen.has(q.name)) throw new RangeError(`corners: duplicate quantity ${q.name}`);
    seen.add(q.name);
    if (Number.isNaN(q.range.min) || Number.isNaN(q.range.max)) {
      throw new RangeError(`corners: NaN bound in ${q.name}`);
    }
  }
  const choices = quantities.map((q) =>
    q.range.min === q.range.max ? [q.range.min] : [q.range.min, q.range.max],
  );
  let out: Corner[] = [{}];
  for (let i = 0; i < quantities.length; i++) {
    const name = quantities[i].name;
    const next: Corner[] = [];
    // Later quantities are the outer loop so quantity 0 varies fastest.
    for (const value of choices[i]) {
      for (const base of out) next.push({ ...base, [name]: value });
    }
    out = next;
  }
  return out;
}

/** Number of corners `corners` would return, without building them. */
export function cornerCount(quantities: readonly Quantity[]): number {
  let n = 1;
  for (const q of quantities) if (q.range.min !== q.range.max) n *= 2;
  return n;
}
