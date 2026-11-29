/**
 * Reading one planner gate with the lab's meter (spec 5, tasks 4.4 and 5). Pure.
 *
 * The gate says where the probes go (a part's leg, a header pin, a rail, or a
 * hole) and what to expect; the lab builds the circuit as of the gate's step
 * (with an optional planner fault), puts the meter on the same nodes and reads.
 * A part-alone gate is read on the part by itself. Gates that are not meter
 * readings (self-test, label-confirm, a part's own output level) have no mode
 * and are not read here (a `bound` check reads a part's own output level, which
 * is device behaviour, `simulateRun`).
 */
import type { GuideGate, IGORBoardProfile, IGORBuildGuide, IGORPlan, Library } from "../parts";
import { stripOf } from "../planner";
import { circuitAt, flatSteps, stepOfGate } from "./build";
import { partAloneCircuit } from "./circuit";
import type { Circuit, CircuitResult, MeterMode, NodeId } from "./circuit";
import { heldJoins } from "./connectivity";
import type { PlannerFault } from "./fault-apply";
import { measure, meetsReading } from "./meter";
import type { GateExpect, Reading } from "./meter";

export interface LabContext {
  readonly guide: IGORBuildGuide;
  readonly plan: IGORPlan;
  readonly library: Library;
  readonly profile: IGORBoardProfile;
}

export interface GateRead {
  readonly gateId: string;
  readonly stepIndex: number;
  readonly mode: MeterMode | null;
  readonly reading: Reading | null;
  /** True only for a decided reading inside the gate's expectation; null when the gate is not a meter reading. */
  readonly pass: boolean | null;
  readonly simulated: true;
  /** Why there is no reading or no pass, in a sentence; empty when the gate passed. */
  readonly note: string;
}

/** The meter mode a gate is read in, or null when it is not a meter reading. */
export function modeOf(gate: GuideGate): MeterMode | null {
  const e = gate.expect;
  if (e === null) return null;
  switch (gate.kind) {
    case "continuity":
    case "isolation":
      return "continuity";
    case "resistance":
      return "resistance";
    case "diode":
      return "diode";
    case "rail-voltage":
      return "unit" in e && (e.unit === "V" || e.unit === "mV") ? "dc-voltage" : null;
    default:
      return null;
  }
}

/** Refs held down for this gate: the part whose card says its user action joins two pins. */
export function heldOf(gate: GuideGate, ctx: Pick<LabContext, "plan" | "library">): ReadonlySet<string> {
  if (gate.ref === null || gate.user_action === null) return new Set();
  const entry = ctx.plan.parts.find((p) => p.ref === gate.ref);
  const card = entry === undefined ? undefined : ctx.library.partCards.get(entry.part)?.card;
  if (card === undefined) return new Set();
  const same = card.checks.meter.some(
    (m) => (m as { user_action?: string }).user_action === gate.user_action && m.red === gate.red_probe && m.black === gate.black_probe,
  );
  return same && heldJoins(card).length > 0 ? new Set([gate.ref]) : new Set();
}

type Which = "red" | "black";

/** The circuit node a gate's probe touches, or null when the circuit has none. */
export function probeNode(circuit: Circuit, profile: IGORBoardProfile, gate: GuideGate, which: Which): NodeId | null {
  const node = which === "red" ? gate.red_node : gate.black_node;
  const hole = which === "red" ? gate.red : gate.black;
  if (node !== null) {
    const found = nodeOfKey(circuit, profile, node);
    if (found !== null) return found;
  }
  if (hole !== null && !("body" in hole)) return stripOf(hole);
  return null;
}

