import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { makePlan } from "../../src/compose";
import { checkPlan } from "../../src/rules";
import { arbChoiceSeed, choicesFrom } from "./arbitraries/compose";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: compose, makePlan: never throws; blockers are the rules' own; deterministic.
const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const boardId = real.boards[0].id;

describe("compose: makePlan", () => {
  it("never throws; it has no blockers, or returns the rules' blockers unchanged", () => {
    fc.assert(
      fc.property(arbChoiceSeed(3), (seed) => {
        const choices = choicesFrom(seed, real.library);
        const made = makePlan(choices, context, boardId);
        expect(made).not.toBeNull();
        if (made === null || !made.ok) return;
        const fresh = checkPlan(made.plan, context).problems.filter((p) => p.severity === "blocker");
        if (made.blockers.length === 0) {
          expect(fresh).toEqual([]);
          return;
        }
        // Every blocker of the plan as returned is reported, with the rules' own wording.
        for (const b of fresh) expect(made.blockers.some((m) => JSON.stringify(m) === JSON.stringify(b))).toBe(true);
      }),
      fcParams(),
    );
  }, 60000);

  it("gives the identical result for the same choices", () => {
    fc.assert(
      fc.property(arbChoiceSeed(3), (seed) => {
        const choices = choicesFrom(seed, real.library);
        const a = makePlan(choices, context, boardId);
        const b = makePlan(JSON.parse(JSON.stringify(choices)), context, boardId);
        expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      }),
      fcParams(),
    );
  }, 60000);
});
