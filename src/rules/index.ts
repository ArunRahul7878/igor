/**
 * Public API of src/rules (Requirement 19.1). Pure: no I/O, no clock, no AI.
 * Bodies are filled in by later task groups.
 */
import { validateDocument } from "../parts";
import type { IGORPlan } from "../parts";
import { buildModel } from "./context";
import { converge } from "./fixes/converge";
import { finalizeFixes } from "./fixes/finalize";
import { applyPatch } from "./fixes/patch";
import { defaultSeverity } from "./problems";
import { refusalProblems } from "./refuse";
import { RULES, buildResult, runRules } from "./runner";
import type {
  AcceptResult,
  CheckResult,
  RuleContext,
} from "./types";

export type {
  AcceptResult,
  CheckResult,
  Fix,
  GateRequirement,
  PatchOp,
  Problem,
  RecipeIssue,
  RecipeTestFailure,
  RuleContext,
} from "./types";
export { runRules } from "./runner";
export type { Model, Rule, RuleOutput } from "./runner";

/**
 * Steps 1 and 2: validate the plan against the schema; if invalid, return one
 * PLAN_INVALID blocker and run nothing else. Otherwise run the registered rules.
 */
export function checkPlan(plan: unknown, context: RuleContext): CheckResult {
  const raw = (p: unknown): CheckResult => rawCheck(p, context);
  return finalizeFixes(plan as IGORPlan, raw(plan), (p) => raw(p));
}

function rawCheck(plan: unknown, context: RuleContext): CheckResult {
  const { issues } = validateDocument(
    context.validator,
    "igor-plan",
    "plan",
    plan,
  );
  if (issues.length > 0) {
    const first = issues[0];
    return buildResult({
      problems: [
        {
          code: "PLAN_INVALID",
          severity: defaultSeverity("PLAN_INVALID"),
          refs: [],
          endpoints: [],
          message: `The plan is not in IGOR format at ${first.path}: ${first.message}.`,
          reason: `Schema keyword "${first.keyword}" failed at ${first.path}.`,
          rule: "plan-schema",
          fix: null,
        },
      ],
      gates: [],
      constraints: [],
      supply: [],
      runtime: {},
      netlist: null,
    });
  }
  // Refusals decide first: when one applies, nothing else is reported.
  const refusals = refusalProblems(plan as IGORPlan, context.library);
  if (refusals.length > 0) {
    return buildResult({
      problems: refusals,
      gates: [],
      constraints: [],
      supply: [],
      runtime: {},
      netlist: null,
    });
  }
  return runRules(buildModel(plan as IGORPlan, context), RULES);
}

/**
 * Applies the fixes of a check result to a copy of the plan (Requirement 17.3,
 * 17.9, 17.13). Never mutates the input, never removes a part.
 */
export function applyFixes(plan: IGORPlan, result: CheckResult): IGORPlan {
  return applyPatch(plan, result);
}

/**
 * Accepts the offered fixes: up to three check-and-apply passes, then the revision
 * letter and `changes` (Requirement 17.7, 17.8, 17.10, 17.11).
 */
export function acceptFixes(
  plan: IGORPlan,
  context: RuleContext,
): AcceptResult {
  return converge(plan, (p) => checkPlan(p, context));
}

export { validateRecipes } from "./recipes/validate";
export { runRecipeTests } from "./recipes/tests";

// Planner support API (spec 3, planner task 1.5). Additive re-exports only: nothing
// above changes. The planner reuses these instead of writing a second implementation.
export { resolvePlan } from "./resolve";
export type { ResolvedPlan, ResolvedPart, ResolvedConnection, ResolvedEndpoint, NodeKey } from "./resolve";
export { buildNetlist, netOf } from "./netlist";
export { chooseBoardPin } from "./fixes/chooser";
export type { ChooserInput } from "./fixes/chooser";
export { pinLegalityFor } from "./rules/pins";
export {
  Nets,
  evaluateGate,
  probeNode,
  labelNode,
  readingMatches,
  readingDisjoint,
  readProbes,
} from "./gates/evaluate";
export type { Circuit, CircuitResistor, CircuitDiode, Edge, Reading } from "./gates/evaluate";
export { buildCircuit, buildFaults, gateClaims } from "./gates/coverage";
export type { FaultCase } from "./gates/coverage";
export { roundOutward, REPORT_DECIMALS } from "./interval";
export type { GateCheck, GatePhase, Net, NetClass, Netlist } from "./types";
// Interval helpers for the Virtual Lab's meter (spec 5, virtual-lab, requirement 5.6). Additive re-export only.
export { contains, containsInterval, interval, withTolerance } from "./interval";
export type { Interval } from "./interval";

// Order by harm (docs/rules-review-2026-11-29.md): `harmRank(problem)` gives 0 (can damage the board
// or a part now) to 3 (advice); `checkPlan` returns `problems` already sorted by it.
export { HARM_ORDER, HARM_RANK, harmRank, harmLabel } from "./problems";
export type { HarmName } from "./problems";
