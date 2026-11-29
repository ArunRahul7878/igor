/**
 * The circuit of a planner guide at one step (spec 5, virtual-lab, task 3.1). Pure.
 *
 * The planner's `BuildGuide` says where every part and wire sits, but a placement
 * carries no card id, plan value or variant (those live in the plan the guide was
 * built from). `circuitAt` therefore takes the plan as well; nothing in the
 * planner changed for it. The guide's steps are the build's order: a place-part
 * or place-wire step puts its part or wire on the bench, a plug-in step powers
 * the board until the next unplug step. A gate does not change the circuit, so
 * the circuit "at" a gate step is the build as of that step.
 *
 * Step indexes count every step of every stage in guide order, from 0.
 */
import type { IGORBoardProfile, IGORBuildGuide, IGORPlan, Library, GuideStep } from "../parts";
import { gridOf, holeId } from "../planner";
import type { Bench, BenchLeg, BenchPart, BenchPin, BenchWire } from "./connectivity";
import { circuitFromBench } from "./circuit";
import type { CircuitResult } from "./circuit";
import { applyPlannerFault } from "./fault-apply";
import type { PlannerFault } from "./fault-apply";

export interface FlatStep {
  /** Position in the guide's step order, from 0. */
  readonly index: number;
  readonly stageIndex: number;
  readonly stageId: string;
  readonly step: GuideStep;
}

/** Every step of every stage in order. */
export function flatSteps(guide: Pick<IGORBuildGuide, "stages">): FlatStep[] {
  const out: FlatStep[] = [];
  guide.stages.forEach((s, stageIndex) => {
    for (const step of s.steps) out.push({ index: out.length, stageIndex, stageId: s.id, step });
  });
  return out;
}

/** Index of the step that holds this gate, or -1. */
export function stepOfGate(guide: Pick<IGORBuildGuide, "stages">, gateId: string): number {
  return flatSteps(guide).find((f) => f.step.kind === "gate" && f.step.gate_id === gateId)?.index ?? -1;
}

/** True when USB is plugged in at this step: the last plug-in or unplug step at or before it is a plug-in. */
export function poweredAt(steps: readonly FlatStep[], stepIndex: number): boolean {
  let powered = false;
  for (const f of steps) {
    if (f.index > stepIndex) break;
    if (f.step.kind === "plug-in") powered = true;
    else if (f.step.kind === "unplug") powered = false;
  }
  return powered;
}

export interface CircuitAtOptions {
  /** Refs of parts held down while measuring (a pressed button). */
  readonly held?: ReadonlySet<string>;
  /** Override the guide's plug-in and unplug steps. Default: derived from the steps. */
  readonly powered?: boolean;
  /** Output pins the firmware drives (printed label to level), only while powered. */
  readonly drive?: ReadonlyMap<string, "high" | "low">;
  /** Opt-in assumed-healthy basis, see `BenchCircuitOptions.assume`. Default: none. */
  readonly assume?: "healthy";
}

/** The bench (what sits in which hole) after the steps up to and including `stepIndex`. */
export function benchAt(
  guide: IGORBuildGuide,
  plan: IGORPlan,
  profile: IGORBoardProfile,
  stepIndex: number,
): { ok: true; bench: Bench } | { ok: false; reasons: string[] } {
  const steps = flatSteps(guide);
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= steps.length) {
    return { ok: false, reasons: [`Step ${stepIndex} is not a step of this guide (it has ${steps.length}).`] };
  }
  const reasons: string[] = [];
  const grid = gridOf(profile);
  const pins: BenchPin[] = [];
  const parts: BenchPart[] = [];
  const wires: BenchWire[] = [];
  for (const f of steps) {
    if (f.index > stepIndex) break;
    const s = f.step;
    if (s.kind === "place-board") {
      const board = guide.placements.find((p) => p.ref === null);
      if (board === undefined) reasons.push("The guide places no board.");
      else
        for (const h of board.holes) pins.push({ id: h.pin_id, label: h.pin_id.slice(h.pin_id.indexOf(".") + 1), hole: holeId(h.hole) });
    } else if (s.kind === "place-part") {
      const placement = guide.placements.find((p) => p.ref === s.ref);
      const entry = plan.parts.find((p) => p.ref === s.ref);
      if (placement === undefined || entry === undefined) {
        reasons.push(`${s.ref} is in the guide but not in the plan, so the lab cannot tell which part card it is.`);
        continue;
      }
      const legs: BenchLeg[] = placement.holes.map((h) => ({ pin: h.pin_id, hole: holeId(h.hole) }));
      parts.push({
        ref: s.ref,
        part: entry.part,
        ...(entry.value !== undefined ? { value: entry.value } : {}),
        ...(entry.variant !== undefined ? { variant: entry.variant } : {}),
        legs,
      });
    } else if (s.kind === "place-wire") {
      const w = guide.wires.find((x) => x.id === s.wire_id);
      if (w === undefined) reasons.push(`The guide has no wire ${s.wire_id}.`);
      else wires.push({ id: w.id, from: holeId(w.from), to: holeId(w.to) });
    }
  }
  if (reasons.length > 0) return { ok: false, reasons };
  return { ok: true, bench: { grid, pins, parts, wires } };
}

/**
 * The circuit of the guide as built after step `stepIndex`, with the planner
 * `fault` injected (or none). Never mutates its inputs. Returns reasons for an
 * out-of-range step, a part the plan does not name, a part card the library
 * lacks, or a hole off the breadboards; never throws.
 */
export function circuitAt(
  guide: IGORBuildGuide,
  plan: IGORPlan,
  library: Library,
  profile: IGORBoardProfile,
  stepIndex: number,
  fault: PlannerFault | null,
  options: CircuitAtOptions = {},
): CircuitResult {
  const b = benchAt(guide, plan, profile, stepIndex);
  if (!b.ok) return b;
  const powered = options.powered ?? poweredAt(flatSteps(guide), stepIndex);
  const base = circuitFromBench(b.bench, library, profile, { held: options.held, powered, drive: options.drive, assume: options.assume });
  if (!base.ok || fault === null) return base;
  return { ok: true, circuit: applyPlannerFault(base.circuit, fault) };
}
