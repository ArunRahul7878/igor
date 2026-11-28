/**
 * loadLibrary: validates every document against its schema, indexes the
 * schema-valid ones by id, runs the integrity checks, and reports all issues.
 */
import type { IGORBoardProfile } from "../generated/board-profile";
import type { IGORPartCard } from "../generated/part-card";
import type { IGORRecipe } from "../generated/recipe";
import { runIntegrityChecks } from "../integrity";
import { sortSchemaIssues } from "../schema/issues";
import type { IntegrityIssue, SchemaIssue } from "../schema/issues";
import { createSchemaValidator, validateDocument } from "../schema/validator";
import type { DocKind, SchemaSources } from "../schema/validator";
import type { DuplicateId, Library, LibraryDocKind } from "./library";

export interface NamedDocument {
  fileName: string;
  json: unknown;
}

export interface LoadInput {
  /** The five schemas, already parsed by the caller. */
  schemas: SchemaSources;
  boardProfiles: readonly NamedDocument[];
  partCards: readonly NamedDocument[];
  recipes: readonly NamedDocument[];
}

export interface LoadResult {
  library: Library;
  schemaIssues: SchemaIssue[];
  integrityIssues: IntegrityIssue[];
  /** True when there are no schema issues and no integrity issues. */
  valid: boolean;
}

/**
 * Validates each document of one group. Returns the issues and the documents
 * that passed, in input order. Documents that fail are not returned.
 */
function validateGroup(
  validator: ReturnType<typeof createSchemaValidator>,
  kind: DocKind,
  docs: readonly NamedDocument[],
  issues: SchemaIssue[],
): NamedDocument[] {
  const passed: NamedDocument[] = [];
  for (const doc of docs) {
    const result = validateDocument(validator, kind, doc.fileName, doc.json);
    if (result.issues.length === 0) passed.push(doc);
    else issues.push(...result.issues);
  }
  return passed;
}

/**
 * Indexes documents by id. A schema-valid document always has a string id.
 * When two documents share an id, the one with the smaller file name is kept
 * so the result does not depend on input order. The others are appended to
 * `duplicates` so the `ids-unique` check can report them.
 */
function indexById<T extends { id: string }, V>(
  docs: readonly NamedDocument[],
  kind: LibraryDocKind,
  duplicates: DuplicateId[],
  wrap: (fileName: string, doc: T) => V,
): Map<string, V> {
  const sorted = [...docs].sort((a, b) =>
    a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0,
  );
  const map = new Map<string, V>();
  for (const { fileName, json } of sorted) {
    const doc = json as T;
    if (!map.has(doc.id)) map.set(doc.id, wrap(fileName, doc));
    else duplicates.push({ file: fileName, id: doc.id, kind });
  }
  return map;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type Validator = ReturnType<typeof createSchemaValidator>;

/** Compiled validators, keyed by the identity of the SchemaSources object. */
const validatorCache = new WeakMap<SchemaSources, Validator>();

function getValidator(schemas: SchemaSources): Validator {
  let validator = validatorCache.get(schemas);
  if (validator === undefined) {
    validator = createSchemaValidator(schemas);
    validatorCache.set(schemas, validator);
  }
  return validator;
}

export function loadLibrary(input: LoadInput): LoadResult {
  const validator = getValidator(input.schemas);
  const rawIssues: SchemaIssue[] = [];

  const cards = validateGroup(validator, "part-card", input.partCards, rawIssues);
  const boards = validateGroup(validator, "board-profile", input.boardProfiles, rawIssues);
  const recipes = validateGroup(validator, "recipe", input.recipes, rawIssues);

  const duplicates: DuplicateId[] = [];
  const library: Library = {
    partCards: indexById<IGORPartCard, { fileName: string; card: IGORPartCard }>(
      cards,
      "part-card",
      duplicates,
      (fileName, card) => ({ fileName, card }),
    ),
    boardProfiles: indexById<IGORBoardProfile, { fileName: string; board: IGORBoardProfile }>(
      boards,
      "board-profile",
      duplicates,
      (fileName, board) => ({ fileName, board }),
    ),
    recipes: indexById<IGORRecipe, { fileName: string; recipe: IGORRecipe }>(
      recipes,
      "recipe",
      duplicates,
      (fileName, recipe) => ({ fileName, recipe }),
    ),
    duplicates: duplicates.sort(
      (a, b) =>
        compareText(a.kind, b.kind) || compareText(a.id, b.id) || compareText(a.file, b.file),
    ),
  };

  const schemaIssues = sortSchemaIssues(rawIssues);
  const integrityIssues = runIntegrityChecks(library);
  return {
    library,
    schemaIssues,
    integrityIssues,
    valid: schemaIssues.length === 0 && integrityIssues.length === 0,
  };
}
