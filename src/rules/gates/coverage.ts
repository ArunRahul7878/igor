/**
 * Gate coverage (Requirements 16.10 and 16.11).
 *
 * Every damage fault is built by changing a copy of the circuit behind the
 * netlist. A gate claims a fault class only when it names the class, its
 * unfaulted reading is decided and inside the expected interval, and its
 * faulted reading is decided and does not overlap the expected interval. A
 * reading the naive meter cannot decide claims nothing. Only `part-alone` and
 * `unpowered` gates count as protection; `powered` and `self-test` gates never do.
 * A damage fault with no claiming gate gives `GATE_COVERAGE_GAP`.
 *
 * Pure. No I/O, no clock, no randomness; the result does not depend on array order.
 */
import { parseValue } from "../../parts";
import { defaultSeverity } from "../problems";
import type { ResolvedConnection, ResolvedEndpoint, ResolvedPart, ResolvedPlan } from "../resolve";
import { isResistorCard, resistorTolerance } from "../rules/levels";
import type { FaultClass, GateRequirement, Problem } from "../types";
import { resistorRange } from "../worst-case";
import { evaluateGate, labelNode, Nets, readingDisjoint, readingMatches } from "./evaluate";
import type { Circuit } from "./evaluate";
import { generateGates, isPolarisedCard } from "./generate";
import type { Model, Rule } from "../runner";

export const COVERAGE_RULE_ID = "gate-coverage";

const SUPPLY_NODES = ["rail:3V3", "rail:5V"] as const;
const GROUND_NODE = "rail:GND";
const SCALE = 10;

