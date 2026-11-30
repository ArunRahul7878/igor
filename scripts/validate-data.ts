/**
 * Validates every JSON file under data/boards, data/parts, data/recipes and
 * data/plans. Boards, parts and recipes go through loadLibrary (schema check
 * plus integrity checks). Plans are schema-checked only.
 *
 * Prints every issue with file name, JSON path and check name. Exits non-zero
 * when any error issue exists. Warnings are printed and do not fail the run.
 *
 * Build tooling only. Not part of the app and not imported from src/.
 */
import Ajv2020 from "ajv/dist/2020";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import {
  createSchemaValidator,
  loadLibrary,
  sortSchemaIssues,
  validateDocument,
} from "../src/parts";
import { runRecipeTests, validateRecipes } from "../src/rules";
import type { RecipeIssue, RecipeTestFailure } from "../src/rules";
import type {
  IntegrityIssue,
  NamedDocument,
  SchemaIssue,
  SchemaSources,
} from "../src/parts";

export interface ValidateDataOptions {
  /** Directory holding boards/, parts/, recipes/ and optionally plans/. */
  dataDir: string;
  /** Directory holding the five schema files. Default: <dataDir>/schemas. */
  schemaDir?: string;
  /** Base for the file names in the report. Default: the parent of dataDir. */
  baseDir?: string;
  /** Output sink. Default: console.log. */
  log?: (line: string) => void;
}

export interface ValidateDataResult {
  /** 0 when there is no error issue, otherwise 1. */
  exitCode: number;
  filesChecked: number;
  errors: number;
  warnings: number;
  schemaIssues: SchemaIssue[];
  integrityIssues: IntegrityIssue[];
  recipeIssues: RecipeIssue[];
  recipeTestFailures: RecipeTestFailure[];
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function listJson(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of entries.sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listJson(full));
    else if (name.endsWith(".json")) out.push(full);
  }
  return out;
}

function loadSchemas(schemaDir: string): SchemaSources {
  const get = (name: string): object =>
    readJson(join(schemaDir, `${name}.schema.json`)) as object;
  return {
    common: get("common"),
    partCard: get("part-card"),
    boardProfile: get("board-profile"),
    recipe: get("recipe"),
    igorPlan: get("igor-plan"),
    buildGuide: get("build-guide"),
    partSketch: get("part-sketch"),
  };
}

/**
 * Checks every file in <schemaDir>/mcp against the JSON Schema 2020-12 meta-schema
 * (spec connect, Requirement 3.3). Returns one issue per failing keyword.
 */
export function checkMcpSchemas(mcpDir: string): { checked: number; issues: SchemaIssue[] } {
  const ajv = new Ajv2020({ strict: false });
  const issues: SchemaIssue[] = [];
  const files = listJson(mcpDir);
  for (const file of files) {
    const name = basename(file);
    let schema: unknown;
    try {
      schema = readJson(file);
    } catch (err) {
      issues.push({ file: name, path: "/", keyword: "json-parse", message: `not valid JSON: ${(err as Error).message}` });
      continue;
    }
    if (typeof schema !== "object" || schema === null || !ajv.validateSchema(schema)) {
      for (const e of ajv.errors ?? [{ instancePath: "", keyword: "type", message: "a schema must be an object" }]) {
        issues.push({ file: name, path: e.instancePath === "" ? "/" : e.instancePath, keyword: e.keyword, message: e.message ?? "invalid" });
      }
    }
  }
  return { checked: files.length, issues };
}

export function validateData(options: ValidateDataOptions): ValidateDataResult {
  const log = options.log ?? ((line: string) => console.log(line));
  const dataDir = resolve(options.dataDir);
  const baseDir = resolve(options.baseDir ?? join(dataDir, ".."));
  const schemaDir = options.schemaDir ?? join(dataDir, "schemas");
  const schemas = loadSchemas(schemaDir);

  const nameOf = (file: string): string => relative(baseDir, file).split(sep).join("/");
  const readIssues: SchemaIssue[] = [];
  let filesChecked = 0;

  // The integrity checks compare a card id with its bare file name, so the
  // loader gets the base name. The report maps it back to the relative path.
  const pathsByName = new Map<string, string[]>();
  const display = (file: string): string => pathsByName.get(file)?.join("|") ?? file;

  const readGroup = (dir: string): NamedDocument[] => {
    const docs: NamedDocument[] = [];
    for (const file of listJson(join(dataDir, dir))) {
      filesChecked += 1;
      const fileName = basename(file);
      const paths = pathsByName.get(fileName) ?? [];
      paths.push(nameOf(file));
      pathsByName.set(fileName, paths);
      try {
        docs.push({ fileName, json: readJson(file) });
      } catch (err) {
        readIssues.push({
          file: fileName,
          path: "/",
          keyword: "json-parse",
          message: `not valid JSON: ${(err as Error).message}`,
        });
      }
    }
    return docs;
  };

  const boardProfiles = readGroup("boards");
  const partCards = readGroup("parts");
  const recipes = readGroup("recipes");
  const planDocs = readGroup("plans");

  const result = loadLibrary({ schemas, boardProfiles, partCards, recipes });

  const validator = createSchemaValidator(schemas);
  const planIssues: SchemaIssue[] = [];
  for (const doc of planDocs) {
    planIssues.push(...validateDocument(validator, "igor-plan", doc.fileName, doc.json).issues);
  }

  const mcp = checkMcpSchemas(join(schemaDir, "mcp"));
  const schemaIssues = sortSchemaIssues([...readIssues, ...result.schemaIssues, ...planIssues, ...mcp.issues]);
  const integrityIssues = result.integrityIssues;

  for (const i of schemaIssues) {
    log(`ERROR ${display(i.file)} ${i.path} [schema:${i.keyword}] ${i.message}`);
  }
  for (const i of integrityIssues) {
    const level = i.severity === "error" ? "ERROR" : "WARN ";
    log(`${level} ${display(i.file)} ${i.path} [${i.check}] ${i.message}`);
  }

  // Recipe checks (Requirements 14.1, 14.13) run on the loaded library.
  // Recipes that failed the schema are not in the library, so they are not run.
  const recipeIssues = validateRecipes(result.library);
  const recipeTestFailures = runRecipeTests(result.library);
  for (const i of recipeIssues) {
    log(`ERROR recipe ${i.recipe} ${i.path} [recipe-reference] ${i.message}`);
  }
  for (const f of recipeTestFailures) {
    log(`ERROR recipe ${f.recipe} test "${f.test}" [recipe-test] ${f.message}`);
  }

  const warnings = integrityIssues.filter((i) => i.severity === "warning").length;
  const errors =
    schemaIssues.length +
    integrityIssues.length -
    warnings +
    recipeIssues.length +
    recipeTestFailures.length;
  log(`\n${filesChecked} files checked, ${errors} errors, ${warnings} warnings (${mcp.checked} MCP schemas checked against 2020-12)`);

  return {
    exitCode: errors === 0 && filesChecked > 0 ? 0 : 1,
    filesChecked,
    errors,
    warnings,
    schemaIssues,
    integrityIssues,
    recipeIssues,
    recipeTestFailures,
  };
}

// Run only when started as a script, not when imported by a test.
if (process.argv[1] && /validate-data\.[cm]?[tj]s$/.test(process.argv[1])) {
  process.exit(validateData({ dataDir: resolve(__dirname, "..", "data") }).exitCode);
}