/** The circuit node for a netlist node key (`part:R1.1`, `board:D26`, `rail:GND`), or null when the board has no such pin. */
export function nodeOfKey(circuit: Circuit, profile: IGORBoardProfile, key: string): NodeId | null {
  const pins = circuit.board?.pins ?? [];
  const labelOf = (id: string) => id.slice(id.indexOf(".") + 1).toLowerCase();
  if (key.startsWith("part:")) return key;
  if (key.startsWith("board:")) return pins.find((p) => labelOf(p.pin) === key.slice(6).toLowerCase())?.node ?? null;
  if (key.startsWith("rail:")) {
    const rail = profile.power.rails.find((r) => r.provides === key.slice(5));
    return rail === undefined ? null : (pins.find((p) => labelOf(p.pin) === rail.pin.toLowerCase())?.node ?? null);
  }
  return null;
}

function withNodes(circuit: Circuit, nodes: readonly NodeId[]): Circuit {
  const missing = nodes.filter((n) => !circuit.nodes.includes(n));
  return missing.length === 0 ? circuit : { ...circuit, nodes: [...circuit.nodes, ...missing].sort() };
}

function none(gate: GuideGate, stepIndex: number, mode: MeterMode | null, note: string): GateRead {
  return { gateId: gate.id, stepIndex, mode, reading: null, pass: null, simulated: true, note };
}

/**
 * The lab's reading of one gate on the circuit as of its step, with `fault`
 * injected (or none). Part-alone gates read the part by itself.
 */
export function readGate(ctx: LabContext, gate: GuideGate, fault: PlannerFault | null): GateRead {
  const stepIndex = stepOfGate(ctx.guide, gate.id);
  const mode = modeOf(gate);
  if (mode === null || gate.expect === null) return none(gate, stepIndex, null, "This check is not a meter reading.");
  if (stepIndex < 0) return none(gate, stepIndex, mode, `Gate ${gate.id} is not a step of the guide.`);

  let built: CircuitResult;
  if (gate.phase === "part-alone") {
    const entry = ctx.plan.parts.find((p) => p.ref === gate.ref);
    if (entry === undefined) return none(gate, stepIndex, mode, `${gate.ref} is not in the plan.`);
    built = partAloneCircuit(
      { ref: entry.ref, part: entry.part, ...(entry.value !== undefined ? { value: entry.value } : {}), ...(entry.variant !== undefined ? { variant: entry.variant } : {}), legs: [] },
      ctx.library,
    );
  } else {
    built = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, stepIndex, fault, { held: heldOf(gate, ctx) });
  }
  if (!built.ok) return none(gate, stepIndex, mode, built.reasons.join(" "));
  const red = probeNode(built.circuit, ctx.profile, gate, "red");
  const black = probeNode(built.circuit, ctx.profile, gate, "black");
  // A strip no element touches is a real, isolated node; a part pin the part does not have is not.
  const absentPin = [red, black].find((n) => n !== null && n.startsWith("part:") && !built.circuit.nodes.includes(n));
  const reading: Reading =
    red === null || black === null
      ? { kind: "unknown", reason: "A probe is not on anything in this build yet.", simulated: true }
      : absentPin !== undefined
        ? { kind: "unknown", reason: `The check puts a probe on ${absentPin?.slice(5)}, which is not a pin of that part as chosen in the plan.`, simulated: true }
        : measure(withNodes(built.circuit, [red, black]), red, black, mode);
  const pass = meetsReading(reading, gate.expect as GateExpect);
  const note = pass ? "" : reading.kind === "unknown" ? reading.reason : "The reading is outside what the check expects.";
  return { gateId: gate.id, stepIndex, mode, reading, pass, simulated: true, note };
}

/** Every gate of the guide read in step order. */
export function readAllGates(ctx: LabContext, fault: PlannerFault | null): GateRead[] {
  const steps = flatSteps(ctx.guide);
  const out: GateRead[] = [];
  for (const f of steps) {
    if (f.step.kind !== "gate") continue;
    const id = f.step.gate_id;
    const gate = ctx.guide.gates.find((g) => g.id === id);
    if (gate !== undefined) out.push(readGate(ctx, gate, fault));
  }
  return out;
}
