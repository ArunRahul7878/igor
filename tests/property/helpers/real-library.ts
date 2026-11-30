import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSchemaValidator, loadLibrary } from "../../../src/parts";
import type { IGORBoardProfile, IGORPartCard, Library, NamedDocument, SchemaSources, SchemaValidator } from "../../../src/parts";

/** The real `data/` loaded once. Vitest gives each test file its own module graph, so this is once per file. */
export interface RealLibrary {
  library: Library;
  schemas: SchemaSources;
  validator: SchemaValidator;
  cards: IGORPartCard[];
  boards: IGORBoardProfile[];
}

const DATA_DIR = join(__dirname, "..", "..", "..", "data");

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function readDir(dir: string): NamedDocument[] {
  const full = join(DATA_DIR, dir);
  return readdirSync(full)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((fileName) => ({ fileName, json: readJson(join(full, fileName)) }));
}

let cached: RealLibrary | undefined;

export function loadRealLibrary(): RealLibrary {
  if (cached !== undefined) return cached;
  const schema = (name: string): object => readJson(join(DATA_DIR, "schemas", `${name}.schema.json`)) as object;
  const schemas: SchemaSources = {
    common: schema("common"),
    partCard: schema("part-card"),
    boardProfile: schema("board-profile"),
    recipe: schema("recipe"),
    igorPlan: schema("igor-plan"),
    buildGuide: schema("build-guide"),
    partSketch: schema("part-sketch"),
  };
  const result = loadLibrary({
    schemas,
    boardProfiles: readDir("boards"),
    partCards: readDir("parts"),
    recipes: readDir("recipes"),
  });
  cached = {
    library: result.library,
    schemas,
    validator: createSchemaValidator(schemas),
    cards: [...result.library.partCards.values()].map((entry) => entry.card),
    boards: [...result.library.boardProfiles.values()].map((entry) => entry.board),
  };
  return cached;
}
