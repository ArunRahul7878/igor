import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan, Library } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import type { Problem, Severity } from "../../src/rules/types";
import { arbRecipeLibrary, arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 14: Recipes only tighten
// **Validates: Requirements 14.4, 14.11**

const real = loadRealLibrary();

const RANK: Record<Severity, number> = { info: 0, warning: 1, blocker: 2 };

/** Identity of a problem for the comparison. The fix is left out: a conflict may withdraw a fix (14.11). */
function key(problem: Problem): string {
  return JSON.stringify([problem.code, problem.rule, problem.refs, problem.endpoints]);
}

/** Highest severity per identity. */
function bySeverity(problems: Problem[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const problem of problems) {
    out.set(key(problem), Math.max(out.get(key(problem)) ?? -1, RANK[problem.severity]));
  }
  return out;
}

describe("Property 14: recipes only tighten", () => {
  it("with recipes, every problem of the recipe-free run is still there at the same or a higher severity", () => {
    fc.assert(
      fc.property(arbRulePlan(real.library), arbRecipeLibrary(real.library), (plan: IGORPlan, withRecipes: Library) => {
        const withoutRecipes = { ...withRecipes, recipes: new Map() } as Library;
        const before = checkPlan(plan, { library: withoutRecipes, validator: real.validator });
        const after = checkPlan(plan, { library: withRecipes, validator: real.validator });
        const afterBySeverity = bySeverity(after.problems);
        for (const [identity, rank] of bySeverity(before.problems)) {
          const kept = afterBySeverity.get(identity);
          expect(kept, `problem lost: ${identity}`).toBeDefined();
          expect(kept as number).toBeGreaterThanOrEqual(rank);
        }
        // A blocker never disappears, so a plan that was not buildable stays that way.
        if (!before.buildable) expect(after.buildable).toBe(false);
      }),
      fcParams(),
    );
  }, 60_000);
});
