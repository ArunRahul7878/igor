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
import type { IGORBoardProfile } from "../../src/parts";
import { arbBoard } from "./arbitraries";
import { arbInternalPaths } from "./arbitraries/internal-paths";
import { fcParams } from "./helpers/fc-config";

// Feature: virtual-lab, Property 13: Board profile round trip with internal_paths
// **Validates: Requirements 3.1, 3.2, 3.5, 19.3**

const schemas = { common, partCard: partCardSchema, boardProfile: boardProfileSchema, recipe: recipeSchema, igorPlan: igorPlanSchema };
const validator = createSchemaValidator(schemas);

function save(doc: unknown): string {
  const result = serializeDocument(doc, "board-profile");
  if (!result.ok) throw new Error(`serialize failed at ${result.path}: ${result.reason}`);
  return result.text;
}

/** A generated board with `power.internal_paths` absent, null, or a draft object. */
const arbBoardWithPaths: fc.Arbitrary<IGORBoardProfile> = fc
  .tuple(arbBoard(), fc.oneof(fc.constant("absent" as const), fc.constant(null), arbInternalPaths))
  .map(([board, paths]) => {
    if (paths === "absent") return board;
    return { ...board, power: { ...board.power, internal_paths: paths } };
  });

describe("Property 13: board profile save, load, save with internal_paths", () => {
  it("every generated board profile survives save, load, save unchanged", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbBoardWithPaths, (board) => {
        expect(validateDocument(validator, "board-profile", "board.json", board).issues).toEqual([]);
        const text1 = save(board);
        const result = loadLibrary({
          schemas,
          boardProfiles: [{ fileName: "board.json", json: JSON.parse(text1) as unknown }],
          partCards: [],
          recipes: [],
        });
        expect(result.schemaIssues).toEqual([]);
        const loaded = result.library.boardProfiles.get(board.id)?.board;
        expect(loaded).toBeDefined();
        expect(save(loaded)).toBe(text1);
        expect(loaded).toEqual(board);
      }),
      fcParams(),
    );
  });
});
