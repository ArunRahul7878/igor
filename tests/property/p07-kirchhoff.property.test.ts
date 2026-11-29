/**
 * Feature: virtual-lab, Property 1: P7 Kirchhoff's current law
 * **Validates: Requirements 4.1, 4.3, 4.5, 12.1, 12.2, 12.3, 12.5**
 *
 * Oracle, written apart from src/lab/solve.ts: branch currents by Ohm's law from
 * the solved node voltages; source currents from the node balance by peeling
 * the source forest from its leaves (never read from the solver's source
 * variables, which are only compared afterwards); singularity and floating
 * nodes from a separate graph check.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { solveDC } from "../../src/lab";
import type { Circuit, Element } from "../../src/lab";
import { arbResistorNetwork, arbSingularNetwork } from "./arbitraries/arb-resistor-network";
import type { ResistorNetwork } from "./arbitraries/arb-resistor-network";
import { fcParams } from "./helpers/fc-config";

/** KCL tolerance, relative to the largest branch current at the node. Not widened to make a case pass. */
const KCL_REL_TOL = 1e-6;
/** Absolute floor of the KCL tolerance, in mA (one picoamp). */
const KCL_ABS_FLOOR_MA = 1e-9;
/** A source's terminal voltage must match its value to this, relative to max(1 V, |v|). */
const SOURCE_REL_TOL = 1e-9;

function toCircuit(net: ResistorNetwork): Circuit {
  const elements: Element[] = [
    ...net.wires.map((w, i) => ({ kind: "wire" as const, id: `W${i}`, a: w.a, b: w.b })),
    ...net.resistors.map((r, i) => ({ kind: "resistor" as const, id: `R${i}`, ref: `R${i}`, a: r.a, b: r.b, ohms: r.ohms, tolerance_pct: 0 })),
    ...net.sources.map((s, i) => ({ kind: "vsource" as const, id: `V${i}`, plus: s.plus, minus: s.minus, v: { min: s.v, typ: s.v, max: s.v } })),
  ];
  return { nodes: [...net.nodes].sort(), elements, missing: [], reference: net.reference, board: null, powered: true };
}

/** Test-local union-find. */
function groupsOf(nodes: string[], pairs: [string, string][]): Map<string, string> {
  const parent = new Map(nodes.map((n) => [n, n]));
  const find = (x: string): string => {
    while (parent.get(x) !== x) x = parent.get(x) as string;
    return x;
  };
  for (const [a, b] of pairs) parent.set(find(a), find(b));
  return new Map(nodes.map((n) => [n, find(n)]));
}

interface OracleView {
  group: Map<string, string>;
  inRefComponent: Set<string>;
  singular: boolean;
}

function oracle(net: ResistorNetwork): OracleView {
  const group = groupsOf(net.nodes, net.wires.map((w) => [w.a, w.b]));
  const g = (n: string) => group.get(n) as string;
  const adj = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    adj.set(g(a), [...(adj.get(g(a)) ?? []), g(b)]);
    adj.set(g(b), [...(adj.get(g(b)) ?? []), g(a)]);
  };
  for (const r of net.resistors) link(r.a, r.b);
  for (const s of net.sources) link(s.plus, s.minus);
  const inRefComponent = new Set([g(net.reference)]);
  const stack = [g(net.reference)];
  while (stack.length > 0) {
    for (const nx of adj.get(stack.pop() as string) ?? []) {
      if (!inRefComponent.has(nx)) {
        inRefComponent.add(nx);
        stack.push(nx);
      }
    }
  }
  // Singular iff the sources of the reference's component contain a loop (a self-loop is a shorted source).
  const live = net.sources.filter((s) => inRefComponent.has(g(s.plus)));
  const forest = new Map<string, string>();
  const find = (x: string): string => {
    while (forest.has(x) && forest.get(x) !== x) x = forest.get(x) as string;
    return x;
  };
  let singular = false;
  for (const s of live) {
    const a = find(g(s.plus));
    const b = find(g(s.minus));
    if (a === b) singular = true;
    else forest.set(a, b);
  }
  return { group, inRefComponent, singular };
}

