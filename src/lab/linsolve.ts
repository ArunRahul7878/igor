/**
 * Dense linear solve by Gaussian elimination with partial pivoting.
 * Pure, no dependency. Never throws on a singular system: it says so.
 */

/**
 * A pivot smaller than this, relative to the largest entry of the matrix, is
 * taken as zero and the system is reported singular. Numerical limit, not an
 * electrical value: well above double rounding for the matrices the lab builds
 * (conductances from 1e-7 S to 1 S), well below any real pivot.
 */
export const PIVOT_EPS = 1e-13;

export type LinearResult = { ok: true; x: number[] } | { ok: false; reason: "SINGULAR"; row: number };

/** Solves `a x = b`. Copies its inputs; never mutates them. */
export function solveLinear(a: readonly (readonly number[])[], b: readonly number[]): LinearResult {
  const n = b.length;
  const m = a.map((row) => [...row]);
  const r = [...b];
  let scale = 0;
  for (const row of m) for (const v of row) scale = Math.max(scale, Math.abs(v));
  if (n === 0) return { ok: true, x: [] };
  if (scale === 0) return { ok: false, reason: "SINGULAR", row: 0 };
  const eps = PIVOT_EPS * scale;
  for (let col = 0; col < n; col++) {
    let best = col;
    for (let i = col + 1; i < n; i++) if (Math.abs(m[i][col]) > Math.abs(m[best][col])) best = i;
    if (!(Math.abs(m[best][col]) > eps)) return { ok: false, reason: "SINGULAR", row: col };
    if (best !== col) {
      [m[best], m[col]] = [m[col], m[best]];
      [r[best], r[col]] = [r[col], r[best]];
    }
    const p = m[col][col];
    for (let i = col + 1; i < n; i++) {
      const f = m[i][col] / p;
      if (f === 0) continue;
      for (let j = col; j < n; j++) m[i][j] -= f * m[col][j];
      r[i] -= f * r[col];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = r[i];
    for (let j = i + 1; j < n; j++) s -= m[i][j] * x[j];
    x[i] = s / m[i][i];
  }
  if (x.some((v) => !Number.isFinite(v))) return { ok: false, reason: "SINGULAR", row: n - 1 };
  return { ok: true, x };
}
