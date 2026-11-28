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
import { arbCard } from "./arbitraries";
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
  const result = serializeDocument(doc, "part-card");
  if (!result.ok) throw new Error(`serialize failed at ${result.path}: ${result.reason}`);
  return result.text;
}

// Feature: parts-and-schemas, Property 19: P11, every generated schema-valid card survives save, load, save unchanged
// P11: every card passes the schema and comes back unchanged after save and reload.
// **Validates: Requirements 9.3, 9.4, 9.5, 9.6, 9.7**
describe("Property 19 (P11): card save, load, save is unchanged", () => {
  it(
    "every generated schema-valid card survives save, load, save unchanged",
    { timeout: 60000 },
    () => {
      fc.assert(
        fc.property(arbCard(), (card) => {
          // The generated card is schema-valid.
          const before = validateDocument(validator, "part-card", "card.json", card);
          expect(before.issues).toEqual([]);

          // Save.
          const text1 = serializeOk(card);

          // Load: parse the saved text and pass it through loadLibrary.
          const parsed: unknown = JSON.parse(text1);
          const result = loadLibrary({
            schemas,
            boardProfiles: [],
            partCards: [{ fileName: "card.json", json: parsed }],
            recipes: [],
          });
          expect(result.schemaIssues).toEqual([]);
          const entry = result.library.partCards.get(card.id);
          expect(entry).toBeDefined();
          const loaded: unknown = entry?.card;

          // Save again: byte-identical, and equal to the original.
          const text2 = serializeOk(loaded);
          expect(text2).toBe(text1);
          expect(loaded).toEqual(card);
        }),
        fcParams(),
      );
    },
  );
});
