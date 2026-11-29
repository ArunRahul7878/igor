/**
 * Assumed-healthy by structure (spec 5, follow-up). Pure.
 *
 * A planner gate is defined by the reading a healthy, correctly wired build gives. When the lab cannot
 * solve a gate only because it has no model of what is inside a part or the board, and the build as it
 * stands is the planned build on every net the gate's probes can reach, the gate takes the reading the
 * planner expects and says so. If the as-built circuit differs on any reachable net, nothing is assumed.
 *
 * "Reach" starts at the two probe nodes and follows every element a current could take or a meter could
 * see across (wires, resistors, switches, diodes, capacitors, sources). It does not cross an undescribed
 * path: the far pins of a part or the board whose inside is unknown are not reached, but the undescribed
 * path itself is part of what is compared.
 */
import type { IGORBoardProfile, IGORPlan, Library } from "../parts";
import { buildNetlist, resolvePlan } from "../rules";
import type { Circuit, Element, MeterMode, NodeId } from "./circuit";
import { elementEnds } from "./circuit";
import type { GateExpect, Reading } from "./meter";
import { BEEP_OHM, meetsReading } from "./meter";

/** The nets of a circuit: nodes joined by wires and closed switches are one net. `rep` names a net by its first member. */
function netsOf(circuit: Circuit): { rep: (n: NodeId) => NodeId; members: (rep: NodeId) => readonly NodeId[] } {
  const parent = new Map<NodeId, NodeId>();
  const find = (n: NodeId): NodeId => {
    let r = n;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r) as NodeId;
    return r;
  };
  for (const e of circuit.elements) {
    if (e.kind !== "wire") continue;
    const ra = find(e.a);
    const rb = find(e.b);
    if (ra !== rb) parent.set(ra, rb);
  }
  const groups = new Map<NodeId, NodeId[]>();
  for (const n of circuit.nodes) {
    const r = find(n);
    (groups.get(r) ?? groups.set(r, []).get(r)!).push(n);
  }
  const first = new Map<NodeId, NodeId>();
  const sorted = new Map<NodeId, readonly NodeId[]>();
  for (const [r, ms] of groups) {
    ms.sort();
    first.set(r, ms[0]);
    sorted.set(ms[0], ms);
  }
  return { rep: (n) => first.get(find(n)) ?? n, members: (r) => sorted.get(r) ?? [r] };
}

const planNetsMemo = new WeakMap<object, Map<string, ReadonlyArray<ReadonlySet<string>>>>();

/** The plan's nets as sets of netlist keys (`part:R1.1`, `board:D26`, `rail:GND`), or null when the plan does not resolve. */
function planNets(plan: IGORPlan, library: Library): ReadonlyArray<ReadonlySet<string>> | null {
  const memo = planNetsMemo.get(plan) ?? planNetsMemo.set(plan, new Map()).get(plan)!;
  const hit = memo.get("nets");
  if (hit !== undefined) return hit;
  const resolved = resolvePlan(plan, library).resolved;
  if (resolved === null) return null;
  const nets = buildNetlist(resolved).nets.map((n) => new Set<string>(n.members));
  memo.set("nets", nets);
  return nets;
}

/** The part and board pins on each net of a circuit, as sets of node ids. */
function pinNets(circuit: Circuit): ReadonlySet<NodeId>[] {
  const nets = netsOf(circuit);
  const seen = new Set<NodeId>();
  const out: ReadonlySet<NodeId>[] = [];
  for (const n of circuit.nodes) {
    const r = nets.rep(n);
    if (seen.has(r)) continue;
    seen.add(r);
    const pins = nets.members(r).filter((m) => m.startsWith("part:") || m.startsWith("board:"));
    if (pins.length > 0) out.push(new Set(pins));
  }
  return out;
}

/**
 * True when the build is the plan on every net the probes reach, judged by what is joined to what, by part pin and board pin,
 * and not by any guide's wires. Each reached net's pins must be exactly those of a net of the plan.
 *
 * `partial` is the plan's own circuit at this step when the build is not meant to be finished yet (a check part way through
 * a guided build): then the nets are those the guide has made by now. When it is null the whole plan is expected: the plan's
 * netlist, with every part present, so a missing part or wire is a difference.
 */
