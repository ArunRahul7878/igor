import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IGORPlan } from "../../../src/parts";
import { acceptFixes, buildNetlist, checkPlan, resolvePlan } from "../../../src/rules";
import type { Netlist, ResolvedPlan, RuleContext } from "../../../src/rules";
import { loadRealLibrary } from "./real-library";

/** Example plans from data/plans/examples, by file stem. */
export function examplePlan(stem: string): IGORPlan {
  const file = join(__dirname, "..", "..", "..", "data", "plans", "examples", `${stem}.igor.json`);
  return JSON.parse(readFileSync(file, "utf8")) as IGORPlan;
}

export function realContext(): RuleContext {
  const real = loadRealLibrary();
  return { library: real.library, validator: real.validator };
}

/**
 * The plan after accepting the rules' fixes, when the check offers any. This is what the product does
 * (`planVerdict` accepts every offered fix, warnings included, such as the servo's bulk capacitor).
 */
export function buildablePlan(plan: IGORPlan, context: RuleContext = realContext()): IGORPlan {
  const check = checkPlan(plan, context);
  if (check.buildable && !check.problems.some((p) => p.fix !== null)) return plan;
  return acceptFixes(plan, context).plan;
}

/** Resolved plan and netlist of a plan that passed the rule check (throws otherwise). */
export function checked(plan: IGORPlan, context: RuleContext = realContext()): { resolved: ResolvedPlan; netlist: Netlist } {
  const result = checkPlan(plan, context);
  if (!result.buildable) throw new Error(`plan "${plan.title}" is not buildable: ${result.codes.join(", ")}`);
  const resolved = resolvePlan(plan, context.library).resolved;
  if (resolved === null) throw new Error("plan did not resolve");
  return { resolved, netlist: buildNetlist(resolved) };
}
