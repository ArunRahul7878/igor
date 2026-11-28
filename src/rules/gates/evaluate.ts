/**
 * Naive meter model for unpowered gates (design: gates/evaluate.ts).
 *
 * A `Circuit` is the connection list behind the netlist plus the two-pin parts the
 * model understands: resistors (a value interval) and polarised parts (a diode
 * from anode to cathode). The model measures:
 * - continuity: two probe points are on the same net;
 * - resistance: 0 on one net; the parallel combination of the resistors that
 *   directly join the two nets; open when nothing joins them at all; undecided
 *   when they are also joined through other resistors or diodes;
 * - diode: whether the part conducts from the red probe to the black probe.
 * Voltage is never evaluated. Anything else is `undecided`, and an undecided
 * reading never counts as protection (fail closed).
 *
 * Pure. No I/O, no clock, no randomness.
 */
import type { IGORBoardProfile } from "../../parts";
import type { GateCheck } from "../types";

export interface Edge {
  a: string;
  b: string;
  /** Index of the plan connection this edge came from, or -1 for an injected fault edge. */
  index: number;
}

export interface CircuitResistor {
  ref: string;
  a: string;
  b: string;
  min: number;
  max: number;
}

export interface CircuitDiode {
  ref: string;
  anode: string;
  cathode: string;
}

export interface Circuit {
  edges: Edge[];
  resistors: CircuitResistor[];
  diodes: CircuitDiode[];
}

export type Reading =
  | { kind: "undecided" }
  | { kind: "continuity"; value: boolean }
  | { kind: "diode"; conducts: boolean }
  | { kind: "resistance"; min: number; max: number };

type Expect = NonNullable<GateCheck["expect"]>;

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Union-find over the nodes of a circuit. */
export class Nets {
  private readonly parent = new Map<string, string>();

  constructor(circuit: Circuit) {
    for (const e of circuit.edges) this.union(e.a, e.b);
  }

  /**
   * The nets of this circuit with one more edge from `a` to `b`. Same grouping as building
   * the nets of the circuit with that edge added, without walking every edge again.
   */
  withEdge(a: string, b: string): Nets {
    const next = new Nets({ edges: [], resistors: [], diodes: [] });
    for (const [node, up] of this.parent) next.parent.set(node, up);
    next.union(a, b);
    return next;
  }

  root(node: string): string {
    const first = this.parent.get(node);
    if (first === undefined) {
      this.parent.set(node, node);
      return node;
    }
    if (first === node) return node;
    let r = first;
    for (;;) {
      const up = this.parent.get(r) as string;
      if (up === r) break;
      r = up;
    }
    // Path compression: point every node on the way straight at the root.
    for (let n = node; n !== r; ) {
      const up = this.parent.get(n) as string;
      this.parent.set(n, r);
      n = up;
    }
    return r;
  }

  private union(a: string, b: string): void {
    const ra = this.root(a);
    const rb = this.root(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }

  /** Supply rail nodes (`rail:3V3`, `rail:5V`) on the same net as `node`, sorted. */
  supplyRailsAt(node: string): string[] {
    return this.supplyRailsAtAny([node]);
  }

