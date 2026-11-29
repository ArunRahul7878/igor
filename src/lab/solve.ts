/**
 * DC solver of the Virtual Lab (spec 5, virtual-lab, design "Solver").
 * Pure: no clock, no randomness, no network, no recursion over input.
 *
 * Method: ideal wires and closed switches are merged into one node each
 * (union-find, smallest id is the root). Nodes with no path to the reference
 * through the active elements are reported floating and left out of the
 * equations: no leak conductance is invented. Modified nodal analysis gives one
 * unknown per remaining node except the reference and one per ideal voltage
 * source, solved by Gaussian elimination with partial pivoting
 * (`linsolve.ts`). Diodes are piecewise linear: `on` is the card's forward
 * voltage in series with `R_ON`, `off` is open. Every diode starts `on`; each
 * pass flips the one diode whose state is most wrong, until the set is
 * consistent, within `MAX_ITERATIONS`; a repeated state set is a cycle.
 * A singular system, a cycle or a missing value is returned as a reason, never
 * thrown and never as a partial solution.
 */
import type { Circuit, NodeId } from "./circuit";
import { solveLinear } from "./linsolve";

/** Fixed limit on piecewise-linear iterations (requirement 4.2). A starter build settles in a handful. */
export const MAX_ITERATIONS = 50;

/**
 * Conduction resistance of a diode that is on, in ohms. A model constant, not a
 * card value (requirement 11.4): small enough that the drop at the meter's test
 * current equals the card's forward voltage to within a millivolt, large enough
 * to keep the equations well conditioned.
 */
export const R_ON = 1;

/**
 * Numerical dead band, in volts, around a diode's forward voltage: an on diode
 * turns off only when reverse-biased past vf by more than this, an off diode
 * turns on only when forward-biased past vf by more than this. Float rounding
 * only, not an electrical value; it keeps a diode at zero current from
 * chattering. A diode left on with less than STATE_EPS_V / R_ON of current is
 * reported `off` (it carries nothing).
 */
export const STATE_EPS_V = 1e-9;

export type DiodeState = "on" | "off";

export interface Solution {
  /** Volts from the reference, for every node that is not floating, sorted by node id. */
  readonly voltages: ReadonlyMap<NodeId, number>;
  /** Nodes with no path to the reference: no voltage is claimed for them. Sorted. */
  readonly floating: readonly NodeId[];
  readonly diodeState: ReadonlyMap<string, DiodeState>;
  /** mA: resistors a to b, diodes anode to cathode, sources out of their plus terminal, current sources into `to`. Sorted by id. */
  readonly branchCurrentsMa: ReadonlyMap<string, number>;
  readonly iterations: number;
  /** Unknown paths of the circuit that touch a solved node: `solveDC` treats them as open, so its numbers there are not claimed. */
  readonly unknownPaths: readonly string[];
}

export type SolveReason = "SINGULAR" | "NO_CONVERGENCE" | "MISSING_VALUE" | "NO_REFERENCE";

export type SolveResult =
  | { ok: true; solution: Solution }
  | {
      ok: false;
      reason: SolveReason;
      detail: string;
      /** For MISSING_VALUE: the part (or source id) and the value it lacks. */
      ref?: string;
      field?: string;
    };

// ---------------------------------------------------------------------------
// Network level (also used by the meter, which adds its own test source)
// ---------------------------------------------------------------------------

export interface Network {
  readonly wires: readonly { readonly id: string; readonly a: NodeId; readonly b: NodeId }[];
  readonly resistors: readonly { readonly id: string; readonly a: NodeId; readonly b: NodeId; readonly ohms: number }[];
  readonly diodes: readonly { readonly id: string; readonly anode: NodeId; readonly cathode: NodeId; readonly vf: number }[];
  readonly vsources: readonly { readonly id: string; readonly plus: NodeId; readonly minus: NodeId; readonly v: number }[];
  /** Ideal current sources: `ma` flows from `from`, through the source, into `to`. */
  readonly isources: readonly { readonly id: string; readonly from: NodeId; readonly to: NodeId; readonly ma: number }[];
  /**
   * A meter's diode test: it pushes `ma` out of `plus` and back into `minus`, using
   * at most `maxV` between them. Solved as a third piecewise-linear element: a
   * current source while that needs no more than `maxV`, else a `maxV` source.
   */
  readonly meter?: { readonly id: string; readonly plus: NodeId; readonly minus: NodeId; readonly ma: number; readonly maxV: number };
}

