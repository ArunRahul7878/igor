/**
 * The planner's own faults, injected into the lab (spec 5, task 5.1). Pure.
 *
 * `plannerFaults` is the planner's `faultsOfGuide` on the guide's plan (the same
 * ids as every gate's `fault_signature`, with `rank` and the Damaging_Fault
 * classification); nothing is enumerated a second time here. `applyFault` puts
 * one into a circuit (a copy). The fault is removed by building the circuit
 * again with `fault = null`: no inverse patch is kept.
 */
import type { IGORBoardProfile, IGORBuildGuide, IGORPlan, Library } from "../parts";
import { faultSentence, faultsOfGuide, wordsFor } from "../planner";
import type { GuideFault } from "../planner";
import { resolvePlan } from "../rules";
import { benchAt, flatSteps } from "./build";
import type { Circuit } from "./circuit";
import { enumerateFaults as enumerateBenchFaults } from "./faults";
import type { Fault as BenchFault } from "./faults";
import { applyPlannerFault } from "./fault-apply";
import type { PlannerFault } from "./fault-apply";
import { readGate } from "./gate-read";
import type { LabContext } from "./gate-read";

export type { PlannerFault };

/** The planner's Fault: its change, stage, suspect, plus rank and Damaging_Fault classification. */
export type Fault = GuideFault;

export interface InjectableFault {
  readonly id: string;
  readonly fault: Fault;
  /** What is wrong and how to put it right, in the planner's own words. */
  readonly words: string;
  /** Why the fault is damaging at the end of its stage, or null when it is harmless. */
  readonly damaging: string | null;
  readonly rank: number;
  /** Index (in guide order) of the stage the fault belongs to. */
  readonly stageIndex: number;
}

/** Every planner fault of the guide, or null when the plan does not resolve. */
export function plannerFaults(guide: IGORBuildGuide, plan: IGORPlan, library: Library): Fault[] | null {
  const resolved = resolvePlan(plan, library).resolved;
  return resolved === null ? null : faultsOfGuide(guide, resolved);
}

/**
 * Faults that exist by step `stepIndex`: those of this stage or an earlier one,
 * in rank order (then id). Faults off the breadboard are never enumerated.
 */
export function injectableFaults(guide: IGORBuildGuide, plan: IGORPlan, library: Library, stepIndex: number): InjectableFault[] {
  const faults = plannerFaults(guide, plan, library);
  const resolved = resolvePlan(plan, library).resolved;
  const steps = flatSteps(guide);
  const here = steps[stepIndex];
  if (faults === null || resolved === null || here === undefined) return [];
  const words = wordsFor(resolved, guide.placements, guide.wires);
  const stageIndex = (id: string) => guide.stages.findIndex((s) => s.id === id);
  return faults
    .filter((f) => stageIndex(f.stage) <= here.stageIndex)
    .map((f) => {
      const s = faultSentence(f, words);
      return { id: f.id, fault: f, words: `${s.sentence} ${s.fix}`, damaging: f.damaging, rank: f.rank, stageIndex: stageIndex(f.stage) };
    })
    .sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The bench's own "leg moved" faults at a step: extras beside the planner's, labelled as such by the caller. */
export function injectableLegFaults(guide: IGORBuildGuide, plan: IGORPlan, library: Library, profile: IGORBoardProfile, stepIndex: number): BenchFault[] {
  const b = benchAt(guide, plan, profile, stepIndex);
  return b.ok ? enumerateBenchFaults(b.bench, library).filter((f) => f.kind === "leg-moved") : [];
}

/** A circuit with the fault in it: a copy, the input untouched. */
export function applyFault(circuit: Circuit, fault: PlannerFault): Circuit {
  return applyPlannerFault(circuit, fault);
}

export type JudgeFault = { ok: true; fault: InjectableFault; gateId: string } | { ok: false; error: "NO_CATCHING_GATE"; guide: string };

/**
 * The judge path's fault, chosen from the planner's list and the lab's own
 * reading: of every fault that an unpowered meter gate of the last module stage
 * (or its sub-stages) lists in its `fault_signature` and that makes that gate
 * read wrong on the faulted circuit, the first in rank order, then id. A gate
 * the lab cannot decide (`unknown`) is not a catching gate. Nothing is read from
 * a fixture; with none it selects nothing.
 */
export function judgeFault(ctx: LabContext): JudgeFault {
  const none: JudgeFault = { ok: false, error: "NO_CATCHING_GATE", guide: ctx.guide.plan_title };
  const modules = ctx.guide.stages.filter((s) => s.kind === "module");
  const last = modules[modules.length - 1];
  const faults = plannerFaults(ctx.guide, ctx.plan, ctx.library);
  if (last === undefined || faults === null) return none;
  const family = new Set(ctx.guide.stages.filter((s) => s.id === last.id || s.parent === last.id).map((s) => s.id));
  const gateIds = ctx.guide.stages.filter((s) => family.has(s.id)).flatMap((s) => s.steps.flatMap((x) => (x.kind === "gate" ? [x.gate_id] : [])));
  const gates = ctx.guide.gates.filter((g) => gateIds.includes(g.id) && g.phase === "unpowered" && g.expect !== null);
  const inSignature = new Set(gates.flatMap((g) => g.fault_signature.map((e) => e.id)));
  const stageOf = (id: string) => ctx.guide.stages.findIndex((s) => s.id === id);
  const candidates = faults
    .filter((f) => inSignature.has(f.id))
    .sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const resolved = resolvePlan(ctx.plan, ctx.library).resolved;
  if (resolved === null) return none;
  const words = wordsFor(resolved, ctx.guide.placements, ctx.guide.wires);
  for (const f of candidates) {
    for (const g of gates) {
      if (!g.fault_signature.some((e) => e.id === f.id)) continue;
      const r = readGate(ctx, g, f);
      if (r.reading !== null && r.reading.kind !== "unknown" && r.pass === false) {
        const s = faultSentence(f, words);
        return { ok: true, gateId: g.id, fault: { id: f.id, fault: f, words: `${s.sentence} ${s.fix}`, damaging: f.damaging, rank: f.rank, stageIndex: stageOf(f.stage) } };
      }
    }
  }
  return none;
}