export function matchesPlan(circuit: Circuit, plan: IGORPlan, library: Library, profile: IGORBoardProfile, seeds: readonly NodeId[], partial: Circuit | null = null): boolean {
  let plannedSets: ReadonlyArray<ReadonlySet<string>>;
  if (partial !== null) plannedSets = pinNets(partial);
  else {
    const planned = planNets(plan, library);
    if (planned === null) return false;
    const labelOf = (id: string) => id.slice(id.indexOf(".") + 1).toLowerCase();
    const boardPins = circuit.board?.pins ?? [];
    // A netlist key as the circuit nodes it stands for (a board label may be several header pins; a rail is its pins).
    const nodesOf = (key: string): string[] => {
      if (key.startsWith("part:")) return [key];
      if (key.startsWith("board:")) return boardPins.filter((p) => labelOf(p.pin) === key.slice(6).toLowerCase()).map((p) => p.node);
      if (key.startsWith("rail:")) {
        const rail = profile.power.rails.find((r) => r.provides === key.slice(5));
        return rail === undefined ? [] : boardPins.filter((p) => labelOf(p.pin) === rail.pin.toLowerCase()).map((p) => p.node);
      }
      return [];
    };
    plannedSets = planned.map((n) => new Set([...n].flatMap(nodesOf)));
  }
  const nets = netsOf(circuit);
  const reached = new Set<NodeId>(seeds.map((n) => nets.rep(n)));
  const rest = circuit.elements.filter((e) => e.kind !== "wire");
  const taken = new Set<Element>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of rest) {
      if (taken.has(e)) continue;
      const [a, b] = elementEnds(e);
      if (!reached.has(nets.rep(a)) && !reached.has(nets.rep(b))) continue;
      taken.add(e);
      grew = true;
      if (e.kind === "unknown-path") continue;
      reached.add(nets.rep(a));
      reached.add(nets.rep(b));
    }
  }
  for (const r of reached) {
    const pins = nets.members(r).filter((n) => n.startsWith("part:") || n.startsWith("board:"));
    if (pins.length === 0) continue;
    const ok = plannedSets.some((n) => n.size === pins.length && pins.every((x) => n.has(x)));
    // A board pin the plan does not use is its own net: it matches when it stands alone.
    const alone = pins.length === 1 && pins[0]!.startsWith("board:") && !plannedSets.some((n) => n.has(pins[0]!));
    if (!ok && !alone) return false;
  }
  return true;
}

/** What lies inside the reach and has no model: the parts (by ref and pins) and the board the probes could depend on. */
export function internalsInReach(circuit: Circuit, seeds: readonly NodeId[]): { ref?: string; card?: string; board?: string; pins: readonly [string, string] }[] {
  const nets = netsOf(circuit);
  const reached = new Set<NodeId>(seeds.map((n) => nets.rep(n)));
  const rest = circuit.elements.filter((e) => e.kind !== "wire");
  const taken = new Set<Element>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of rest) {
      if (taken.has(e)) continue;
      const [a, b] = elementEnds(e);
      if (!reached.has(nets.rep(a)) && !reached.has(nets.rep(b))) continue;
      taken.add(e);
      grew = true;
      if (e.kind === "unknown-path") continue;
      reached.add(nets.rep(a));
      reached.add(nets.rep(b));
    }
  }
  const out: { ref?: string; card?: string; board?: string; pins: readonly [string, string] }[] = [];
  const seen = new Set<string>();
  for (const e of taken) {
    if (e.kind !== "unknown-path" || e.of === undefined) continue;
    const key = e.of.ref ?? e.of.board ?? "";
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e.of);
  }
  return out;
}

/** The reading a healthy build gives, written from the gate's own expectation; null when the expectation does not fit the mode. */
export function healthyReading(expect: GateExpect, mode: MeterMode): Reading | null {
  const reading = ((): Reading | null => {
    if ("state" in expect) {
      const joined = expect.state === "continuity";
      switch (mode) {
        case "continuity":
          return joined ? { kind: "continuity", state: "beep", beep: true, ohm: 0, simulated: true } : { kind: "continuity", state: "no-beep", beep: false, ohm: null, simulated: true };
        case "resistance":
          return joined
            ? { kind: "resistance", state: "value", nominal_ohm: 0, min_ohm: 0, max_ohm: 0, simulated: true }
            : { kind: "resistance", state: "OL", nominal_ohm: Infinity, min_ohm: Infinity, max_ohm: Infinity, simulated: true };
        case "diode":
          return joined ? { kind: "diode", state: "drop", v: 0, simulated: true } : { kind: "diode", state: "OL", v: null, simulated: true };
        default:
          return null;
      }
    }
    const mid = (expect.min + expect.max) / 2;
    if (expect.unit === "ohm" && mode === "resistance") return { kind: "resistance", state: "value", nominal_ohm: mid, min_ohm: expect.min, max_ohm: expect.max, simulated: true };
    if (expect.unit === "ohm" && mode === "continuity") {
      return expect.max < BEEP_OHM
        ? { kind: "continuity", state: "beep", beep: true, ohm: mid, simulated: true }
        : expect.min >= BEEP_OHM
          ? { kind: "continuity", state: "no-beep", beep: false, ohm: mid, simulated: true }
          : null;
    }
    if ((expect.unit === "V" || expect.unit === "mV") && (mode === "dc-voltage" || mode === "diode")) {
      const scale = expect.unit === "mV" ? 1000 : 1;
      const v = mid / scale;
      return mode === "dc-voltage"
        ? { kind: "dc-voltage", v, min_v: expect.min / scale, max_v: expect.max / scale, simulated: true }
        : { kind: "diode", state: "drop", v, simulated: true };
    }
    return null;
  })();
  return reading !== null && meetsReading(reading, expect) ? reading : null;
}
