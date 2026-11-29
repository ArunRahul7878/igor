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
import { partAloneCircuit, statedPairCircuit } from "./circuit";
import type { AssumedFact, Circuit, CircuitResult, MeterMode, NodeId } from "./circuit";
import { heldJoins } from "./connectivity";
import type { PlannerFault } from "./fault-apply";
import { measure, meetsReading, missingWords } from "./meter";
import type { GateExpect, MissingFact, Reading } from "./meter";

export interface LabContext {
  readonly guide: IGORBuildGuide;
  readonly plan: IGORPlan;
  readonly library: Library;
  readonly profile: IGORBoardProfile;
  /**
   * Opt-in. `"healthy"`: a reading the lab cannot decide from the cards and the board profile
   * is retried with the cards' own stated healthy readings standing in for the missing models.
   * The result carries `basis: "assumed-healthy"` and names the missing fact. Default: none,
   * and an unknown reading never passes.
   */
  readonly assume?: "healthy";
  /**
   * Opt-in. `"report"`: `runState` lists the gates the lab cannot decide in `unknownGates` and decides
   * `alive` from the decided gates only. Default: none, and an unknown gate still keeps the build from being alive.
   * An unknown gate is never reported as passed either way.
   */
  readonly unknown?: "report";
}

/** How a reading was reached: from the model alone, or with a card's stated healthy reading standing in for a missing one. */
export type Basis = "solved" | "assumed-healthy";

/** A reading with its basis (the shared shape of a gate reading and a two-probe reading). */
export interface BasedReading {
  readonly reading: Reading;
  readonly basis: Basis;
  /** The first missing fact that made the model-only reading unknown (set whenever the basis is assumed-healthy, and on an unknown reading); null otherwise. */
  readonly missing: string | null;
  /** The same fact, structured (which part or board, which pins), or null. */
  readonly fact: MissingFact | null;
  /** The fact in a few words for a person ("what is inside BZ1 between VCC and IO"), or null. */
  readonly words: string | null;
  /** The assumptions the reading rests on; empty unless the basis is assumed-healthy. */
  readonly assumed: readonly AssumedFact[];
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
  /** `solved` unless `LabContext.assume` was set and the reading needed it. */
  readonly basis: Basis;
  /** The missing fact behind an assumed-healthy or unknown reading, else null. */
  readonly missing: string | null;
  /** The same fact, structured, or null. */
  readonly fact: MissingFact | null;
  /** The fact in a few words for a person, or null. */
  readonly words: string | null;
  /** The assumptions an assumed-healthy reading rests on; empty otherwise. */
  readonly assumed: readonly AssumedFact[];
}

/**
 * Reads two nodes on `plain` (the model alone). When `assumed` is given and the plain
 * reading is unknown, reads again on `assumed`; a decided result there is returned
 * with `basis: "assumed-healthy"`, the plain reading's reason as the missing fact, and the
 * assumptions. A decided plain reading is never replaced.
 */
