/**
 * Counterexamples from src/lab/meter.test.ts, Property 11 (series and parallel
 * resistance), found by the gate-keeper agent on 2026-11-29.
 *
 * The property draws resistors from 1 ohm to 9.99 Mohm. The meter used to read
 * resistance by a dense nodal solve, which loses about 1e-9 of the answer to
 * cancellation when one chain holds values seven decades apart, so the
 * agreement bound of 1e-9 failed for some seeds only (every run draws a new
 * seed). Fixed by a star-mesh reduction in `ohmsBetween` (src/lab/meter.ts).
 *
 * - Seeds 3, 8, 11, 21, 25, 31, 40 of "series: nominal is the sum" failed every
 *   time; shrunk: 1.55, 1, 1000, 3 020 000 and 1 ohm in series (1% each),
 *   relative error 1.002e-9 against the sum.
 * - Director's report: [[1 ohm, 1%], [1 ohm, 10%], [4.86 Mohm, 10%]], fails about
 *   one run in three; pinned here in series and in parallel.
 *
 * The bound is the one in the property, unchanged.
 */
import { describe, expect, it } from "vitest";
import { measure } from "../../../src/lab";
import type { Circuit, Element } from "../../../src/lab";

const REL = 1e-9;
type Rs = readonly (readonly [ohms: number, tol: number])[];

function build(rs: Rs, series: boolean): { c: Circuit; from: string; to: string } {
  const elements: Element[] = rs.map(([ohms, tol], i) => ({
    kind: "resistor",
    id: `R${i}`,
    ref: `R${i}`,
    a: series ? `n${i}` : "p",
    b: series ? `n${i + 1}` : "q",
    ohms,
    tolerance_pct: tol,
  }));
  const nodes = new Set<string>(["gnd"]);
  for (const e of elements) if (e.kind === "resistor") nodes.add(e.a).add(e.b);
  const c: Circuit = { nodes: [...nodes].sort(), elements, missing: [], reference: "gnd", board: null, powered: false };
  return series ? { c, from: "n0", to: `n${rs.length}` } : { c, from: "p", to: "q" };
}

const near = (got: number, want: number) => Math.abs(got - want) <= REL * Math.abs(want);

function check(rs: Rs, series: boolean) {
  const { c, from, to } = build(rs, series);
  const r = measure(c, from, to, "resistance");
  if (r.kind !== "resistance" || r.state !== "value") throw new Error(JSON.stringify(r));
  const combine = (f: (o: number, t: number) => number) => (series ? rs.reduce((s, [o, t]) => s + f(o, t), 0) : 1 / rs.reduce((s, [o, t]) => s + 1 / f(o, t), 0));
  expect(near(r.nominal_ohm, combine((o) => o))).toBe(true);
  expect(near(r.min_ohm, combine((o, t) => o * (1 - t / 100)))).toBe(true);
  expect(near(r.max_ohm, combine((o, t) => o * (1 + t / 100)))).toBe(true);
}

describe("meter resistance counterexamples (seven decades in one network)", () => {
  const chain: Rs = [[1.55, 1], [1, 1], [1000, 1], [3020000, 1], [1, 1]];
  const reported: Rs = [[1, 1], [1, 10], [4860000, 10]];
  it("series 1.55, 1, 1000, 3.02M, 1 ohm (seeds 3, 8, 11, 21, 25, 31, 40)", () => check(chain, true));
  it("series 1, 1, 4.86M ohm (director's report)", () => check(reported, true));
  it("parallel 1, 1, 4.86M ohm (director's report)", () => check(reported, false));
  it("every order of the reported resistors", () => {
    const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const p of perms) {
      check(p.map((i) => reported[i]), true);
      check(p.map((i) => reported[i]), false);
    }
  });
});
