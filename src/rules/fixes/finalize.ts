/**
 * Fix finalization (Requirements 13.9, 17.5, 17.6, 17.14).
 *
 * Every fix offered by a rule is vetted by applying it alone to the plan and checking the
 * fixed plan again. The fix is dropped (the problem stays, with `fix: null`) when:
 *  - an operation is not one of the known patch operations, or it would remove a part;
 *  - the fixed plan is not schema-valid, or has a blocker that was absent before (17.6);
 *  - the fixed plan has a safety constraint violated at any corner that was not violated
 *    before, or one on an inserted component (13.9, 17.14);
 *  - the problem the fix is for is still there after the fix.
 * No other value is tried. Default values come only from `defaults.ts`, through the rules
 * that build the fixes. Any throw while vetting drops the fix (fail closed).
 *
 * Pure: the raw check is passed in, so this file does not import the public entry.
 */
import type { IGORPlan } from "../../parts";
import type { CheckResult, Fix, Problem } from "../types";
import { applyPatch } from "./patch";

export type RawCheck = (plan: IGORPlan) => CheckResult;

const KNOWN_OPS: readonly string[] = [
  "move-end",
  "add-part",
  "add-connection",
  "remove-connection",
  "set-variant",
  "set-value",
  "set-param",
];

function sorted(values: readonly string[]): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** A blocker "was there before" when its code and refs match. */
function blockerKey(p: Problem): string {
  return `${p.code}|${sorted(p.refs).join(",")}`;
}

function problemKey(p: Problem): string {
  return `${p.code}|${sorted(p.refs).join(",")}|${sorted(p.endpoints).join(",")}`;
}

function violatedSafety(result: CheckResult): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  for (const c of result.constraints) {
    if (c.kind === "safety" && c.margin < 0) out.set(`${c.id}|${c.ref ?? ""}`, c.ref);
  }
  return out;
}

function structurallySafe(plan: IGORPlan, fixed: IGORPlan): boolean {
  if (JSON.stringify(plan.behavior) !== JSON.stringify(fixed.behavior)) return false;
  const kept = new Set(fixed.parts.map((p) => p.ref));
  return plan.parts.every((p) => kept.has(p.ref));
}

function vet(
  plan: IGORPlan,
  problem: Problem,
  fix: Fix,
  before: CheckResult,
  raw: RawCheck,
): boolean {
  if (fix.ops.length === 0) return false;
  if (!fix.ops.every((op) => KNOWN_OPS.includes((op as { op: string }).op))) return false;

  const fixed = applyPatch(plan, { problems: [{ ...problem, fix }] } as unknown as CheckResult);
  if (!structurallySafe(plan, fixed)) return false;

  const after = raw(fixed);
  const oldBlockers = new Set(before.problems.filter((p) => p.severity === "blocker").map(blockerKey));
  if (after.problems.some((p) => p.severity === "blocker" && !oldBlockers.has(blockerKey(p)))) return false;

  const oldViolations = violatedSafety(before);
  const originalRefs = new Set(plan.parts.map((p) => p.ref));
  // A safety violation that is new and not already a blocker (checked above) is caught here when
  // it sits on a component the fix inserted (13.9, 17.14). A violation on an original part keeps
  // the blocker it already had, so it cannot be new.
  for (const [key, ref] of violatedSafety(after)) {
    if (oldViolations.has(key)) continue;
    if (ref === undefined || !originalRefs.has(ref)) return false;
  }

  const own = problemKey(problem);
  if (after.problems.some((p) => problemKey(p) === own)) return false;
  return true;
}

/** Returns the result with every unsafe or ineffective fix replaced by `null`. */
export function finalizeFixes(plan: IGORPlan, result: CheckResult, raw: RawCheck): CheckResult {
  if (!result.problems.some((p) => p.fix !== null)) return result;
  const verdicts = new Map<string, boolean>();
  const problems = result.problems.map((problem) => {
    const fix = problem.fix;
    if (fix === null) return problem;
    const key = `${problemKey(problem)}#${JSON.stringify(fix.ops)}`;
    let ok = verdicts.get(key);
    if (ok === undefined) {
      try {
        ok = vet(plan, problem, fix, result, raw);
      } catch {
        ok = false;
      }
      verdicts.set(key, ok);
    }
    return ok ? problem : { ...problem, fix: null };
  });
  return { ...result, problems };
}
