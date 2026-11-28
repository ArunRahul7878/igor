import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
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

// Feature: parts-and-schemas, Property 2: Schema validation reports every failure, none are missed, none are invented
// **Validates: Requirements 1.3, 1.4, 1.5, 1.15**

const schemas = {
  common,
  partCard: partCardSchema,
  boardProfile: boardProfileSchema,
  recipe: recipeSchema,
  igorPlan: igorPlanSchema,
};

/** Independent oracle: its own Ajv instance, built here, not from src/parts. */
const oracleAjv = new Ajv2020({ allErrors: true, strict: false });
addFormats(oracleAjv);
for (const schema of Object.values(schemas)) oracleAjv.addSchema(schema);

function oracleFor(schema: { $id: string }) {
  const validate = oracleAjv.getSchema(schema.$id);
  if (!validate) throw new Error(`oracle cannot compile ${schema.$id}`);
  return validate;
}
const oracleCard = oracleFor(partCardSchema);
const oracleBoard = oracleFor(boardProfileSchema);
const oracleRecipe = oracleFor(recipeSchema);

type Group = 0 | 1 | 2;
const oracles = [oracleCard, oracleBoard, oracleRecipe] as const;

/** One line per expected issue: file, JSON Pointer ("/" for the root), keyword. */
function oracleLines(group: Group, doc: NamedDocument): string[] {
  const validate = oracles[group];
  if (validate(doc.json)) return [];
  return (validate.errors ?? []).map(
    (e) => `${doc.fileName}\u0000${e.instancePath === "" ? "/" : e.instancePath}\u0000${e.keyword}`,
  );
}

type Container = Record<string, unknown> | unknown[];

function isContainer(value: unknown): value is Container {
  return typeof value === "object" && value !== null;
}

/** Every container position in the document, root first, as key chains. */
function containerPaths(root: unknown): Array<readonly (string | number)[]> {
  const out: Array<readonly (string | number)[]> = [];
  const visit = (value: unknown, path: readonly (string | number)[]): void => {
    if (!isContainer(value)) return;
    out.push(path);
    if (Array.isArray(value)) value.forEach((item, i) => visit(item, [...path, i]));
    else for (const [key, item] of Object.entries(value)) visit(item, [...path, key]);
  };
  visit(root, []);
  return out;
}

function getAt(root: unknown, path: readonly (string | number)[]): Container {
  let node: unknown = root;
  for (const key of path) node = (node as Record<string | number, unknown>)[key];
  return node as Container;
}

interface Fault {
  group: Group;
  doc: number;
  kind: "remove" | "replace" | "add-key" | "replace-root";
  where: number;
  child: number;
  replacement: unknown;
}

const arbReplacement: fc.Arbitrary<unknown> = fc.constantFrom<unknown>(
  null,
  true,
  -1,
  1.5,
  "",
  "BAD value!",
  [],
  {},
  { unexpected: 1 },
  "2999-99-99",
);

const arbFault: fc.Arbitrary<Fault> = fc.record({
  group: fc.constantFrom<Group>(0, 1, 2),
  doc: fc.nat(10),
  kind: fc.constantFrom<Fault["kind"]>("remove", "replace", "add-key", "replace-root"),
  where: fc.nat(1000),
  child: fc.nat(1000),
  replacement: arbReplacement,
});

/** Applies one fault to a deep copy of the document. */
function applyFault(source: unknown, fault: Fault): unknown {
  if (fault.kind === "replace-root") return fault.replacement;
  const copy: unknown = structuredClone(source);
  const paths = containerPaths(copy);
  if (paths.length === 0) return copy;
  const path = paths[fault.where % paths.length];
  const container = getAt(copy, path);
  if (fault.kind === "add-key") {
    if (!Array.isArray(container)) {
      (container as Record<string, unknown>)["zz_extra_key"] = fault.replacement;
    } else container.push(fault.replacement);
    return copy;
  }
  if (Array.isArray(container)) {
    if (container.length === 0) return copy;
    const i = fault.child % container.length;
    if (fault.kind === "remove") container.splice(i, 1);
    else container[i] = fault.replacement;
    return copy;
  }
  const keys = Object.keys(container);
  if (keys.length === 0) return copy;
  const key = keys[fault.child % keys.length];
  if (fault.kind === "remove") delete container[key];
  else container[key] = fault.replacement;
  return copy;
}

const arbInput = fc.record({
  cards: fc.array(arbCard(), { maxLength: 2 }),
  boards: fc.array(arbBoard(), { maxLength: 1 }),
  recipes: fc.array(arbRecipe(), { maxLength: 2 }),
  faults: fc.array(arbFault, { maxLength: 6 }),
});

describe("Property 2: schema validation reports every failure", () => {
  it("matches an independent Ajv oracle: no issue missed, none invented, failing documents not indexed", () => {
    fc.assert(
      fc.property(arbInput, ({ cards, boards, recipes, faults }) => {
        const groups: unknown[][] = [[...cards], [...boards], [...recipes]];
        for (const fault of faults) {
          const list = groups[fault.group];
          if (list.length === 0) continue;
          const i = fault.doc % list.length;
          list[i] = applyFault(list[i], fault);
        }
        const named = groups.map((list, g) =>
          list.map((json, i): NamedDocument => ({ fileName: `g${g}-doc${i}.json`, json })),
        );

        const result = loadLibrary({
          schemas,
          partCards: named[0],
          boardProfiles: named[1],
          recipes: named[2],
        });

        const expected: string[] = [];
        const validFiles = new Set<string>();
        named.forEach((docs, g) => {
          for (const doc of docs) {
            const lines = oracleLines(g as Group, doc);
            if (lines.length === 0) validFiles.add(doc.fileName);
            expected.push(...lines);
          }
        });
        const actual = result.schemaIssues.map((i) => `${i.file}\u0000${i.path}\u0000${i.keyword}`);
        expect(actual.sort()).toEqual(expected.sort());

        const indexedFiles = [
          ...[...result.library.partCards.values()].map((e) => e.fileName),
          ...[...result.library.boardProfiles.values()].map((e) => e.fileName),
          ...[...result.library.recipes.values()].map((e) => e.fileName),
        ];
        for (const file of indexedFiles) expect(validFiles.has(file)).toBe(true);

        // Every schema-valid document is indexed, or lost only to a shared id.
        const idsOf = (docs: NamedDocument[]): Set<string> =>
          new Set(
            docs
              .filter((d) => validFiles.has(d.fileName))
              .map((d) => (d.json as { id: string }).id),
          );
        expect(new Set(result.library.partCards.keys())).toEqual(idsOf(named[0]));
        expect(new Set(result.library.boardProfiles.keys())).toEqual(idsOf(named[1]));
        expect(new Set(result.library.recipes.keys())).toEqual(idsOf(named[2]));
      }),
      fcParams(),
    );
  });
});