function checkSolved(net: ResistorNetwork): void {
  const view = oracle(net);
  const result = solveDC(toCircuit(net));
  if (!result.ok) {
    expect(result.reason, result.detail).toBe("SINGULAR");
    expect(view.singular, `solver says ${result.reason} but the oracle finds no source loop`).toBe(true);
    return;
  }
  expect(view.singular, "oracle finds a source loop but the solver returned a solution").toBe(false);
  const g = (n: string) => view.group.get(n) as string;
  const sol = result.solution;
  // Floating nodes are exactly those outside the reference's component.
  expect([...sol.floating].sort()).toEqual(net.nodes.filter((n) => !view.inRefComponent.has(g(n))).sort());
  const V = (n: string): number => {
    const v = sol.voltages.get(n);
    if (v === undefined) throw new Error(`no voltage for solved node ${n}`);
    return v;
  };
  expect(V(net.reference)).toBe(0);

  // Ohm's law currents in mA, leaving each group.
  const leaving = new Map<string, number>();
  const largest = new Map<string, number>();
  const note = (grp: string, ma: number) => {
    leaving.set(grp, (leaving.get(grp) ?? 0) + ma);
    largest.set(grp, Math.max(largest.get(grp) ?? 0, Math.abs(ma)));
  };
  for (const r of net.resistors) {
    if (!view.inRefComponent.has(g(r.a))) continue;
    const ma = ((V(r.a) - V(r.b)) / r.ohms) * 1000;
    note(g(r.a), ma);
    note(g(r.b), -ma);
  }
  // Source voltages hold.
  const live = net.sources.map((s, i) => ({ ...s, id: `V${i}` })).filter((s) => view.inRefComponent.has(g(s.plus)));
  for (const s of live) {
    expect(Math.abs(V(s.plus) - V(s.minus) - s.v)).toBeLessThanOrEqual(SOURCE_REL_TOL * Math.max(1, Math.abs(s.v)));
  }
  // Peel the source forest: a group with one unresolved source fixes that source's current.
  const current = new Map<string, number>(); // mA delivered out of plus into the circuit
  let open = [...live];
  for (let guard = 0; open.length > 0 && guard < 1000; guard++) {
    const count = new Map<string, number>();
    for (const s of open) for (const grp of [g(s.plus), g(s.minus)]) count.set(grp, (count.get(grp) ?? 0) + 1);
    const leaf = open.find((s) => count.get(g(s.plus)) === 1 || count.get(g(s.minus)) === 1);
    if (leaf === undefined) throw new Error("source forest has a loop the oracle missed");
    const atPlus = count.get(g(leaf.plus)) === 1;
    const grp = atPlus ? g(leaf.plus) : g(leaf.minus);
    const balance = leaving.get(grp) ?? 0;
    // At plus: balance - delivered = 0. At minus: balance + delivered = 0.
    const delivered = atPlus ? balance : -balance;
    current.set(leaf.id, delivered);
    note(g(leaf.plus), -delivered);
    note(g(leaf.minus), delivered);
    open = open.filter((s) => s !== leaf);
  }
  // Kirchhoff's current law at every solved group.
  for (const [grp, sum] of leaving) {
    const tol = KCL_REL_TOL * (largest.get(grp) ?? 0) + KCL_ABS_FLOOR_MA;
    expect(Math.abs(sum), `KCL at ${grp}`).toBeLessThanOrEqual(tol);
  }
  // The solver's own source currents agree with the oracle's.
  for (const [id, ma] of current) {
    const got = sol.branchCurrentsMa.get(id);
    expect(got).toBeDefined();
    expect(Math.abs((got as number) - ma)).toBeLessThanOrEqual(KCL_REL_TOL * Math.max(...largest.values(), 0) + KCL_ABS_FLOOR_MA);
  }
}

describe("Property 1 (P7): Kirchhoff's current law on random resistor networks", () => {
  it("currents into every solved node sum to zero; a reason only for a truly singular network", { timeout: 60000 }, () => {
    fc.assert(fc.property(arbResistorNetwork(), checkSolved), fcParams());
  });

  it("networks made singular on purpose return SINGULAR, never a reading, never a throw", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbSingularNetwork(), (net) => {
        expect(oracle(net).singular).toBe(true);
        const r = solveDC(toCircuit(net));
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.reason).toBe("SINGULAR");
      }),
      fcParams(),
    );
  });
});
