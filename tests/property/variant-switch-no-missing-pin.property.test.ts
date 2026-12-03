/**
 * Property test (FIX-ROUND-2 item 4):
 * For every built-in part with more than one version and every example plan using it,
 * switching to any sequence of versions yields a plan with no missing-pin finding
 * (`ENDPOINT_UNKNOWN`, `ENDPOINT_AMBIGUOUS`, `VARIANT_UNKNOWN`).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import type { IGORPlan } from "../../src/parts";
import { withVariant } from "../../src/render/variant-choice";
import { checkPlan } from "../../src/rules";
import type { RuleContext } from "../../src/rules";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

const MISSING_PIN_CODES = new Set(["ENDPOINT_UNKNOWN", "ENDPOINT_AMBIGUOUS", "VARIANT_UNKNOWN"]);

describe("variant switch never produces missing-pin findings (FIX-ROUND-2 item 4)", () => {
  const real = loadRealLibrary();
  const context: RuleContext = { library: real.library, validator: real.validator };

  interface SwitchTarget {
    exampleId: string;
    plan: IGORPlan;
    ref: string;
    partId: string;
    variantIds: string[];
  }

  const targets: SwitchTarget[] = [];
  for (const ex of EXAMPLES) {
    const plan = ex.plan as IGORPlan;
    for (const part of plan.parts) {
      const card = real.library.partCards.get(part.part)?.card;
      const variants = card?.variants ?? [];
      if (variants.length > 1) {
        targets.push({
          exampleId: ex.id,
          plan,
          ref: part.ref,
          partId: part.part,
          variantIds: variants.map((v) => v.id),
        });
      }
    }
  }

  it("holds for arbitrary version switch sequences over every multi-variant part in the example plans", () => {
    expect(targets.length).toBeGreaterThan(0);

    fc.assert(
      fc.property(
        fc.constantFrom(...targets).chain((target) =>
          fc.record({
            target: fc.constant(target),
            switches: fc.array(fc.constantFrom(...target.variantIds), { minLength: 1, maxLength: 4 }),
          }),
        ),
        ({ target, switches }) => {
          let current = target.plan;
          for (const nextVariant of switches) {
            current = withVariant(current, target.ref, nextVariant, context.library);
            const result = checkPlan(current, context);
            const missingPins = result.problems.filter((p) => MISSING_PIN_CODES.has(p.code));
            expect(
              missingPins,
              `${target.exampleId} ${target.ref} (${target.partId}) -> ${nextVariant}`,
            ).toEqual([]);
          }
        },
      ),
      fcParams(),
    );
  });
});
