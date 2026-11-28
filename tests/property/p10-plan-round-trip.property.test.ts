import fc from "fast-check";
import { describe, expect, it } from "vitest";
import common from "../../data/schemas/common.schema.json";
import partCardSchema from "../../data/schemas/part-card.schema.json";
import boardProfileSchema from "../../data/schemas/board-profile.schema.json";
import recipeSchema from "../../data/schemas/recipe.schema.json";
import igorPlanSchema from "../../data/schemas/igor-plan.schema.json";
import { serializeDocument } from "../../src/parts/canonical/serialize";
import { createSchemaValidator, validateDocument } from "../../src/parts/schema/validator";
import { arbBoard, arbCard, arbPlan } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

// Feature: parts-and-schemas, Property 17: P10, plans survive save, load, save unchanged
// P10 (testing.md): a plan comes back unchanged after save -> load -> save.
// **Validates: Requirements 8.6, 8.7, 9.6, 9.7**

const validator = createSchemaValidator({
  common,
  partCard: partCardSchema,
  boardProfile: boardProfileSchema,
  recipe: recipeSchema,
  igorPlan: igorPlanSchema,
});

// Small libraries keep the run well under the time budget.
const arbPlanFromSmallLibrary = fc
  .tuple(fc.array(arbCard(), { minLength: 1, maxLength: 2 }), fc.array(arbBoard(), { minLength: 1, maxLength: 1 }))
  .chain(([cards, boards]) => arbPlan({ cards, boards }));

describe("P10: plan round trip", () => {
  it("a plan survives save, load, save unchanged", { timeout: 60000 }, () => {
    // fcParams() is verbose and takes IGOR_PBT_SEED, so a failure prints the seed and shrunk input.
    fc.assert(
      fc.property(arbPlanFromSmallLibrary, (plan) => {
        const first = serializeDocument(plan, "igor-plan");
        expect(first.ok).toBe(true);
        if (!first.ok) return;

        const parsed: unknown = JSON.parse(first.text);
        const { issues } = validateDocument(validator, "igor-plan", "plan.igor.json", parsed);
        expect(issues).toEqual([]);
        expect(parsed).toEqual(plan);

        const second = serializeDocument(parsed, "igor-plan");
        expect(second.ok).toBe(true);
        if (!second.ok) return;
        expect(second.text).toBe(first.text);
      }),
      fcParams(),
    );
  });
});
