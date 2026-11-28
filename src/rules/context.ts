/** Builds the model that every rule reads: the plan, the context and its resolution. */
import type { IGORPlan } from "../parts";
import { buildNetlist } from "./netlist";
import { resolvePlan } from "./resolve";
import type { Model } from "./runner";
import type { RuleContext } from "./types";

export function buildModel(plan: IGORPlan, context: RuleContext): Model {
  const resolution = resolvePlan(plan, context.library);
  return {
    plan,
    context,
    netlist:
      resolution.resolved === null ? null : buildNetlist(resolution.resolved),
    resolution,
  };
}
