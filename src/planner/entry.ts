/**
 * `planBuild` (spec planner, task 6.4; Requirements 1.1-1.7, 13.3-13.5). Pure.
 *
 *   checkPlan -> resolvePlan -> planGuideParts (assignPins ... checkGuideCoverage)
 *   -> words (place-board step, gate texts) -> assembleGuide -> replayGuide
 *
 * Any rules blocker gives one RULES_BLOCKED problem listing them all (1.3). The
 * first pipeline stage that returns a blocker stops the run with that blocker
 * (1.4). A replayed netlist that differs from the rule check's gives
 * REPLAY_MISMATCH (13.3-13.5). Any thrown error becomes PLANNER_FAILED naming
 * the stage that threw (1.6). A failed result never carries a guide.
 */
import type { GuideGate, GuideStage, GuideStep, IGORBuildGuide, IGORPlan, Placement } from "../parts";
import { checkPlan, resolvePlan } from "../rules";
import type { CheckResult, ResolvedPlan, RuleContext } from "../rules";
import { assembleGuide } from "./assemble";
import { planGuideParts } from "./guide-parts";
import type { GuideParts } from "./guide-parts";
import { netMembers, replayGuide } from "./replay";
import { plannerBlocker } from "./types";
import type { PlannerProblem, PlannerResult } from "./types";
import { boardText, gateText, wordsFor } from "./words";

export class PlannerStageError extends Error {
  constructor(
    readonly stage: string,
    readonly cause: unknown,
  ) {
    super(`planner stage ${stage} failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "PlannerStageError";
  }
}

/** The pipeline's stage functions, replaceable in tests (1.6). */
export interface PipelineStages {
  guideParts: typeof planGuideParts;
  assemble: typeof assembleGuide;
  replay: typeof replayGuide;
}

export const DEFAULT_STAGES: PipelineStages = { guideParts: planGuideParts, assemble: assembleGuide, replay: replayGuide };

export interface DetailedResult {
  result: PlannerResult;
  check: CheckResult;
  /** The pipeline's parts when it got that far (for tests and the lab). */
  parts: GuideParts | null;
  resolved: ResolvedPlan | null;
}

function staged<T>(stage: string, run: () => T): T {
  try {
    return run();
  } catch (e) {
    if (e instanceof PlannerStageError) throw e;
    throw new PlannerStageError(stage, e);
  }
}

function failed(problem: PlannerProblem): PlannerResult {
  return { ok: false, problems: [problem], codes: [problem.code] };
}

/** Requirement 1.1: a guide for a plan the rules pass, or the reason there is none. */
export function planBuild(plan: IGORPlan, context: RuleContext): PlannerResult {
  return planBuildDetailed(plan, context).result;
}

export function planBuildDetailed(plan: IGORPlan, context: RuleContext, stages: PipelineStages = DEFAULT_STAGES): DetailedResult {
  let check: CheckResult | null = null;
  let parts: GuideParts | null = null;
  let resolved: ResolvedPlan | null = null;
  try {
    const checked = staged("check", () => checkPlan(plan, context));
    check = checked;
    const blockers = checked.problems.filter((p) => p.severity === "blocker");
    if (!checked.buildable || blockers.length > 0) {
      const codes = [...new Set(blockers.map((p) => p.code))];
      return {
        check: checked,
        parts,
        resolved,
        result: failed(
          plannerBlocker("RULES_BLOCKED", "entry", {
            refs: [...new Set(blockers.flatMap((p) => p.refs))],
            endpoints: [...new Set(blockers.flatMap((p) => p.endpoints))],
            message: `IGOR's rule check found ${blockers.length === 1 ? "a problem" : `${blockers.length} problems`} to fix before it can write a guided build: ${blockers.map((p) => p.message).join(" ")}`,
            reason: `Rule check blockers: ${codes.join(", ")}.`,
          }),
        ),
      };
    }
    const r = staged("resolve", () => resolvePlan(plan, context.library).resolved);
    if (r === null) throw new PlannerStageError("resolve", new Error("a buildable plan did not resolve"));
    resolved = r;
    const pieces = staged("guide-parts", () => stages.guideParts(r, checked));
    if ("blocker" in pieces) return { check: checked, parts, resolved, result: failed(pieces.blocker) };
    parts = pieces.value;
    const p = parts;

    const worded = staged("words", () => withWords(p, r));
    const guide = staged("assemble", () =>
      stages.assemble(plan, checked, worded.stages, worded.gates, p.omitted_gates, p.placements, p.wires, p.unverified_facts, p.breadboards),
    );
    const replayed = staged("replay", () => stages.replay(guide, context.library));
    const want = netMembers(checked.netlist ?? { nets: [] });
    const got = netMembers(replayed);
    if (want.join("\n") !== got.join("\n")) {
      const missing = want.filter((n) => !got.includes(n));
      const extra = got.filter((n) => !want.includes(n));
      return {
        check: checked,
        parts,
        resolved,
        result: failed(
          plannerBlocker("REPLAY_MISMATCH", "replay", {
            message: "IGOR laid the parts out, but the layout would not join the same pins the plan joins, so it will not show this guide.",
            reason: `Checked nets missing from the replay: ${missing.join("; ") || "none"}. Replayed nets not in the check: ${extra.join("; ") || "none"}.`,
          }),
        ),
      };
    }
    return { check: checked, parts, resolved, result: { ok: true, guide } };
  } catch (e) {
    const stage = e instanceof PlannerStageError ? e.stage : "unknown";
    const detail = e instanceof PlannerStageError ? e.message : e instanceof Error ? e.message : String(e);
    return {
      check: check ?? ({ buildable: false, problems: [], codes: [], netlist: null, supply: [], constraints: [], runtime: {}, gates: [] } as CheckResult),
      parts,
      resolved,
      result: failed(
        plannerBlocker("PLANNER_FAILED", stage, {
          message: "Something went wrong inside IGOR while it planned this build, so there is no guide. The plan itself may be fine.",
          reason: `Stage ${stage}: ${detail}`,
        }),
      ),
    };
  }
}

