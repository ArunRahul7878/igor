/**
 * Convergence (Requirements 17.7, 17.8, 17.10, 17.11).
 *
 * Up to three check-and-apply passes, then one last check. Fixes are applied only to
 * the plan body; the revision is stamped once at the end, with one `changes` entry per
 * applied fix. A plan that needed no fix keeps its revision. Pure.
 */
import type { IGORPlan } from "../../parts";
import { MAX_FIX_PASSES } from "../defaults";
import { defaultSeverity } from "../problems";
import { buildResult } from "../runner";
import type { AcceptResult, CheckResult, Problem } from "../types";
import { appliedFixes, applyPatch } from "./patch";
import { stampRevision } from "./revision";

const MAX_PASSES = MAX_FIX_PASSES;

export type Check = (plan: IGORPlan) => CheckResult;

function hasFixableBlocker(result: CheckResult): boolean {
  return result.problems.some((p) => p.severity === "blocker" && p.fix !== null);
}

export function converge(plan: IGORPlan, check: Check): AcceptResult {
  let current = plan;
  let result = check(current);
  let passes = 1;
  const changes: string[] = [];

  while (passes <= MAX_PASSES) {
    const fixes = appliedFixes(result);
    if (fixes.length === 0) break;
    const next = applyPatch(current, result);
    if (JSON.stringify(next) === JSON.stringify(current)) break;
    for (const fix of fixes) changes.push(fix.summary);
    current = next;
    result = check(current);
    if (!hasFixableBlocker(result)) break;
    if (passes === MAX_PASSES) break;
    passes += 1;
  }

  if (changes.length > 0) current = stampRevision(current, changes);

  let converged = !hasFixableBlocker(result);
  if (!converged) {
    const stuck = result.problems.filter((p) => p.severity === "blocker" && p.fix !== null);
    const refs = [...new Set(stuck.flatMap((p) => p.refs))].sort();
    const problem: Problem = {
      code: "FIX_DID_NOT_CONVERGE",
      severity: defaultSeverity("FIX_DID_NOT_CONVERGE"),
      refs,
      endpoints: [...new Set(stuck.flatMap((p) => p.endpoints))].sort(),
      message:
        "The automatic fixes did not settle after three passes. Fix the remaining problems by hand.",
      reason: `Blockers with a fix remained after ${String(MAX_PASSES)} passes: ${[...new Set(stuck.map((p) => p.code))].sort().join(", ")}.`,
      rule: "converge",
      fix: null,
    };
    result = buildResult({
      problems: [...result.problems, problem],
      gates: result.gates,
      constraints: result.constraints,
      supply: result.supply,
      runtime: result.runtime,
      netlist: result.netlist,
    });
    converged = false;
  }
  return { plan: current, result, passes, converged };
}

