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

/** The plan after accepting the rules' fixes, when it is not buildable as written. */
export function buildablePlan(plan: IGORPlan, context: RuleContext = realContext()): IGORPlan {
  if (checkPlan(plan, context).buildable) return plan;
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

/**
 * One Module per part, in ref order. A stand-in for `groupModules` (task group 4)
 * so the layout can be tested before Module grouping exists.
 */
export function oneModulePerPart(resolved: ResolvedPlan): { leadRef: string; refs: string[] }[] {
  return resolved.parts
    .map((p) => p.ref)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((ref) => ({ leadRef: ref, refs: [ref] }));
}
