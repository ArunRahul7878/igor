/**
 * Validates every JSON file under data/boards, data/parts, data/recipes and
 * data/plans against its schema in data/schemas. One line per file.
 * Exits non-zero if any file fails.
 *
 * Build tooling only. Not part of the app and not imported from src/.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import type { ErrorObject, ValidateFunction } from "ajv/dist/2020";

const root = resolve(__dirname, "..");
const dataDir = join(root, "data");
const schemaDir = join(dataDir, "schemas");

const SCHEMA_FILES = [
  "common",
  "part-card",
  "board-profile",
  "recipe",
  "igor-plan",
] as const;

/** Folder under data/ -> schema id used to validate its files. */
const TARGETS: ReadonlyArray<{ dir: string; schema: string }> = [
  { dir: "boards", schema: "board-profile" },
  { dir: "parts", schema: "part-card" },
  { dir: "recipes", schema: "recipe" },
  { dir: "plans", schema: "igor-plan" },
];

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

function formatError(e: ErrorObject): string {
  const path = e.instancePath === "" ? "(root)" : e.instancePath;
  const extra =
    e.params && Object.keys(e.params).length > 0
      ? ` ${JSON.stringify(e.params)}`
      : "";
  return `${path}: ${e.message ?? "invalid"}${extra}`;
}

function main(): number {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);

  const validators = new Map<string, ValidateFunction>();
  for (const name of SCHEMA_FILES) {
    const schema = readJson(join(schemaDir, `${name}.schema.json`)) as {
      $id: string;
    };
    ajv.addSchema(schema);
  }
  for (const name of SCHEMA_FILES) {
    const schema = readJson(join(schemaDir, `${name}.schema.json`)) as {
      $id: string;
    };
    const v = ajv.getSchema(schema.$id);
    if (!v) throw new Error(`Schema ${name} did not compile`);
    validators.set(name, v);
  }

  let failed = 0;
  let checked = 0;

  for (const target of TARGETS) {
    const validate = validators.get(target.schema);
    if (!validate) throw new Error(`No validator for ${target.schema}`);
    for (const file of listJson(join(dataDir, target.dir))) {
      const rel = relative(root, file).split(sep).join("/");
      checked += 1;
      let json: unknown;
      try {
        json = readJson(file);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${rel}`);
        console.log(`     (root): not valid JSON: ${(err as Error).message}`);
        continue;
      }
      if (validate(json)) {
        console.log(`ok   ${rel}`);
      } else {
        failed += 1;
        console.log(`FAIL ${rel}`);
        for (const e of validate.errors ?? []) console.log(`     ${formatError(e)}`);
      }
    }
  }

  console.log(`\n${checked} files checked, ${failed} failed`);
  return failed === 0 && checked > 0 ? 0 : 1;
}

process.exit(main());