  /** Supply rail nodes on the same net as any of `nodes`, sorted. */
  supplyRailsAtAny(nodes: readonly string[]): string[] {
    const roots = new Set(nodes.map((n) => this.root(n)));
    const out: string[] = [];
    for (const key of ["rail:3V3", "rail:5V"]) {
      if (this.parent.has(key) && roots.has(this.root(key))) out.push(key);
    }
    return out.sort(compareText);
  }
}

/** Where a probe point sits in the circuit, or null when it names no electrical node. */
export function probeNode(probe: string, ref: string | null, board: IGORBoardProfile): string | null {
  const colon = probe.indexOf(":");
  if (colon < 0) return null;
  const kind = probe.slice(0, colon);
  const rest = probe.slice(colon + 1);
  if (kind === "ref") return `part:${rest}`;
  if (kind === "pin") return ref === null ? null : `part:${ref}.${rest}`;
  if (kind === "board") return labelNode(rest, board);
  return null;
}

/** Node key of a board header label: rails are `rail:<provides>`, other pins `board:<label>`. */
export function labelNode(label: string, board: IGORBoardProfile): string {
  const folded = label.toLowerCase();
  const rail = board.power.rails.find((r) => r.pin.toLowerCase() === folded);
  if (rail !== undefined) return `rail:${rail.provides}`;
  const pin = board.pins.find((p) => p.label.toLowerCase() === folded);
  return `board:${pin === undefined ? label : pin.label}`;
}

function parallel(values: readonly number[]): number {
  let conductance = 0;
  for (const v of values) conductance += 1 / v;
  return 1 / conductance;
}

function resistanceReading(circuit: Circuit, nets: Nets, red: string, black: string): Reading {
  const ra = nets.root(red);
  const rb = nets.root(black);
  if (ra === rb) return { kind: "resistance", min: 0, max: 0 };

  const direct: CircuitResistor[] = [];
  // Net graph without the direct resistors: any path left means the reading is ambiguous.
  const adjacent = new Map<string, Set<string>>();
  const link = (x: string, y: string): void => {
    for (const [p, q] of [
      [x, y],
      [y, x],
    ]) {
      const set = adjacent.get(p);
      if (set === undefined) adjacent.set(p, new Set([q]));
      else set.add(q);
    }
  };
  for (const r of circuit.resistors) {
    const x = nets.root(r.a);
    const y = nets.root(r.b);
    if ((x === ra && y === rb) || (x === rb && y === ra)) direct.push(r);
    else link(x, y);
  }
  for (const d of circuit.diodes) link(nets.root(d.anode), nets.root(d.cathode));

  const seen = new Set<string>([ra]);
  const queue = [ra];
  while (queue.length > 0) {
    const here = queue.pop() as string;
    if (here === rb) return { kind: "undecided" };
    for (const next of adjacent.get(here) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }

  if (direct.length === 0) return { kind: "resistance", min: Infinity, max: Infinity };
  if (direct.some((r) => !(r.min > 0))) return { kind: "undecided" };
  return {
    kind: "resistance",
    min: parallel(direct.map((r) => r.min)),
    max: parallel(direct.map((r) => r.max)),
  };
}

function diodeReading(circuit: Circuit, nets: Nets, red: string, black: string): Reading {
  const rr = nets.root(red);
  const rb = nets.root(black);
  if (rr === rb) return { kind: "diode", conducts: true };
  let reverse = false;
  for (const d of circuit.diodes) {
    const a = nets.root(d.anode);
    const c = nets.root(d.cathode);
    if (a === rr && c === rb) return { kind: "diode", conducts: true };
    if (a === rb && c === rr) reverse = true;
  }
  return reverse ? { kind: "diode", conducts: false } : { kind: "undecided" };
}

/**
 * What the meter would show for `check` on `circuit`. `ref` is the gate's part ref.
 * `nets` may be passed when the caller already built them for this same, unchanged circuit.
 */
export function evaluateGate(
  check: GateCheck,
  ref: string | null,
  circuit: Circuit,
  board: IGORBoardProfile,
  nets: Nets = new Nets(circuit),
): Reading {
  return readProbes(check.mode, probeNode(check.red, ref, board), probeNode(check.black, ref, board), circuit, nets);
}

/**
 * Same as `evaluateGate`, with the probe nodes already resolved by `probeNode`. Callers that
 * read one gate on many circuits resolve the probes once (they do not depend on the circuit).
 */
export function readProbes(
  mode: GateCheck["mode"],
  red: string | null,
  black: string | null,
  circuit: Circuit,
  nets: Nets = new Nets(circuit),
): Reading {
  if (red === null || black === null) return { kind: "undecided" };
  switch (mode) {
    case "continuity":
      return { kind: "continuity", value: nets.root(red) === nets.root(black) };
    case "resistance":
      return resistanceReading(circuit, nets, red, black);
    case "diode":
      return diodeReading(circuit, nets, red, black);
    default:
      return { kind: "undecided" };
  }
}

function stateIsContinuity(state: "open" | "continuity" | "no-continuity"): boolean {
  return state === "continuity";
}

/** True when `reading` is decided and lies inside what the gate expects. */
export function readingMatches(reading: Reading, expect: Expect): boolean {
  if ("state" in expect) {
    if (reading.kind === "continuity") return reading.value === stateIsContinuity(expect.state);
    if (reading.kind === "diode") return reading.conducts === stateIsContinuity(expect.state);
    return false;
  }
  if (reading.kind !== "resistance" || expect.unit !== "ohm") return false;
  return reading.min >= expect.min && reading.max <= expect.max;
}

/** True when `reading` is decided and cannot be the expected reading. */
export function readingDisjoint(reading: Reading, expect: Expect): boolean {
  if ("state" in expect) {
    if (reading.kind === "continuity") return reading.value !== stateIsContinuity(expect.state);
    if (reading.kind === "diode") return reading.conducts !== stateIsContinuity(expect.state);
    return false;
  }
  if (reading.kind !== "resistance" || expect.unit !== "ohm") return false;
  return reading.max < expect.min || reading.min > expect.max;
}
