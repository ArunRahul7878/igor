/**
 * Guide assembly (spec planner, task 6.2; Requirements 1.5, 14.1-14.3). Pure.
 *
 * Builds the BuildGuide object in exactly the schema's top-level key order from
 * what the pipeline produced, and copies the rule check's warnings and notes
 * into `notes` as plain text. Reads nothing beyond its arguments.
 */
import type { IGORBuildGuide, IGORPlan, Placement, Wire, GuideGate, GuideStage } from "../parts";
import type { CheckResult } from "../rules";
import type { UnverifiedFact } from "./types";

export type BreadboardSummary = IGORBuildGuide["breadboards"][number];

export function assembleGuide(
  plan: IGORPlan,
  checkResult: CheckResult,
  stages: readonly GuideStage[],
  gates: readonly GuideGate[],
  omittedGates: readonly { id: string; reason: "NEEDS_SOLVER" }[],
  placements: readonly Placement[],
  wires: readonly Wire[],
  unverifiedFacts: readonly UnverifiedFact[],
  breadboards: readonly BreadboardSummary[],
): IGORBuildGuide {
  return {
    schema_version: "1.0",
    plan_title: plan.title,
    revision: plan.revision?.rev ?? null,
    board: plan.board,
    breadboards: [...breadboards],
    placements: [...placements],
    wires: [...wires],
    stages: [...stages],
    gates: [...gates],
    omitted_gates: [...omittedGates],
    unverified_facts: [...unverifiedFacts],
    notes: checkResult.problems.filter((p) => p.severity !== "blocker").map((p) => p.message),
  };
}