export function measureBased(plain: Circuit, assumed: Circuit | null, red: NodeId, black: NodeId, mode: MeterMode): BasedReading {
  const based = (reading: Reading, basis: Basis, missing: string | null, fact: MissingFact | null, assumedFacts: readonly AssumedFact[]): BasedReading => ({
    reading,
    basis,
    missing,
    fact,
    words: fact === null ? null : missingWords(fact),
    assumed: assumedFacts,
  });
  const first = measure(withNodes(plain, [red, black]), red, black, mode);
  if (first.kind !== "unknown") return based(first, "solved", null, null, []);
  const firstFact = first.missing ?? null;
  if (assumed !== null && (assumed.assumed?.length ?? 0) > 0) {
    const second = measure(withNodes(assumed, [red, black]), red, black, mode);
    if (second.kind !== "unknown") return based(second, "assumed-healthy", first.reason, firstFact, assumed.assumed ?? []);
    return based(second, "solved", second.reason, second.missing ?? null, []);
  }
  return based(first, "solved", first.reason, firstFact, []);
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
  return { gateId: gate.id, stepIndex, mode, reading: null, pass: null, simulated: true, note, basis: "solved", missing: null, fact: null, words: null, assumed: [] };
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

  const build = (assume: "healthy" | undefined): CircuitResult => {
    if (gate.phase === "part-alone") {
      const entry = ctx.plan.parts.find((p) => p.ref === gate.ref);
      if (entry === undefined) return { ok: false, reasons: [`${gate.ref} is not in the plan.`] };
      return partAloneCircuit(
        { ref: entry.ref, part: entry.part, ...(entry.value !== undefined ? { value: entry.value } : {}), ...(entry.variant !== undefined ? { variant: entry.variant } : {}), legs: [] },
        ctx.library,
        assume,
      );
    }
    return circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, stepIndex, fault, { held: heldOf(gate, ctx), ...(assume !== undefined ? { assume } : {}) });
  };
  const built = build(undefined);
  if (!built.ok) return none(gate, stepIndex, mode, built.reasons.join(" "));
  const red = probeNode(built.circuit, ctx.profile, gate, "red");
  const black = probeNode(built.circuit, ctx.profile, gate, "black");
  let assumedBuilt: CircuitResult | null = null;
  if (ctx.assume === "healthy") {
    assumedBuilt = build("healthy");
    // A part-alone gate on a pair the card itself states a healthy reading for: that statement is end-to-end, so it is the reading.
    const entry = gate.phase === "part-alone" ? ctx.plan.parts.find((p) => p.ref === gate.ref) : undefined;
    if (entry !== undefined && red?.startsWith("part:") === true && black?.startsWith("part:") === true) {
      const pin = (n: string) => n.slice(n.indexOf(".") + 1);
      const pair = statedPairCircuit(
        { ref: entry.ref, part: entry.part, ...(entry.value !== undefined ? { value: entry.value } : {}), ...(entry.variant !== undefined ? { variant: entry.variant } : {}), legs: [] },
        ctx.library,
        pin(red),
        pin(black),
      );
      if (pair !== null) assumedBuilt = pair;
    }
  }
  // A strip no element touches is a real, isolated node; a part pin the part does not have is not.
  const absentPin = [red, black].find((n) => n !== null && n.startsWith("part:") && !built.circuit.nodes.includes(n) && !(assumedBuilt?.ok === true && assumedBuilt.circuit.nodes.includes(n)));
  const based: BasedReading =
    red === null || black === null
      ? {
          reading: { kind: "unknown", reason: "A probe is not on anything in this build yet.", missing: { code: "probe-off-circuit" }, simulated: true },
          basis: "solved",
          missing: "A probe is not on anything in this build yet.",
          fact: { code: "probe-off-circuit" },
          words: missingWords({ code: "probe-off-circuit" }),
          assumed: [],
        }
      : absentPin !== undefined
        ? {
            reading: { kind: "unknown", reason: `The check puts a probe on ${absentPin?.slice(5)}, which is not a pin of that part as chosen in the plan.`, missing: { code: "probe-off-circuit" }, simulated: true },
            basis: "solved",
            missing: `${absentPin?.slice(5)} is not a pin of that part as chosen in the plan.`,
            fact: { code: "probe-off-circuit" },
            words: missingWords({ code: "probe-off-circuit" }),
            assumed: [],
          }
        : measureBased(built.circuit, assumedBuilt?.ok === true ? assumedBuilt.circuit : null, red, black, mode);
  const reading = based.reading;
  const pass = meetsReading(reading, gate.expect as GateExpect);
  const note = pass ? "" : reading.kind === "unknown" ? reading.reason : "The reading is outside what the check expects.";
  return { gateId: gate.id, stepIndex, mode, reading, pass, simulated: true, note, basis: based.basis, missing: based.missing, fact: based.fact, words: based.words, assumed: based.assumed };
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
