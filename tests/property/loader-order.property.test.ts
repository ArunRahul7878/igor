import fc from "fast-check";
import { describe, expect, it } from "vitest";

import common from "../../data/schemas/common.schema.json";
import partCardSchema from "../../data/schemas/part-card.schema.json";
import boardProfileSchema from "../../data/schemas/board-profile.schema.json";
import recipeSchema from "../../data/schemas/recipe.schema.json";
import igorPlanSchema from "../../data/schemas/igor-plan.schema.json";
import { loadLibrary } from "../../src/parts/load/loader";
import type { NamedDocument } from "../../src/parts/load/loader";
import { arbBoard, arbCard, arbRecipe } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

const schemas = {
  common,
  partCard: partCardSchema,
  boardProfile: boardProfileSchema,
  recipe: recipeSchema,
  igorPlan: igorPlanSchema,
};

/** Mostly valid documents, some broken on purpose, some sharing the first document's id. */
function arbDocs<T extends { id: string }>(arb: fc.Arbitrary<T>, prefix: string): fc.Arbitrary<NamedDocument[]> {
  const arbVariant = fc.oneof(
    { weight: 6, arbitrary: fc.constant("valid" as const) },
    { weight: 2, arbitrary: fc.constant("duplicate-id" as const) },
    { weight: 1, arbitrary: fc.constant("bad-field" as const) },
    { weight: 1, arbitrary: fc.constant("not-an-object" as const) },
  );
  return fc
    .tuple(fc.array(fc.tuple(arb, arbVariant), { maxLength: 3 }))
    .map(([items]) =>
      items.map(([doc, variant], index): NamedDocument => {
        const fileName = `${prefix}-${index}.json`;
        switch (variant) {
          case "duplicate-id":
            return { fileName, json: { ...doc, id: items[0][0].id } };
          case "bad-field":
            return { fileName, json: { ...doc, hazard: "bogus", id: 7 } };
          case "not-an-object":
            return { fileName, json: index };
          default:
            return { fileName, json: doc };
        }
      }),
    );
}

function arbShuffled<T>(items: readonly T[]): fc.Arbitrary<T[]> {
  return fc.shuffledSubarray([...items], { minLength: items.length, maxLength: items.length });
}

const arbInput = fc
  .tuple(arbDocs(arbCard(), "card"), arbDocs(arbBoard(), "board"), arbDocs(arbRecipe(), "recipe"))
  .chain(([partCards, boardProfiles, recipes]) =>
    fc.record({
      original: fc.constant({ partCards, boardProfiles, recipes }),
      shuffled: fc.record({
        partCards: arbShuffled(partCards),
        boardProfiles: arbShuffled(boardProfiles),
        recipes: arbShuffled(recipes),
      }),
    }),
  );

describe("Loader order-independence", () => {
  // Feature: parts-and-schemas, Property 1: Loader order-independence
  // **Validates: Requirements 1.7**
  it("gives identical issues and library for any input order", () => {
    fc.assert(
      fc.property(arbInput, ({ original, shuffled }) => {
        const a = loadLibrary({ schemas, ...original });
        const b = loadLibrary({ schemas, ...shuffled });
        expect(b.schemaIssues).toEqual(a.schemaIssues);
        expect(b.integrityIssues).toEqual(a.integrityIssues);
        expect(b.valid).toBe(a.valid);
        expect([...b.library.partCards]).toEqual([...a.library.partCards]);
        expect([...b.library.boardProfiles]).toEqual([...a.library.boardProfiles]);
        expect([...b.library.recipes]).toEqual([...a.library.recipes]);
      }),
      fcParams(),
    );
  });
});
