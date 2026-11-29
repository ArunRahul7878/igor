/**
 * The part library and schema validator for the browser, built from the JSON in
 * data/ at build time through static imports. No file access at runtime.
 */
import { createSchemaValidator, loadLibrary } from "../../src/parts";
import type { SchemaSources } from "../../src/parts";
import type { RuleContext } from "../../src/rules";

import { BOARDS_DOCS, PARTS_DOCS, RECIPES_DOCS, SCHEMAS_DOCS } from "../../src/render/generated/library-data";

const schemaFile = (fileName: string): object => {
  const found = SCHEMAS_DOCS.find((d) => d.fileName === fileName);
  if (found === undefined) throw new Error(`Missing schema file data/schemas/${fileName}`);
  return found.json as object;
};

const schemas: SchemaSources = {
  common: schemaFile("common.schema.json"),
  partCard: schemaFile("part-card.schema.json"),
  boardProfile: schemaFile("board-profile.schema.json"),
  recipe: schemaFile("recipe.schema.json"),
  igorPlan: schemaFile("igor-plan.schema.json"),
  buildGuide: schemaFile("build-guide.schema.json"),
};

const loaded = loadLibrary({
  schemas,
  boardProfiles: [...BOARDS_DOCS],
  partCards: [...PARTS_DOCS],
  recipes: [...RECIPES_DOCS],
});

export const context: RuleContext = {
  library: loaded.library,
  validator: createSchemaValidator(schemas),
};