/**
 * The place-board step at the start of S0 (the DevKit goes in before any feeder
 * wire; replay reads the board's holes from it), every gate's one-sentence text,
 * and a part-alone resistance check given the plan value the rules computed for
 * the same resistor (the card's own range is a placeholder the card says the
 * planner replaces).
 */
export function withWords(parts: GuideParts, resolved: ResolvedPlan): { stages: GuideStage[]; gates: GuideGate[] } {
  const words = wordsFor(resolved, parts.placements, parts.wires);
  const boardPlacement = parts.placements.find((p) => p.ref === null) as Placement | undefined;
  const stages = parts.stages.map((s, i): GuideStage => {
    if (i !== 0 || boardPlacement === undefined) return s;
    const at = s.steps.findIndex((x) => x.kind === "unplug") + 1;
    const step = { kind: "place-board", text: boardText(boardPlacement, resolved.board) } as const;
    const steps = [...s.steps.slice(0, at), step, ...s.steps.slice(at)] as Omit<GuideStep, "id">[];
    return { ...s, steps: steps.map((x, n) => ({ ...x, id: `${s.id}.${n + 1}` }) as GuideStep) };
  });
  const gates = parts.gates.map((g): GuideGate => {
    let gate = g;
    if (g.phase === "part-alone" && g.kind === "resistance" && g.ref !== null) {
      const plan = parts.gates.find((x) => x.ref === g.ref && x.kind === "resistance" && x.phase === "unpowered" && x.expect !== null);
      if (plan !== undefined) gate = { ...g, expect: plan.expect };
    }
    const { id, ref, phase, kind, source, title, ...rest } = gate;
    return { id, ref, phase, kind, source, title, text: gateText(gate, words), ...rest };
  });
  return { stages, gates };
}

/** A failed result's problems as one sentence each, for a beginner. */
export function blockerSentences(result: PlannerResult): string[] {
  return result.ok ? [] : result.problems.map((p) => p.message);
}

export type { IGORBuildGuide };
