import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../src/parts";
import { acceptFixes, applyFixes, checkPlan } from "../../src/rules";
import { arbFault, arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 21: Fix idempotence and convergence
/**
 * **Validates: Requirements 17.7, 17.8, 17.9, 17.13**
 *
 * For any valid plan with one injected fault:
 *  (a) applying the fixes of a result to a plan they were already applied to changes nothing,
 *      and applyFixes never mutates its input;
 *  (b) acceptFixes uses at most three passes; it either leaves no blocker with a fix or
 *      reports FIX_DID_NOT_CONVERGE, and `converged` agrees with that;
 *  (c) revisions only advance: a changed plan gets the next letter based on the previous
 *      one (or A, based on null); an unchanged plan keeps its revision; accepting twice
 *      never lowers the letter.
 *
 * Oracles are plain restatements written here: JSON equality, a letter comparison, and a
 * filter over the reported problems.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

const arbFaultedPlan: fc.Arbitrary<IGORPlan> = arbRulePlan(real.library, 2)
  .chain((plan) => fc.oneof(fc.constant(plan), arbFault(plan, real.library).map((fault) => fault.plan)));

const json = (value: unknown): string => JSON.stringify(value);

const fixableBlockers = (plan: IGORPlan): number =>
  checkPlan(plan, context).problems.filter((p) => p.severity === "blocker" && p.fix !== null).length;

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

describe("Property 21: fix idempotence and convergence", () => {
  it("applying a result's fixes to an already-fixed plan changes nothing, and never mutates input", () => {
    fc.assert(
      fc.property(arbFaultedPlan, (plan) => {
        const before = json(plan);
        const result = checkPlan(plan, context);
        const once = applyFixes(plan, result);
        expect(json(plan)).toBe(before);
        const onceBefore = json(once);
        const twice = applyFixes(once, result);
        expect(json(once)).toBe(onceBefore);
        expect(json(twice)).toBe(onceBefore);
      }),
      fcParams(),
    );
  });

  it("acceptFixes settles within three passes or reports FIX_DID_NOT_CONVERGE", () => {
    fc.assert(
      fc.property(arbFaultedPlan, (plan) => {
        const before = json(plan);
        const out = acceptFixes(plan, context);
        expect(json(plan)).toBe(before);
        expect(out.passes).toBeGreaterThanOrEqual(1);
        expect(out.passes).toBeLessThanOrEqual(3);
        const stuck = out.result.problems.filter(
          (p) => p.severity === "blocker" && p.fix !== null && p.code !== "FIX_DID_NOT_CONVERGE",
        );
        const flagged = out.result.problems.some((p) => p.code === "FIX_DID_NOT_CONVERGE");
        if (stuck.length === 0) {
          expect(flagged).toBe(false);
          expect(out.converged).toBe(true);
        } else {
          expect(flagged).toBe(true);
          expect(out.converged).toBe(false);
        }
        // The returned result describes the returned plan.
        expect(fixableBlockers(out.plan) > 0).toBe(!out.converged);
      }),
      fcParams(),
    );
  });

  it("revisions only advance", () => {
    fc.assert(
      fc.property(arbFaultedPlan, fc.constantFrom(undefined, "A", "B", "M"), (plan, startRev) => {
        const start = structuredClone(plan);
        if (startRev === undefined) delete start.revision;
        else start.revision = { rev: startRev, based_on: null, changes: [] } as IGORPlan["revision"];

        const first = acceptFixes(start, context);
        const startIndex = startRev === undefined ? -1 : LETTERS.indexOf(startRev);
        const changed = json({ ...first.plan, revision: undefined }) !== json({ ...start, revision: undefined });
        if (changed) {
          expect(first.plan.revision?.rev).toBe(startRev === undefined ? "A" : LETTERS[startIndex + 1]);
          expect(first.plan.revision?.based_on).toBe(startRev ?? null);
          expect(first.plan.revision?.changes?.length).toBeGreaterThan(0);
        } else {
          expect(json(first.plan.revision)).toBe(json(start.revision));
        }

        const second = acceptFixes(first.plan, context);
        const firstIndex = first.plan.revision === undefined ? -1 : LETTERS.indexOf(first.plan.revision.rev);
        const secondIndex = second.plan.revision === undefined ? -1 : LETTERS.indexOf(second.plan.revision.rev);
        expect(secondIndex).toBeGreaterThanOrEqual(firstIndex);
        expect(secondIndex).toBeLessThanOrEqual(firstIndex + 1);
      }),
      fcParams(),
    );
  });
});
