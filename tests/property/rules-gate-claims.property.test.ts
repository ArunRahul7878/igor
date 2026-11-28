import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORBoardProfile, IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { buildCircuit, buildFaults, gateClaims } from "../../src/rules/gates/coverage";
import type { Circuit } from "../../src/rules/gates/evaluate";
import { resolvePlan } from "../../src/rules/resolve";
import type { GateRequirement } from "../../src/rules/types";
import { arbFault, arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 19: Gate claims are sound
/**
 * **Validates: Requirements 16.10, 16.11**
 *
 * (a) Soundness. Whenever the code says a gate claims a fault, an independent meter
 *     written in this file must read the gate's expected value on the circuit as built,
 *     and a decided reading, disjoint from the expected one, on the faulted circuit.
 *     A claim is never made from an undecided reading, and never by a powered or
 *     self-test gate.
 * (b) Fail closed. Every damage fault that no part-alone or unpowered gate claims
 *     (by the oracle) gets a GATE_COVERAGE_GAP, and no GATE_COVERAGE_GAP is raised
 *     for a fault the oracle says is claimed.
 *
 * Oracle: a naive meter. A depth-first walk over the circuit's edges labels nets;
 * continuity, resistance and diode readings are read from those labels. It does not
 * import Nets, evaluateGate, readingMatches or readingDisjoint.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const board: IGORBoardProfile = real.boards[0];

// ---------------------------------------------------------------- naive meter

type Expect = NonNullable<GateRequirement["check"]["expect"]>;
type Naive =
  | { kind: "undecided" }
  | { kind: "continuity"; value: boolean }
  | { kind: "diode"; conducts: boolean }
  | { kind: "resistance"; min: number; max: number };

/** Net label of every node, by depth-first walk. Unknown nodes are alone in their net. */
function label(circuit: Circuit): (node: string) => string {
  const adjacent = new Map<string, string[]>();
  const add = (x: string, y: string): void => {
    if (!adjacent.has(x)) adjacent.set(x, []);
    (adjacent.get(x) as string[]).push(y);
  };
  for (const e of circuit.edges) {
    add(e.a, e.b);
    add(e.b, e.a);
  }
  const net = new Map<string, string>();
  for (const start of [...adjacent.keys()].sort()) {
    if (net.has(start)) continue;
    const stack = [start];
    net.set(start, start);
    while (stack.length > 0) {
      const here = stack.pop() as string;
      for (const there of adjacent.get(here) ?? []) {
        if (!net.has(there)) {
          net.set(there, start);
          stack.push(there);
        }
      }
    }
  }
  return (node) => net.get(node) ?? `alone:${node}`;
}

function nodeOfProbe(probe: string, ref: string | null): string | null {
  const colon = probe.indexOf(":");
  if (colon < 0) return null;
  const kind = probe.slice(0, colon);
  const rest = probe.slice(colon + 1);
  if (kind === "ref") return `part:${rest}`;
  if (kind === "pin") return ref === null ? null : `part:${ref}.${rest}`;
  if (kind === "board") {
    const rail = board.power.rails.find((r) => r.pin.toLowerCase() === rest.toLowerCase());
    if (rail !== undefined) return `rail:${rail.provides}`;
    const pin = board.pins.find((p) => p.label.toLowerCase() === rest.toLowerCase());
    return `board:${pin === undefined ? rest : pin.label}`;
  }
  return null;
}

const labels = new WeakMap<Circuit, (node: string) => string>();

function measure(gate: GateRequirement, circuit: Circuit): Naive {
  const red = nodeOfProbe(gate.check.red, gate.ref);
  const black = nodeOfProbe(gate.check.black, gate.ref);
  if (red === null || black === null) return { kind: "undecided" };
  let net = labels.get(circuit);
  if (net === undefined) {
    net = label(circuit);
    labels.set(circuit, net);
  }
  const a = net(red);
  const b = net(black);
  if (gate.check.mode === "continuity") return { kind: "continuity", value: a === b };

  if (gate.check.mode === "diode") {
    if (a === b) return { kind: "diode", conducts: true };
    let reverse = false;
    for (const d of circuit.diodes) {
      if (net(d.anode) === a && net(d.cathode) === b) return { kind: "diode", conducts: true };
      if (net(d.anode) === b && net(d.cathode) === a) reverse = true;
    }
    return reverse ? { kind: "diode", conducts: false } : { kind: "undecided" };
  }

  if (gate.check.mode === "resistance") {
    if (a === b) return { kind: "resistance", min: 0, max: 0 };
    const direct = circuit.resistors.filter((r) => {
      const x = net(r.a);
      const y = net(r.b);
      return (x === a && y === b) || (x === b && y === a);
    });
    // Any other route between the two nets makes the reading ambiguous.
    const others: Array<[string, string]> = [];
    for (const r of circuit.resistors) if (!direct.includes(r)) others.push([net(r.a), net(r.b)]);
    for (const d of circuit.diodes) others.push([net(d.anode), net(d.cathode)]);
    const reach = new Set<string>([a]);
    for (let changed = true; changed; ) {
      changed = false;
      for (const [x, y] of others) {
        if (reach.has(x) !== reach.has(y)) {
          reach.add(x);
          reach.add(y);
          changed = true;
        }
      }
    }
    if (reach.has(b)) return { kind: "undecided" };
    if (direct.length === 0) return { kind: "resistance", min: Infinity, max: Infinity };
    if (direct.some((r) => !(r.min > 0))) return { kind: "undecided" };
    const par = (pick: (r: (typeof direct)[number]) => number): number =>
      1 / direct.reduce((sum, r) => sum + 1 / pick(r), 0);
    return { kind: "resistance", min: par((r) => r.min), max: par((r) => r.max) };
  }
  return { kind: "undecided" };
}

function wantsContinuity(expect: Expect & { state: string }): boolean {
  return expect.state === "continuity";
}

function inside(reading: Naive, expect: Expect): boolean {
  if ("state" in expect) {
    if (reading.kind === "continuity") return reading.value === wantsContinuity(expect);
    if (reading.kind === "diode") return reading.conducts === wantsContinuity(expect);
    return false;
  }
  return reading.kind === "resistance" && reading.min >= expect.min && reading.max <= expect.max;
}

function apart(reading: Naive, expect: Expect): boolean {
  if ("state" in expect) {
    if (reading.kind === "continuity") return reading.value !== wantsContinuity(expect);
    if (reading.kind === "diode") return reading.conducts !== wantsContinuity(expect);
    return false;
  }
  return reading.kind === "resistance" && (reading.max < expect.min || reading.min > expect.max);
}

const protects = (g: GateRequirement): boolean => g.phase === "part-alone" || g.phase === "unpowered";

/** The oracle's own claim: protection phase, names the class, normal reading inside, faulted reading apart. */
function oracleClaims(g: GateRequirement, base: Circuit, faulted: Circuit, klass: string): boolean {
  const expect = g.check.expect;
  if (!protects(g) || expect === undefined) return false;
  if (!(g.check.protects_against ?? []).includes(klass as never)) return false;
  return inside(measure(g, base), expect) && apart(measure(g, faulted), expect);
}

// ------------------------------------------------------------------ generator

/** Valid plans, half of them with one single-fault mutation so gates meet odd circuits. */
const arbPlan: fc.Arbitrary<IGORPlan> = arbRulePlan(real.library, 3).chain((plan) =>
  fc.oneof(
    fc.constant(plan),
    arbFault(plan, real.library).map((f) => f.plan),
  ),
);

let claimsSeen = 0;
let faultsSeen = 0;

describe("Property 19: Gate claims are sound", () => {
  it("every claim is decided and disjoint; every unclaimed damage fault is a coverage gap", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbPlan, (plan) => {
        const resolved = resolvePlan(plan, real.library).resolved;
        fc.pre(resolved !== null);
        if (resolved === null) return;
        const result = checkPlan(plan, context);
        const base = buildCircuit(resolved);
        const faults = buildFaults(resolved, base);
        const gapFaults = new Set(
          result.problems
            .filter((p) => p.code === "GATE_COVERAGE_GAP")
            .map((p) => /\((.+)\)\.$/.exec(p.reason)?.[1] ?? ""),
        );
        // Coverage counts the generic gates only; recipe gates are never counted.
        const generic = result.gates.filter((g) => !g.source.startsWith("recipe:"));

        for (const fault of faults) {
          faultsSeen += 1;
          let oracleCovered = false;
          for (const g of result.gates) {
            const naive = oracleClaims(g, base, fault.circuit, fault.klass);
            const claimed = gateClaims(g, base, fault, resolved);
            if (claimed) {
              claimsSeen += 1;
              // Soundness (16.10).
              expect(protects(g), `${g.id} claims ${fault.id} but is ${g.phase}`).toBe(true);
              expect(naive, `${g.id} claims ${fault.id} but the naive meter does not agree`).toBe(true);
            }
            if (naive && generic.includes(g)) oracleCovered = true;
          }
          // Fail closed (16.11), both ways.
          expect(
            gapFaults.has(fault.id),
            `fault ${fault.id}: oracle covered=${oracleCovered}, gap=${gapFaults.has(fault.id)}`,
          ).toBe(!oracleCovered);
        }
      }),
      fcParams(),
    );
  });

  it("generator sanity: claims and faults are actually exercised", () => {
    expect(faultsSeen).toBeGreaterThan(0);
    expect(claimsSeen).toBeGreaterThan(0);
  });
});
