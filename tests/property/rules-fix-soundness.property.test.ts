import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateDocument } from "../../src/parts";
import type { IGORPlan } from "../../src/parts";
import { applyFixes, checkPlan } from "../../src/rules";
import type { Problem } from "../../src/rules";
import { arbFault, arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 20: Fix soundness
/**
 * **Validates: Requirements 17.3, 17.4, 17.5, 17.6**
 *
 * For a generated plan with one injected fault, take every problem that carries a fix and
 * apply that fix alone. The fixed plan must
 *  - be schema-valid (17.4),
 *  - keep every original part and the same `behavior` (17.5),
 *  - no longer have the problem the fix was offered for,
 *  - have no blocker (same code and refs) that the faulted plan did not already have (17.6).
 *
 * Oracle: the keys below are built in this file from the plain problem lists. Schema validity is
 * checked with the validator from `src/parts`. Nothing here calls the fix code besides the
 * public `applyFixes`, which is the thing under test.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}
const blockerKey = (p: Problem): string => `${p.code}|${sorted(p.refs).join(",")}`;
const problemKey = (p: Problem): string => `${p.code}|${sorted(p.refs).join(",")}|${sorted(p.endpoints).join(",")}`;

const arbFaultedPlan = fc
  .constant(real.library)
  .chain((library) => arbRulePlan(library, 2))
  .chain((plan) => arbFault(plan, real.library).map((fault) => fault.plan));

let fixesExercised = 0;

function violations(plan: IGORPlan): string[] {
  const before = checkPlan(plan, context);
  const oldBlockers = new Set(before.problems.filter((p) => p.severity === "blocker").map(blockerKey));
  const out: string[] = [];
  for (const problem of before.problems) {
    if (problem.fix === null) continue;
    fixesExercised += 1;
    const one = { ...before, problems: [problem] };
    const fixed = applyFixes(plan, one);
    const { issues } = validateDocument(context.validator, "igor-plan", "plan", fixed);
    if (issues.length > 0) {
      out.push(`${problem.code}: fixed plan is not schema-valid at ${issues[0]?.path ?? "?"}`);
      continue;
    }
    const kept = new Set(fixed.parts.map((p) => p.ref));
    if (!plan.parts.every((p) => kept.has(p.ref))) out.push(`${problem.code}: fix removed a part`);
    if (JSON.stringify(plan.behavior) !== JSON.stringify(fixed.behavior)) out.push(`${problem.code}: fix changed behavior`);
    const after = checkPlan(fixed, context);
    if (after.problems.some((p) => problemKey(p) === problemKey(problem))) out.push(`${problem.code}: problem still present after its fix`);
    const fresh = after.problems.filter((p) => p.severity === "blocker" && !oldBlockers.has(blockerKey(p)));
    if (fresh.length > 0) out.push(`${problem.code}: fix introduced blocker ${fresh.map((p) => blockerKey(p)).join(" ; ")}`);
  }
  return out;
}

describe("Property 20: fix soundness", () => {
  it("applying one problem's fix removes it, keeps parts and behavior, stays valid, adds no blocker", () => {
    fc.assert(
      fc.property(arbFaultedPlan, (plan) => {
        expect(violations(plan)).toEqual([]);
      }),
      fcParams(),
    );
    // Not vacuous: the generated faults reach problems that carry a fix.
    expect(fixesExercised).toBeGreaterThan(0);
  }, 60_000);
});
