/**
 * Public API of src/rules (Requirement 19.1). Pure: no I/O, no clock, no AI.
 * Bodies are filled in by later task groups.
 */
import { validateDocument } from "../parts";
import type { IGORPlan, Library } from "../parts";
import { buildModel } from "./context";
import { defaultSeverity } from "./problems";
import { refusalProblems } from "./refuse";
import { RULES, buildResult, runRules } from "./runner";
import type {
  AcceptResult,
  CheckResult,
  RecipeIssue,
  RecipeTestFailure,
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

/** Skeleton: returns the plan unchanged. Group 10 applies patch operations. */
export function applyFixes(plan: IGORPlan, result: CheckResult): IGORPlan {
  void result;
  return plan;
}

/** Skeleton: one check, no fixes applied. Group 10 adds convergence and revisions. */
export function acceptFixes(
  plan: IGORPlan,
  context: RuleContext,
): AcceptResult {
  const result = checkPlan(plan, context);
  return { plan, result, passes: 1, converged: result.buildable };
}

/** Skeleton: no issues. Group 8 checks references inside recipes. */
export function validateRecipes(library: Library): RecipeIssue[] {
  void library;
  return [];
}

/** Skeleton: no failures. Group 8 runs each recipe's `tests`. */
export function runRecipeTests(library: Library): RecipeTestFailure[] {
  void library;
  return [];
}
