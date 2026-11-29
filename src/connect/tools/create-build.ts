/**
 * `create_build` (spec connect, Requirement 8). The `BuildGuide` for a plan with no
 * blocker, exactly as `planBuild` returns it. A blocker returns the findings and no
 * guide; a refusal returns the refusal. Registered only when `planBuild` exists. Pure.
 */
import type { IGORBoardProfile, IGORBuildGuide, IGORPlan, Library } from "../../parts";
import { checkPlan } from "../../rules";
import type { Problem } from "../../rules";
import { planBuild } from "../../planner";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope } from "../envelope";
import { errorResult, schemaErrorResult } from "../results";
import type { ErrorResult, RefusalResult, SchemaErrorResult } from "../results";
import { unverifiedForPlan } from "../unverified";
import { validateInput } from "../validate-input";
import { refusalFrom, refusalsOf, ruleContext } from "./rule-context";

export type CreateBuildOutput =
  | { guide: IGORBuildGuide }
  | { buildable: false; problems: Problem[] };

export function createBuildTool(
  input: unknown,
  lib: Library,
  _profile: IGORBoardProfile,
  ctx: ConnectContext,
): ResultEnvelope<CreateBuildOutput | RefusalResult | SchemaErrorResult | ErrorResult> {
  const checked = validateInput("create_build", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const { plan } = checked.value as { plan: IGORPlan };
  const rc = ruleContext(lib);
  const result = checkPlan(plan, rc);
  const unverified = unverifiedForPlan(lib, plan);
  const refusals = refusalsOf(result);
  if (refusals.length > 0) return refusalFrom(ctx, refusals, unverified);
  if (result.problems.some((p) => p.severity === "blocker")) {
    return envelope(ctx, unverified, { buildable: false as const, problems: result.problems });
  }
  const built = planBuild(plan, rc);
  if (!built.ok) {
    const first = built.problems[0];
    return errorResult(ctx, first === undefined ? "The planner could not make a guide." : first.message);
  }
  return envelope(ctx, unverified, { guide: built.guide });
}
