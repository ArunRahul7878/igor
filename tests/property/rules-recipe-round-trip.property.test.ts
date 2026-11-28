import fc from "fast-check";
import { describe, expect, it } from "vitest";
import common from "../../data/schemas/common.schema.json";
import partCardSchema from "../../data/schemas/part-card.schema.json";
import boardProfileSchema from "../../data/schemas/board-profile.schema.json";
import recipeSchema from "../../data/schemas/recipe.schema.json";
import igorPlanSchema from "../../data/schemas/igor-plan.schema.json";
import { serializeDocument } from "../../src/parts/canonical/serialize";
import { loadLibrary } from "../../src/parts/load/loader";
import { createSchemaValidator, validateDocument } from "../../src/parts/schema/validator";
import { arbRecipe } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

const schemas = {
  common,
  partCard: partCardSchema,
  boardProfile: boardProfileSchema,
  recipe: recipeSchema,
  igorPlan: igorPlanSchema,
};
const validator = createSchemaValidator(schemas);

function serializeOk(doc: unknown): string {
  const result = serializeDocument(doc, "recipe");
  if (!result.ok) throw new Error(`serialize failed at ${result.path}: ${result.reason}`);
  return result.text;
}

// Feature: rules-and-recipes, Property 15: Recipe round trip
// Extends P11 (card round trip) to recipes: save, load, save is unchanged.
// **Validates: Requirements 14.14**
describe("Property 15: recipe save, load, save is unchanged", () => {
  it(
    "every generated schema-valid recipe survives save, load, save unchanged",
    { timeout: 60000 },
    () => {
      fc.assert(
        fc.property(arbRecipe(), (recipe) => {
          expect(validateDocument(validator, "recipe", "recipe.json", recipe).issues).toEqual([]);

          // Save.
          const text1 = serializeOk(recipe);

          // Load through the spec 1 loader.
          const result = loadLibrary({
            schemas,
            boardProfiles: [],
            partCards: [],
            recipes: [{ fileName: "recipe.json", json: JSON.parse(text1) as unknown }],
          });
          expect(result.schemaIssues).toEqual([]);
          const entry = result.library.recipes.get(recipe.id);
          expect(entry).toBeDefined();
          const loaded: unknown = entry?.recipe;

          // Save again: byte-identical, and deeply equal to the original.
          expect(serializeOk(loaded)).toBe(text1);
          expect(loaded).toEqual(recipe);
        }),
        fcParams(),
      );
    },
  );
});
