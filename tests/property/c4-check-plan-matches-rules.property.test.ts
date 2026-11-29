// Feature: connect, Property 5: check_plan returns exactly what the rules module returns (C4)
// **Validates: Requirements 4.3, 4.5, 5.7**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyFixesTool } from "../../src/connect/tools/apply-fixes";
import type { ApplyFixesOutput } from "../../src/connect/tools/apply-fixes";
import { checkPlanTool } from "../../src/connect/tools/check-plan";
import type { CheckPlanOutput } from "../../src/connect/tools/check-plan";
import { checkPlan } from "../../src/rules";
import type { IGORPlan } from "../../src/parts";
import { defaultProfile, examplePlan, examplePlanNames, library, profile, ruleContext } from "../helpers/connect-fixtures";
import { arbPlan } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

const ctx = { igorVersion: "t", dataHash: "0".repeat(64) };
const cards = [...library.partCards.values()].map((e) => e.card);
const arbAny = fc.oneof(fc.constantFrom(...examplePlanNames()).map((n) => examplePlan(n)), arbPlan({ cards, boards: [defaultProfile()] }));

/** Only plans that pass the published input schema reach the rules through the tool. */
const reaches = (plan: IGORPlan): boolean => (checkPlanTool({ plan }, library, profile, ctx).result as { kind?: string }).kind !== "schema_error";

describe("Property 5: check_plan matches the rules (C4)", () => {
  it("returns checkPlan's problems, codes, buildable and margins, same order", () => {
    fc.assert(
      fc.property(arbAny, (plan) => {
        fc.pre(reaches(plan));
        const direct = checkPlan(plan, ruleContext);
        const r = checkPlanTool({ plan }, library, profile, ctx).result as CheckPlanOutput & { kind?: string };
        if (direct.problems.some((p) => p.code.startsWith("REFUSED_"))) {
          expect(r.kind).toBe("refusal");
          return;
        }
        expect(r.problems).toEqual(direct.problems);
        expect(r.codes).toEqual(direct.codes);
        expect(r.buildable).toBe(direct.buildable);
        expect(r.constraints).toEqual(direct.constraints);
      }),
      { ...fcParams(), numRuns: Math.max(100, fcParams().numRuns ?? 100) },
    );
  });

  it("apply_fixes removes a blocker only through a fix the rules offered", () => {
    fc.assert(
      fc.property(arbAny, (plan) => {
        fc.pre(reaches(plan));
        const before = checkPlan(plan, ruleContext);
        fc.pre(!before.problems.some((p) => p.code.startsWith("REFUSED_")));
        const r = applyFixesTool({ plan }, library, profile, ctx).result as ApplyFixesOutput & { kind?: string };
        fc.pre(r.kind === undefined);
        // Applying no fix id removes no blocker: the findings and the plan are what the rules said.
        const none = applyFixesTool({ plan, fix_ids: [] }, library, profile, ctx).result as ApplyFixesOutput;
        expect(none.problems).toEqual(before.problems);
        expect(none.plan).toEqual(JSON.parse(JSON.stringify(plan)));
        // With no fix on offer, applying everything changes nothing: a blocker leaves only through an offered fix.
        if (!before.problems.some((p) => p.fix !== null)) {
          expect(r.plan).toEqual(JSON.parse(JSON.stringify(plan)));
          expect(r.problems).toEqual(before.problems);
        }
      }),
      { ...fcParams(), numRuns: Math.max(100, fcParams().numRuns ?? 100) },
    );
  });
});
