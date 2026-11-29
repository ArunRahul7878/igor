/**
 * Planner-only types (spec planner, design "Data Models"). Everything that
 * appears in the BuildGuide JSON is generated from build-guide.schema.json into
 * src/parts/generated/build-guide.ts and imported from src/parts, never redeclared.
 * Pure: no I/O.
 */
import type { IGORBoardProfile, IGORBuildGuide, IGORPartCard } from "../parts";
import type { Problem } from "../rules";

/** A planner finding: the shape of a rules Problem, with `rule` set to `planner:<id>`. */
export interface PlannerProblem extends Problem {
  rule: `planner:${string}`;
}

/** Requirement 1.1. A failed result carries no guide. */
export type PlannerResult =
  | { ok: true; guide: IGORBuildGuide }
  | { ok: false; problems: PlannerProblem[]; codes: string[] };

/** One non-passive part with the passives that belong to it (Glossary: Module). */
export interface Module {
  leadRef: string;
  refs: string[];
}

export interface PipelineProblem {
  blocker: PlannerProblem;
}

export type StageResult<T> = { value: T } | PipelineProblem;

/** A part card's (or variant's) footprint, non-null. Derived from the generated card type. */
export type Footprint = NonNullable<IGORPartCard["physical"]["footprint"]>;

/** The board profile's breadboard grid, non-null. */
export type BoardGridData = NonNullable<IGORBoardProfile["physical"]["breadboard"]["grid"]>;

/** The board profile's breadboard mount, non-null. */
export type BoardMountData = NonNullable<IGORBoardProfile["physical"]["breadboard"]["mount"]>;

/** One entry of `BuildGuide.unverified_facts`. */
export type UnverifiedFact = IGORBuildGuide["unverified_facts"][number];

/** Builds a blocker. Refs and endpoints are sorted, as rules problems are. */
export function plannerBlocker(
  code: string,
  rule: string,
  parts: { refs?: readonly string[]; endpoints?: readonly string[]; message: string; reason: string },
): PlannerProblem {
  return {
    code,
    severity: "blocker",
    refs: [...(parts.refs ?? [])].sort(compareText),
    endpoints: [...(parts.endpoints ?? [])].sort(compareText),
    message: parts.message,
    reason: parts.reason,
    rule: `planner:${rule}`,
    fix: null,
  };
}

/** Ascending UTF-16 code-unit order, independent of locale. */
export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