export interface FaultCase {
  /** Stable id, unique within a plan. */
  id: string;
  klass: FaultClass;
  refs: string[];
  endpoints: string[];
  /** Plain words for the message: what would be wrong. */
  what: string;
  circuit: Circuit;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function copyCircuit(c: Circuit): Circuit {
  return {
    edges: c.edges.map((e) => ({ ...e })),
    resistors: c.resistors.map((r) => ({ ...r })),
    diodes: c.diodes.map((d) => ({ ...d })),
  };
}

function resistorOhms(part: ResolvedPart): number | null {
  if (part.card === null || !isResistorCard(part.card) || part.pins.length !== 2) return null;
  if (part.entry.value === undefined) return null;
  const parsed = parseValue(part.entry.value);
  return parsed.ok && parsed.value.unit === "ohm" ? parsed.value.value : null;
}

/** The circuit of the plan as written: its wires, resistors and polarised parts. */
export function buildCircuit(resolved: ResolvedPlan): Circuit {
  const circuit: Circuit = { edges: [], resistors: [], diodes: [] };
  for (const c of resolved.connections) {
    if (c.from === null || c.to === null) continue;
    circuit.edges.push({ a: c.from.key, b: c.to.key, index: c.index });
  }
  for (const part of resolved.parts) {
    if (part.card === null) continue;
    const ohms = resistorOhms(part);
    if (ohms !== null) {
      const range = resistorRange(ohms, resistorTolerance(part)).range;
      circuit.resistors.push({
        ref: part.ref,
        a: `part:${part.ref}.${part.pins[0].id}`,
        b: `part:${part.ref}.${part.pins[1].id}`,
        min: range.min,
        max: range.max,
      });
    }
    if (isPolarisedCard(part.card)) {
      const anode = part.pins.find((p) => p.role === "anode");
      const cathode = part.pins.find((p) => p.role === "cathode");
      if (anode !== undefined && cathode !== undefined) {
        circuit.diodes.push({
          ref: part.ref,
          anode: `part:${part.ref}.${anode.id}`,
          cathode: `part:${part.ref}.${cathode.id}`,
        });
      }
    }
  }
  return circuit;
}

function nodesOf(c: Circuit): Set<string> {
  const nodes = new Set<string>();
  for (const e of c.edges) {
    nodes.add(e.a);
    nodes.add(e.b);
  }
  return nodes;
}

/**
 * True when two circuits group their wired nodes into exactly the same nets.
 * Same node set, and every edge of each circuit joins nodes already on one net of
 * the other: each partition refines the other, so they are equal.
 */
function samePartition(a: Circuit, aNets: Nets, aNodes: ReadonlySet<string>, b: Circuit, bNets: Nets): boolean {
  const bNodes = nodesOf(b);
  if (bNodes.size !== aNodes.size) return false;
  for (const n of bNodes) if (!aNodes.has(n)) return false;
  for (const e of b.edges) if (aNets.root(e.a) !== aNets.root(e.b)) return false;
  for (const e of a.edges) if (bNets.root(e.a) !== bNets.root(e.b)) return false;
  return true;
}

function endpointText(c: ResolvedConnection): string[] {
  return [c.from?.text ?? "", c.to?.text ?? ""].sort(compareText);
}

function partRefs(c: ResolvedConnection): string[] {
  const refs = new Set<string>();
  for (const e of [c.from, c.to]) if (e !== null && e.ref !== undefined) refs.add(e.ref);
  return [...refs].sort(compareText);
}

/** Nodes next to an endpoint on the same part or header: where a wire one row off would land. */
function neighbours(resolved: ResolvedPlan, end: ResolvedEndpoint): string[] {
  const out: string[] = [];
  if (end.kind === "part") {
    const part = resolved.parts.find((p) => p.ref === end.ref);
    if (part === undefined) return out;
    const i = part.pins.findIndex((p) => p.id === end.pinId);
    for (const j of [i - 1, i + 1]) {
      if (i >= 0 && j >= 0 && j < part.pins.length) out.push(`part:${part.ref}.${part.pins[j].id}`);
    }
    return out;
  }
  const label = (end.label ?? "").toLowerCase();
  for (const header of resolved.board.headers) {
    const i = header.pins.findIndex((p) => p.toLowerCase() === label);
    if (i < 0) continue;
    for (const j of [i - 1, i + 1]) {
      if (j >= 0 && j < header.pins.length) out.push(labelNode(header.pins[j], resolved.board));
    }
  }
  return out;
}

/** Every single damage fault that can occur in the plan, each as its own faulted circuit. */
export function buildFaults(resolved: ResolvedPlan, base: Circuit): FaultCase[] {
  const faults: FaultCase[] = [];
  const baseNets = new Nets(base);
  const baseNodes = nodesOf(base);
  const seen = new Set<string>();

  const push = (fault: FaultCase, mustChangeNets: boolean, faultNets?: Nets): void => {
    if (seen.has(fault.id)) return;
    if (
      mustChangeNets &&
      samePartition(base, baseNets, baseNodes, fault.circuit, faultNets ?? new Nets(fault.circuit))
    ) {
      return;
    }
    seen.add(fault.id);
    faults.push(fault);
  };

  const boardRails = new Set(resolved.board.power.rails.map((r) => `rail:${r.provides}`));

  const moveEnd = (index: number, side: "a" | "b", to: string): Circuit => {
    const next = copyCircuit(base);
    for (const e of next.edges) if (e.index === index) e[side] = to;
    return next;
  };

  for (const c of resolved.connections) {
    if (c.from === null || c.to === null) continue;
    const refs = partRefs(c);
    const endpoints = endpointText(c);
    const wire = `the wire ${c.from.text} to ${c.to.text}`;
    let reduced: Nets | null = null;
    const withoutWire = (): Nets =>
      (reduced ??= new Nets({ edges: base.edges.filter((e) => e.index !== c.index), resistors: [], diodes: [] }));
    const sides: Array<["a" | "b", ResolvedEndpoint, ResolvedEndpoint]> = [
      ["a", c.from, c.to],
      ["b", c.to, c.from],
    ];
    for (const [side, end, other] of sides) {
      // wrong-rail: a part pin wired to the other supply rail.
      if (end.kind === "rail" && (SUPPLY_NODES as readonly string[]).includes(end.key) && other.kind === "part") {
        for (const rail of SUPPLY_NODES) {
          if (rail === end.key || !boardRails.has(rail)) continue;
          push(
            {
              id: `wrong-rail:${c.index}:${side}:${rail}`,
              klass: "wrong-rail",
              refs,
              endpoints,
              what: `${wire} going to ${rail.slice("rail:".length)} instead of ${end.key.slice("rail:".length)}`,
              circuit: moveEnd(c.index, side, rail),
            },
            true,
          );
        }
      }
      // wrong-row onto a supply rail: the end lands on a neighbour that puts a supply on the other end's net.
      const before = baseNets.supplyRailsAt(other.key);
      for (const n of neighbours(resolved, end)) {
        if (n === end.key) continue;
        // With the wire moved to n, the other end's net is its net without the wire joined with n's.
        const after = withoutWire().supplyRailsAtAny([other.key, n]);
        if (after.every((r) => before.includes(r))) continue;
        const circuit = moveEnd(c.index, side, n);
        const movedNets = new Nets(circuit);
        push(
          {
            id: `wrong-row:${c.index}:${side}:${n}`,
            klass: "wrong-row",
            refs,
            endpoints,
            what: `${wire} one row off, touching a supply rail`,
            circuit,
          },
          true,
          movedNets,
        );
      }
    }
  }

  // supply-short: each rail in use joined to ground, and each part's supply pin joined to its ground pin.
  const used = new Set<string>();
  for (const e of base.edges) {
    for (const key of [e.a, e.b]) if ((SUPPLY_NODES as readonly string[]).includes(key)) used.add(key);
  }
  for (const rail of [...used].sort(compareText)) {
    if (!boardRails.has(GROUND_NODE)) continue;
    const circuit = copyCircuit(base);
    circuit.edges.push({ a: rail, b: GROUND_NODE, index: -1 });
    const name = rail.slice("rail:".length);
    push(
      { id: `supply-short:${rail}`, klass: "supply-short", refs: [], endpoints: [], what: `${name} shorted to ground`, circuit },
      true,
    );
  }

  for (const part of [...resolved.parts].sort((x, y) => compareText(x.ref, y.ref))) {
    if (part.card === null) continue;
    const ground = part.pins.find((p) => p.role === "ground");
    if (ground === undefined) continue;
    for (const supply of part.pins) {
      if (supply.role !== "power" || supply.direction === "out") continue;
      const s = `part:${part.ref}.${supply.id}`;
      const g = `part:${part.ref}.${ground.id}`;
      const short = copyCircuit(base);
      short.edges.push({ a: s, b: g, index: -1 });
      push(
        {
          id: `supply-short:${s}`,
          klass: "supply-short",
          refs: [part.ref],
          endpoints: [`${part.ref}.${supply.id}`, `${part.ref}.${ground.id}`],
          what: `${part.ref} ${supply.label} shorted to ${ground.label}`,
          circuit: short,
        },
        true,
      );
      // reversed-supply: the part's supply and ground pins exchange their wires.
      const swapped = copyCircuit(base);
      for (const e of swapped.edges) {
        for (const side of ["a", "b"] as const) {
          if (e[side] === s) e[side] = g;
          else if (e[side] === g) e[side] = s;
        }
      }
      push(
        {
          id: `reversed-supply:${s}`,
          klass: "reversed-supply",
          refs: [part.ref],
          endpoints: [`${part.ref}.${supply.id}`, `${part.ref}.${ground.id}`],
          what: `${part.ref} with supply and ground reversed`,
          circuit: swapped,
        },
        true,
      );
    }
  }

  // Protective resistors: missing, or ten times too big or small.
  for (const r of base.resistors) {
    const without = copyCircuit(base);
    without.resistors = without.resistors.filter((x) => x.ref !== r.ref);
    push(
      { id: `missing-component:${r.ref}`, klass: "missing-component", refs: [r.ref], endpoints: [], what: `${r.ref} left out`, circuit: without },
      false,
    );
    for (const factor of [SCALE, 1 / SCALE]) {
      const wrong = copyCircuit(base);
      for (const x of wrong.resistors) {
        if (x.ref === r.ref) {
          x.min *= factor;
          x.max *= factor;
        }
      }
      push(
        {
          id: `wrong-value:${r.ref}:${factor}`,
          klass: "wrong-value",
          refs: [r.ref],
          endpoints: [],
          what: `${r.ref} ${factor > 1 ? "ten times too large" : "ten times too small"}`,
          circuit: wrong,
        },
        false,
      );
    }
  }

  // Polarised parts the wrong way round.
  for (const d of base.diodes) {
    const flipped = copyCircuit(base);
    for (const x of flipped.diodes) {
      if (x.ref === d.ref) {
        x.anode = d.cathode;
        x.cathode = d.anode;
      }
    }
    push(
      { id: `reversed-polarity:${d.ref}`, klass: "reversed-polarity", refs: [d.ref], endpoints: [], what: `${d.ref} the wrong way round`, circuit: flipped },
      false,
    );
  }

  return faults.sort((x, y) => compareText(x.id, y.id));
}

/** Only these phases count as protection (16.2, 16.12). */
function countsAsProtection(gate: GateRequirement): boolean {
  return gate.phase === "part-alone" || gate.phase === "unpowered";
}

/** True when `gate` claims `fault`: it names the class and the meter shows the difference (16.10). */
export function gateClaims(
  gate: GateRequirement,
  base: Circuit,
  fault: FaultCase,
  resolved: ResolvedPlan,
): boolean {
  if (!countsAsProtection(gate)) return false;
  const check = gate.check;
  const expect = check.expect;
  if (expect === undefined || check.protects_against === undefined) return false;
  if (!check.protects_against.includes(fault.klass)) return false;
  const normal = evaluateGate(check, gate.ref, base, resolved.board);
  if (!readingMatches(normal, expect)) return false;
  const faulted = evaluateGate(check, gate.ref, fault.circuit, resolved.board);
  return readingDisjoint(faulted, expect);
}

/**
 * The registered rule: coverage of the generic gates. Recipe gates are not counted
 * here, so a plan never passes on a gate this rule cannot see (fail closed).
 */
export const coverageRule: Rule = {
  id: COVERAGE_RULE_ID,
  run(model: Model) {
    const resolved = model.resolution?.resolved ?? null;
    if (resolved === null || model.netlist === null) return {};
    return { problems: checkCoverage(resolved, generateGates(resolved, model.netlist)) };
  },
};

/** `GATE_COVERAGE_GAP` blockers for every damage fault no gate claims (16.11). */
export function checkCoverage(resolved: ResolvedPlan, gates: readonly GateRequirement[]): Problem[] {
  const base = buildCircuit(resolved);
  const baseNets = new Nets(base);
  // Same test as gateClaims, with the fault-independent half (phase, expect, unfaulted
  // reading inside the expected interval) worked out once per gate.
  const candidates = gates.filter((g) => {
    const { expect, protects_against: classes } = g.check;
    if (!countsAsProtection(g) || expect === undefined || classes === undefined) return false;
    return readingMatches(evaluateGate(g.check, g.ref, base, resolved.board, baseNets), expect);
  });
  const problems: Problem[] = [];
  for (const fault of buildFaults(resolved, base)) {
    const relevant = candidates.filter((g) => (g.check.protects_against ?? []).includes(fault.klass));
    if (relevant.length > 0) {
      const faultedNets = new Nets(fault.circuit);
      const claimed = relevant.some((g) =>
        readingDisjoint(
          evaluateGate(g.check, g.ref, fault.circuit, resolved.board, faultedNets),
          g.check.expect as NonNullable<GateRequirement["check"]["expect"]>,
        ),
      );
      if (claimed) continue;
    }
    problems.push({
      code: "GATE_COVERAGE_GAP",
      severity: defaultSeverity("GATE_COVERAGE_GAP"),
      refs: [...fault.refs].sort(compareText),
      endpoints: [...fault.endpoints].sort(compareText),
      message: `No meter check before power-on would catch ${fault.what}. IGOR cannot call this plan buildable until a check covers it.`,
      reason: `No part-alone or unpowered gate claims the ${fault.klass} fault (${fault.id}).`,
      rule: COVERAGE_RULE_ID,
      fix: null,
    });
  }
  return problems;
}
