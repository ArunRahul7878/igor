/**
 * Feature: virtual-lab, Property 4: L1 Agreement
 * **Validates: Requirements 6.3, 15.1, 15.2, 15.3**
 *
 * Wherever the rules' naive meter (`readProbes` / `evaluateGate`, public
 * src/rules entry, used in this test only) gives a decided reading, the lab's
 * solver-backed meter gives the same decided reading. `undecided` is skipped.
 * Mapping (design.md, "Mapping from the connectivity stand-in to the solver"):
 * continuity true/false ↔ beep/no-beep; resistance 0 ↔ 0 ohm, Infinity ↔ OL,
 * an interval ↔ the same interval; diode conducts/blocks ↔ a drop/OL.
 *
 * The circuits are the naive meter's own `Circuit` shape (connection edges,
 * resistors with a value interval, diodes), converted to a lab circuit here.
 *
 * Two known disagreements, where the naive meter decides a reading a real meter
 * does not show (counterexamples pinned in
 * tests/fixtures/counterexamples/l1-naive-meter-disagreements.test.ts, seeds 4
 * and 5; reported to the director for a rules bugfix spec, not fixed here):
 *   1. diode mode, a reversed diode across the probes while another path (a
 *      resistor, or resistors and forward diodes) also joins them: the naive
 *      meter says "blocks", a meter reads that path's drop at its test current;
 *   2. continuity across a resistor below the beep threshold: the naive meter
 *      says "not the same net", a meter beeps.
 * Case 1 is recognised by `naiveIgnoresShunt` and counted, not compared; case 2
 * is outside the generated circuits (L1_MIN_OHM), except that resistors in
 * parallel can still total under the threshold: `naiveIgnoresLowResistance`
 * recognises that (counterexample 3, seed -2107359540, pinned in the same
 * fixture file) and does not compare it. Every other decided reading is compared.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BEEP_OHM, measure } from "../../src/lab";
import type { Circuit as LabCircuit, Element, MeterMode, Reading } from "../../src/lab";
import { readProbes } from "../../src/rules";
import type { Circuit as RulesCircuit, Reading as RulesReading } from "../../src/rules";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

/** Relative agreement of two resistance bounds (float rounding only). */
const L1_REL_TOL = 1e-9;
/**
 * Smallest resistor in the generated circuits. Below the meter's beep threshold a
 * real meter beeps across a resistor while the naive meter reports "not the same
 * net"; that case is a known disagreement, pinned in its own example below.
 */
const L1_MIN_OHM = BEEP_OHM * 2;

const real = loadRealLibrary();
const vf = (real.library.partCards.get("led-5mm")!.card.interface as { forward_voltage_v: { min: number; typ: number; max: number } }).forward_voltage_v;

const NODES = ["rail:GND", "rail:3V3", "board:D26", "part:R1.1", "part:R1.2", "part:LED1.A", "part:LED1.K", "part:U1.1"];

const arbNode = fc.constantFrom(...NODES);
const arbOhms = fc.tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 100, max: 999 })).map(([e, m]) => (m / 100) * 10 ** e).filter((r) => r >= L1_MIN_OHM);

const arbRulesCircuit: fc.Arbitrary<RulesCircuit> = fc.record({
  edges: fc.array(fc.tuple(arbNode, arbNode), { maxLength: 5 }).map((es) => es.map(([a, b], index) => ({ a, b, index }))),
  resistors: fc.array(
    fc.record({ a: arbNode, b: arbNode, ohms: arbOhms, tol: fc.constantFrom(1, 5) }),
    { maxLength: 4 },
  ).map((rs) => rs.map((r, i) => ({ ref: `R${i}`, a: r.a, b: r.b, min: r.ohms * (1 - r.tol / 100), max: r.ohms * (1 + r.tol / 100) }))),
  diodes: fc.array(fc.tuple(arbNode, arbNode), { maxLength: 3 }).map((ds) => ds.map(([anode, cathode], i) => ({ ref: `D${i}`, anode, cathode }))),
});

