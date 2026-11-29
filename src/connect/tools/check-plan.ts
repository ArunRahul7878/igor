/**
 * `check_plan` (spec connect, Requirement 4). The same `checkPlan` the web app calls,
 * returned without filtering, re-ordering or any change of severity. Pure.
 */
import type { IGORBoardProfile, IGORPlan, Library } from "../../parts";
import { checkPlan } from "../../rules";
import type { Problem } from "../../rules";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope } from "../envelope";
import type { RefusalResult, SchemaErrorResult } from "../results";
import { schemaErrorResult } from "../results";
import { unverifiedForPlan } from "../unverified";
import { validateInput } from "../validate-input";
import { refusalFrom, refusalsOf, ruleContext } from "./rule-context";

export interface CheckPlanInput {
  plan: IGORPlan;
}
export interface CheckPlanOutput {
  buildable: boolean;
  problems: Problem[];
  codes: string[];
  constraints: ReturnType<typeof checkPlan>["constraints"];
}

export function checkPlanTool(
  input: unknown,
  lib: Library,
  _profile: IGORBoardProfile,
  ctx: ConnectContext,
): ResultEnvelope<CheckPlanOutput | RefusalResult | SchemaErrorResult> {
  const checked = validateInput("check_plan", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const { plan } = checked.value as CheckPlanInput;
  const result = checkPlan(plan, ruleContext(lib));
  const unverified = unverifiedForPlan(lib, plan);
  const refusals = refusalsOf(result);
  if (refusals.length > 0) return refusalFrom(ctx, refusals, unverified);
  return envelope(ctx, unverified, {
    buildable: result.buildable,
    problems: result.problems,
    codes: result.codes,
    constraints: result.constraints,
  });
}
