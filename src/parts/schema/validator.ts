/**
 * Schema validation with Ajv (draft 2020-12). Pure: the caller passes the five
 * schemas (six with the optional build guide schema) as already-parsed JSON; nothing is read from disk here.
 */
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import type { ValidateFunction } from "ajv/dist/2020";
import { sortSchemaIssues } from "./issues";
import type { SchemaIssue } from "./issues";

export type DocKind =
  | "part-card"
  | "board-profile"
  | "recipe"
  | "igor-plan"
  | "build-guide"
  | "part-sketch";

/** The schema documents, parsed from data/schemas by the caller. */
export interface SchemaSources {
  common: object;
  partCard: object;
  boardProfile: object;
  recipe: object;
  igorPlan: object;
  /** The build guide schema (spec 3). Optional: without it, "build-guide" documents cannot be validated. */
  buildGuide?: object;
  /** The part sketch schema (spec 10, own-parts). Optional: without it, "part-sketch" documents cannot be validated. */
  partSketch?: object;
}

export interface SchemaValidationResult {
  issues: SchemaIssue[];
}

export interface SchemaValidator {
  readonly validators: ReadonlyMap<DocKind, ValidateFunction>;
}

function schemaId(schema: object, name: string): string {
  const id: unknown = (schema as { $id?: unknown }).$id;
  if (typeof id !== "string" || id === "") {
    throw new Error(`Schema ${name} has no $id`);
  }
  return id;
}

/** Builds one Ajv2020 instance with all five schemas registered. */
export function createSchemaValidator(schemas: SchemaSources): SchemaValidator {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);

  const entries: ReadonlyArray<readonly [string, DocKind | null, object]> = [
    ["common", null, schemas.common],
    ["part-card", "part-card", schemas.partCard],
    ["board-profile", "board-profile", schemas.boardProfile],
    ["recipe", "recipe", schemas.recipe],
    ["igor-plan", "igor-plan", schemas.igorPlan],
    ...(schemas.buildGuide === undefined
      ? []
      : [["build-guide", "build-guide", schemas.buildGuide] as const]),
    ...(schemas.partSketch === undefined
      ? []
      : [["part-sketch", "part-sketch", schemas.partSketch] as const]),
  ];

  for (const [name, , schema] of entries) {
    schemaId(schema, name);
    ajv.addSchema(schema);
  }

  const validators = new Map<DocKind, ValidateFunction>();
  for (const [name, kind, schema] of entries) {
    if (kind === null) continue;
    const validate = ajv.getSchema(schemaId(schema, name));
    if (!validate) throw new Error(`Schema ${name} did not compile`);
    validators.set(kind, validate);
  }
  return { validators };
}

/**
 * Validates one document. Returns one SchemaIssue per Ajv error, sorted by
 * file, path, keyword. An empty list means the document is valid.
 */
export function validateDocument(
  validator: SchemaValidator,
  kind: DocKind,
  fileName: string,
  json: unknown,
): SchemaValidationResult {
  const validate = validator.validators.get(kind);
  if (!validate) throw new Error(`No validator for ${kind}`);
  if (validate(json)) return { issues: [] };
  const issues: SchemaIssue[] = (validate.errors ?? []).map((e) => ({
    file: fileName,
    path: e.instancePath === "" ? "/" : e.instancePath,
    keyword: e.keyword,
    message: e.message ?? "invalid",
  }));
  return { issues: sortSchemaIssues(issues) };
}