function toLab(c: RulesCircuit): LabCircuit {
  const elements: Element[] = [
    ...c.edges.map((e, i) => ({ kind: "wire" as const, id: `E${i}`, a: e.a, b: e.b })),
    ...c.resistors.map((r) => {
      const ohms = (r.min + r.max) / 2;
      return { kind: "resistor" as const, id: r.ref, ref: r.ref, a: r.a, b: r.b, ohms, tolerance_pct: ((r.max - r.min) / (r.max + r.min)) * 100 };
    }),
    ...c.diodes.map((d) => ({ kind: "diode" as const, id: d.ref, ref: d.ref, anode: d.anode, cathode: d.cathode, vf_v: vf, led: true })),
  ];
  return { nodes: [...NODES].sort(), elements, missing: [], reference: null, board: null, powered: false };
}

const close = (a: number, b: number) => a === b || Math.abs(a - b) <= L1_REL_TOL * Math.max(Math.abs(a), Math.abs(b));

/** The lab reading expressed as the naive meter's decided reading, or null when it has no such form. */
function same(naive: RulesReading, lab: Reading): boolean {
  switch (naive.kind) {
    case "continuity":
      return lab.kind === "continuity" && (lab.state === "beep") === naive.value;
    case "diode":
      return lab.kind === "diode" && (lab.state === "drop") === naive.conducts;
    case "resistance":
      if (lab.kind !== "resistance") return false;
      if (naive.max === Infinity) return lab.state === "OL";
      return lab.state === "value" && close(lab.min_ohm, naive.min) && close(lab.max_ohm, naive.max);
    default:
      return true;
  }
}

/**
 * True when some path other than a reversed diode joins red to black: edges and
 * resistors either way, diodes only from anode to cathode (test-local search).
 */
function otherPath(c: RulesCircuit, red: string, black: string): boolean {
  const steps: [string, string][] = [
    ...c.edges.flatMap((e) => [[e.a, e.b], [e.b, e.a]] as [string, string][]),
    ...c.resistors.flatMap((r) => [[r.a, r.b], [r.b, r.a]] as [string, string][]),
    ...c.diodes.map((d) => [d.anode, d.cathode] as [string, string]),
  ];
  const seen = new Set([red]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [a, b] of steps) {
      if (seen.has(a) && !seen.has(b)) {
        seen.add(b);
        grew = true;
      }
    }
  }
  return seen.has(black);
}

/** Known disagreement 1: the naive diode reading says "blocks" while another path conducts from red to black. */
function naiveIgnoresShunt(naive: RulesReading, c: RulesCircuit, red: string, black: string): boolean {
  return naive.kind === "diode" && !naive.conducts && otherPath(c, red, black);
}

/**
 * Known disagreement 2, reached through parallel resistors: the naive meter says "not the same
 * net" for continuity while some path joins the probes whose resistance can be under the beep
 * threshold (all the resistors in parallel is the floor), so a real meter beeps or cannot decide.
 */
function naiveIgnoresLowResistance(naive: RulesReading, c: RulesCircuit, red: string, black: string): boolean {
  if (naive.kind !== "continuity" || naive.value) return false;
  if (c.resistors.length === 0 || !otherPath(c, red, black)) return false;
  const floor = 1 / c.resistors.reduce((sum, r) => sum + 1 / r.min, 0);
  return floor <= BEEP_OHM * (1 + L1_REL_TOL);
}

describe("Property 4 (L1): the solver agrees with the rules' naive meter wherever it decides", () => {
  it("same decided reading on every circuit, probe pair and mode", { timeout: 60000 }, () => {
    let compared = 0;
    fc.assert(
      fc.property(arbRulesCircuit, arbNode, arbNode, fc.constantFrom<MeterMode>("continuity", "resistance", "diode"), (circuit, red, black, mode) => {
        const naive = readProbes(mode as "continuity" | "resistance" | "diode", red, black, circuit);
        if (naive.kind === "undecided") return;
        if (naiveIgnoresShunt(naive, circuit, red, black)) return;
        if (naiveIgnoresLowResistance(naive, circuit, red, black)) return;
        compared++;
        const lab = measure(toLab(circuit), red, black, mode);
        expect(lab.simulated).toBe(true);
        expect(same(naive, lab), `naive ${JSON.stringify(naive)} vs lab ${JSON.stringify(lab)}`).toBe(true);
      }),
      fcParams(),
    );
    expect(compared).toBeGreaterThan(0);
  });
});