export interface NetworkSolution extends Omit<Solution, "unknownPaths"> {
  /** For a network with a meter: true when it ran out of voltage (it shows OL). */
  readonly meterLimited: boolean;
}

export type NetworkResult =
  | { ok: true; solution: NetworkSolution }
  | { ok: false; reason: "SINGULAR" | "NO_CONVERGENCE" | "NO_REFERENCE" | "FLOATING_SOURCE"; detail: string };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

class Merge {
  private readonly parent = new Map<NodeId, NodeId>();
  find(x: NodeId): NodeId {
    let r = x;
    for (;;) {
      const p = this.parent.get(r);
      if (p === undefined) {
        this.parent.set(r, r);
        break;
      }
      if (p === r) break;
      r = p;
    }
    for (let n = x; n !== r; ) {
      const p = this.parent.get(n) as NodeId;
      this.parent.set(n, r);
      n = p;
    }
    return r;
  }
  union(a: NodeId, b: NodeId): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (compareText(ra, rb) < 0) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

/** Solves a network with ideal wires, resistors, PWL diodes and ideal sources. Diodes start `on`. */
export function solveNetwork(
  net: Network,
  reference: NodeId,
  extraNodes: readonly NodeId[] = [],
  /** Iteration limit; always `MAX_ITERATIONS` in the lab, lowered only by the solver's own tests. */
  maxIterations: number = MAX_ITERATIONS,
): NetworkResult {
  const merge = new Merge();
  const all = new Set<NodeId>([reference, ...extraNodes]);
  for (const w of net.wires) all.add(w.a).add(w.b);
  for (const r of net.resistors) all.add(r.a).add(r.b);
  for (const d of net.diodes) all.add(d.anode).add(d.cathode);
  for (const s of net.vsources) all.add(s.plus).add(s.minus);
  for (const s of net.isources) all.add(s.from).add(s.to);
  if (net.meter !== undefined) all.add(net.meter.plus).add(net.meter.minus);
  const nodes = [...all].sort(compareText);
  for (const n of nodes) merge.find(n);
  for (const w of net.wires) merge.union(w.a, w.b);
  const ref = merge.find(reference);
  const root = (n: NodeId) => merge.find(n);

  const diodes = [...net.diodes].sort((x, y) => compareText(x.id, y.id));
  let state = new Map<string, DiodeState>(diodes.map((d) => [d.id, "on"]));
  const meter = net.meter;
  // The meter starts at its voltage limit: every node then has a defined voltage.
  let limited = meter !== undefined;
  const keyOf = (s: ReadonlyMap<string, DiodeState>, lim: boolean) => diodes.map((d) => (s.get(d.id) === "on" ? "1" : "0")).join("") + (lim ? "v" : "i");
  const seen = new Set<string>();
  const flip = (nextState: Map<string, DiodeState>, nextLimited: boolean): NetworkResult | null => {
    if (seen.has(keyOf(nextState, nextLimited))) {
      return { ok: false, reason: "NO_CONVERGENCE", detail: "The diode states cycle without settling." };
    }
    state = nextState;
    limited = nextLimited;
    return null;
  };

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    seen.add(keyOf(state, limited));
    const vsrc = meter !== undefined && limited ? [...net.vsources, { id: meter.id, plus: meter.plus, minus: meter.minus, v: meter.maxV }] : net.vsources;

    // Reachability from the reference through the active elements.
    const adj = new Map<NodeId, NodeId[]>();
    const link = (a: NodeId, b: NodeId) => {
      const ra = root(a);
      const rb = root(b);
      (adj.get(ra) ?? adj.set(ra, []).get(ra)!).push(rb);
      (adj.get(rb) ?? adj.set(rb, []).get(rb)!).push(ra);
    };
    for (const r of net.resistors) link(r.a, r.b);
    for (const s of vsrc) link(s.plus, s.minus);
    for (const d of diodes) if (state.get(d.id) === "on") link(d.anode, d.cathode);
    const reached = new Set<NodeId>([ref]);
    const queue = [ref];
    while (queue.length > 0) {
      const here = queue.pop() as NodeId;
      for (const next of adj.get(here) ?? []) {
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    for (const s of net.isources) {
      if (s.ma !== 0 && (!reached.has(root(s.from)) || !reached.has(root(s.to)))) {
        return { ok: false, reason: "FLOATING_SOURCE", detail: `Current source ${s.id} drives a node with no path back.` };
      }
    }
    if (meter !== undefined && !limited && (!reached.has(root(meter.plus)) || !reached.has(root(meter.minus)))) {
      // No path for the test current: the meter's voltage rises to its limit.
      const r = flip(new Map(state), true);
      if (r !== null) return r;
      continue;
    }

    // Unknown indexes: solved roots except the reference, then source currents.
    const roots = [...new Set(nodes.map(root))].filter((r) => r !== ref && reached.has(r)).sort(compareText);
    const index = new Map<NodeId, number>(roots.map((r, i) => [r, i]));
    const sources = vsrc.filter((s) => reached.has(root(s.plus)));
    for (const s of sources) {
      if (root(s.plus) === root(s.minus)) {
        return { ok: false, reason: "SINGULAR", detail: `Voltage source ${s.id} is shorted by a wire.` };
      }
    }
    const n = roots.length + sources.length;
    const a: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const b = new Array<number>(n).fill(0);
    const at = (node: NodeId): number => (root(node) === ref ? -1 : (index.get(root(node)) as number));
    const stampG = (p: NodeId, q: NodeId, g: number) => {
      const i = at(p);
      const j = at(q);
      if (i >= 0) a[i][i] += g;
      if (j >= 0) a[j][j] += g;
      if (i >= 0 && j >= 0) {
        a[i][j] -= g;
        a[j][i] -= g;
      }
    };
    const inject = (node: NodeId, amps: number) => {
      const i = at(node);
      if (i >= 0) b[i] += amps;
    };
    for (const r of net.resistors) if (reached.has(root(r.a))) stampG(r.a, r.b, 1 / r.ohms);
    for (const d of diodes) {
      if (state.get(d.id) !== "on" || !reached.has(root(d.anode))) continue;
      const g = 1 / R_ON;
      stampG(d.anode, d.cathode, g);
      inject(d.anode, g * d.vf);
      inject(d.cathode, -g * d.vf);
    }
    for (const s of net.isources) {
      inject(s.to, s.ma / 1000);
      inject(s.from, -s.ma / 1000);
    }
    if (meter !== undefined && !limited) {
      // The test current leaves the meter at plus and returns at minus.
      inject(meter.plus, meter.ma / 1000);
      inject(meter.minus, -meter.ma / 1000);
    }
    sources.forEach((s, k) => {
      const row = roots.length + k;
      const i = at(s.plus);
      const j = at(s.minus);
      // Unknown k: current from the plus node into the source (leaving the node).
      if (i >= 0) {
        a[i][row] += 1;
        a[row][i] += 1;
      }
      if (j >= 0) {
        a[j][row] -= 1;
        a[row][j] -= 1;
      }
      b[row] = s.v;
    });

    const solved = solveLinear(a, b);
    if (!solved.ok) {
      return { ok: false, reason: "SINGULAR", detail: "The circuit equations have no single solution (a loop of voltage sources)." };
    }
    const v = (node: NodeId): number => {
      const i = at(node);
      return i < 0 ? 0 : solved.x[i];
    };

    // Flip only the most violated diode per pass (ties by id): flipping every violated
    // diode at once overshoots, for example two diodes back to back both turning off.
    let worst: { id: string; by: number } | null = null;
    for (const d of diodes) {
      const live = reached.has(root(d.anode)) && reached.has(root(d.cathode));
      if (!live) continue;
      const vd = v(d.anode) - v(d.cathode);
      // Volts by which the state is wrong: an on diode carrying reverse current, an off diode
      // forward-biased past vf. Inside the dead band of STATE_EPS_V either way the state is kept.
      const by = state.get(d.id) === "on" ? d.vf - vd - STATE_EPS_V : vd - d.vf - STATE_EPS_V;
      if (by > 0 && (worst === null || by > worst.by)) worst = { id: d.id, by };
    }
    if (worst !== null) {
      const next = new Map(state);
      next.set(worst.id, state.get(worst.id) === "on" ? "off" : "on");
      const r = flip(next, limited);
      if (r !== null) return r;
      continue;
    }
    if (meter !== undefined) {
      const k = sources.findIndex((s) => s.id === meter.id);
      const delivered = k < 0 ? 0 : -solved.x[roots.length + k] * 1000;
      const across = v(meter.plus) - v(meter.minus);
      const wrong = limited ? delivered > meter.ma : across > meter.maxV + STATE_EPS_V;
      if (wrong) {
        const r = flip(new Map(state), !limited);
        if (r !== null) return r;
        continue;
      }
    }

    const voltages = new Map<NodeId, number>();
    const floating: NodeId[] = [];
    for (const node of nodes) {
      if (reached.has(root(node))) voltages.set(node, v(node));
      else floating.push(node);
    }
    const currents = new Map<string, number>();
    const put = (id: string, ma: number) => currents.set(id, ma);
    for (const r of net.resistors) if (reached.has(root(r.a))) put(r.id, ((v(r.a) - v(r.b)) / r.ohms) * 1000);
    for (const d of diodes) {
      if (!reached.has(root(d.anode))) continue;
      put(d.id, state.get(d.id) === "on" ? ((v(d.anode) - v(d.cathode) - d.vf) / R_ON) * 1000 : 0);
    }
    sources.forEach((s, k) => put(s.id, -solved.x[roots.length + k] * 1000));
    for (const s of net.isources) put(s.id, s.ma);
    if (meter !== undefined && !limited) put(meter.id, meter.ma);
    const sortedCurrents = new Map([...currents].sort((x, y) => compareText(x[0], y[0])));
    return {
      ok: true,
      solution: {
        voltages,
        floating,
        diodeState: new Map(diodes.map((d) => [d.id, state.get(d.id) === "on" && (currents.get(d.id) ?? 0) > (STATE_EPS_V / R_ON) * 1000 ? "on" : "off"])),
        branchCurrentsMa: sortedCurrents,
        iterations: iteration,
        meterLimited: limited,
      },
    };
  }
  return { ok: false, reason: "NO_CONVERGENCE", detail: `The diode states did not settle within ${maxIterations} iterations.` };
}

// ---------------------------------------------------------------------------
// Circuit level
// ---------------------------------------------------------------------------

/**
 * Solves a circuit as it stands (sources at their typical values, held
 * switches closed, unknown paths open and listed). The reference is the
 * circuit's ground; a circuit with no ground has no voltages to claim.
 */
export function solveDC(circuit: Circuit): SolveResult {
  if (circuit.reference === null) return { ok: false, reason: "NO_REFERENCE", detail: "The circuit has no ground node to measure from." };
  const wires: { id: string; a: NodeId; b: NodeId }[] = [];
  const resistors: { id: string; a: NodeId; b: NodeId; ohms: number }[] = [];
  const diodes: { id: string; anode: NodeId; cathode: NodeId; vf: number }[] = [];
  const vsources: { id: string; plus: NodeId; minus: NodeId; v: number }[] = [];
  const unknown: { id: string; a: NodeId; b: NodeId }[] = [];
  for (const e of circuit.elements) {
    switch (e.kind) {
      case "wire":
        wires.push(e);
        break;
      case "switch":
        if (e.closed) wires.push(e);
        break;
      case "resistor":
        if (e.ohms === null) return { ok: false, reason: "MISSING_VALUE", detail: `${e.ref} has no value.`, ref: e.ref, field: "value" };
        if (!(e.ohms > 0)) return { ok: false, reason: "MISSING_VALUE", detail: `${e.ref} has no positive resistance.`, ref: e.ref, field: "value" };
        resistors.push({ id: e.id, a: e.a, b: e.b, ohms: e.ohms });
        break;
      case "diode":
        if (e.vf_v === null) return { ok: false, reason: "MISSING_VALUE", detail: `${e.ref} has no forward voltage.`, ref: e.ref, field: "interface.forward_voltage_v" };
        diodes.push({ id: e.id, anode: e.anode, cathode: e.cathode, vf: e.vf_v.typ });
        break;
      case "vsource":
        if (e.v === null) return { ok: false, reason: "MISSING_VALUE", detail: `${e.id} has no voltage.`, ref: e.id, field: "voltage" };
        vsources.push({ id: e.id, plus: e.plus, minus: e.minus, v: e.v.typ });
        break;
      case "unknown-path":
        unknown.push(e);
        break;
      case "capacitor":
        // Steady state: no DC current, no branch.
        break;
    }
  }
  const result = solveNetwork({ wires, resistors, diodes, vsources, isources: [] }, circuit.reference, circuit.nodes);
  if (!result.ok) {
    // No current source in a circuit-level solve, so FLOATING_SOURCE cannot occur; map defensively.
    return { ok: false, reason: result.reason === "FLOATING_SOURCE" ? "SINGULAR" : result.reason, detail: result.detail };
  }
  const solved = new Set(result.solution.voltages.keys());
  const unknownPaths = unknown.filter((u) => solved.has(u.a) || solved.has(u.b)).map((u) => u.id);
  const s = result.solution;
  return {
    ok: true,
    solution: { voltages: s.voltages, floating: s.floating, diodeState: s.diodeState, branchCurrentsMa: s.branchCurrentsMa, iterations: s.iterations, unknownPaths },
  };
}
