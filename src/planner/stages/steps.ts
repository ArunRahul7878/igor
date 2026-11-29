/**
 * Stage drafts and step assembly (spec planner, Requirement 6). Pure.
 *
 * A `StageDraft` is a Stage before its steps exist: which parts it places and
 * which wires, in order. Stage `S0` holds the Feeder_Wires (6.1); `S1`, `S2`, ...
 * one Module each (6.2), in Module order; a Sub_Stage (`S2a`, ...) holds one
 * Held_Back_Wire (7.4). `buildSteps` turns a draft and its gates into the fixed
 * step order of 6.4:
 *
 *   unplug; per part with part-alone gates a confirm-labels step and those gates;
 *   place-part per part; place-wire per wire, with each unpowered gate right after
 *   the wire it waits for (or right before the wire an `order_before` names);
 *   the remaining unpowered gates; plug-in; powered gates; self-test gates;
 *   stage-done.
 *
 * Every step id is `<stage id>.<n>` (reconciliation 003c, section 3), so the UI
 * can start at a step. `plug-in` and `stage-done` are emitted even when a stage
 * has no powered or self-test gate (6.8).
 */
import type { GuideGate, GuideStep, Wire } from "../../parts";
import type { Module } from "../types";
import { plugInText, stageDoneText, unplugText } from "../words";

export interface StageDraft {
  id: string;
  kind: "power" | "module" | "sub";
  /** Parent stage id of a Sub_Stage, else null. */
  parent: string | null;
  /** Lead ref of a module stage, else null. */
  leadRef: string | null;
  /** Parts placed in this stage, in place order. */
  refs: string[];
  /** Wire ids placed in this stage, in place order. */
  wires: string[];
}

/** S0 for the feeders, then one stage per Module, wires in the order `buildWires` gave them. */
export function draftStages(modules: readonly Module[], wires: readonly Wire[]): StageDraft[] {
  const drafts: StageDraft[] = [{ id: "S0", kind: "power", parent: null, leadRef: null, refs: [], wires: [] }];
  modules.forEach((m, i) => drafts.push({ id: `S${i + 1}`, kind: "module", parent: null, leadRef: m.leadRef, refs: [...m.refs], wires: [] }));
  for (const w of wires) {
    const d = drafts.find((x) => x.id === w.stage_id);
    if (d === undefined) throw new Error(`wire ${w.id} names stage ${w.stage_id}, which has no module`);
    d.wires.push(w.id);
  }
  return drafts;
}

export interface GateSlots {
  partAlone: readonly GuideGate[];
  unpowered: readonly GuideGate[];
  powered: readonly GuideGate[];
  selfTest: readonly GuideGate[];
}

/** Where unpowered gates sit among the wires; a gate in neither map goes after the last wire. */
export interface GatePositions {
  beforeWire?: ReadonlyMap<string, string>;
  afterWire?: ReadonlyMap<string, string>;
}

export interface StepTexts {
  confirmLabels(ref: string): string;
  placePart(ref: string): string;
  placeWire(wire: Wire): string;
}

const NO_POSITIONS: GatePositions = {};

/** A step without its id (distributes over the step union). */
type StepBody = GuideStep extends infer S ? (S extends unknown ? Omit<S, "id"> : never) : never;

/** Requirement 6.4-6.8: the steps of one Stage or Sub_Stage. `wires` are the stage's wires in place order. */
export function buildSteps(
  stage: { id: string; refs: readonly string[] },
  wires: readonly Wire[],
  gateSlots: GateSlots,
  positions: GatePositions = NO_POSITIONS,
  texts: StepTexts = PLAIN_TEXTS,
): GuideStep[] {
  const steps: StepBody[] = [];
  const gate = (g: GuideGate) => steps.push({ kind: "gate", gate_id: g.id });
  steps.push({ kind: "unplug", text: unplugText() });

  const alone = new Map<string, GuideGate[]>();
  for (const g of gateSlots.partAlone) {
    const ref = g.ref ?? "";
    alone.set(ref, [...(alone.get(ref) ?? []), g]);
  }
  const aloneOrder = [...stage.refs, ...[...alone.keys()].filter((r) => !stage.refs.includes(r))];
  for (const ref of aloneOrder) {
    const gs = alone.get(ref);
    if (gs === undefined) continue;
    steps.push({ kind: "confirm-labels", ref, text: texts.confirmLabels(ref), gate_ids: gs.map((g) => g.id) });
    gs.forEach(gate);
  }
  for (const ref of stage.refs) steps.push({ kind: "place-part", ref, text: texts.placePart(ref) });

  const before = positions.beforeWire ?? new Map<string, string>();
  const after = positions.afterWire ?? new Map<string, string>();
  for (const w of wires) {
    for (const g of gateSlots.unpowered) if (before.get(g.id) === w.id) gate(g);
    steps.push({ kind: "place-wire", wire_id: w.id, text: texts.placeWire(w) });
    for (const g of gateSlots.unpowered) if (after.get(g.id) === w.id) gate(g);
  }
  const wireIds = new Set(wires.map((w) => w.id));
  for (const g of gateSlots.unpowered) {
    const b = before.get(g.id);
    const a = after.get(g.id);
    if ((b === undefined || !wireIds.has(b)) && (a === undefined || !wireIds.has(a))) gate(g);
  }
  steps.push({ kind: "plug-in", text: plugInText() });
  gateSlots.powered.forEach(gate);
  gateSlots.selfTest.forEach(gate);
  steps.push({ kind: "stage-done", text: stageDoneText() });
  return steps.map((s, i) => ({ ...s, id: `${stage.id}.${i + 1}` }) as GuideStep);
}

const PLAIN_TEXTS: StepTexts = {
  confirmLabels: (ref) => `Check the printed labels on ${ref} before it goes on the breadboard.`,
  placePart: (ref) => `Place ${ref}.`,
  placeWire: (w) => `Place wire ${w.id}.`,
};
