import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { loadLibrary } from "../../src/parts/load/loader";
import type { LoadInput, NamedDocument } from "../../src/parts/load/loader";
import type { SchemaIssue } from "../../src/parts/schema/issues";
import type { SchemaSources } from "../../src/parts/schema/validator";
import { arbBoard, arbCard, arbRecipe } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

const SCHEMA_DIR = join(__dirname, "..", "..", "data", "schemas");

function readSchema(name: string): object {
  return JSON.parse(readFileSync(join(SCHEMA_DIR, `${name}.schema.json`), "utf8")) as object;
}

const SCHEMAS: SchemaSources = {
  common: readSchema("common"),
  partCard: readSchema("part-card"),
  boardProfile: readSchema("board-profile"),
  recipe: readSchema("recipe"),
  igorPlan: readSchema("igor-plan"),
};

/** Independent comparator: UTF-16 code unit order, one field at a time. */
function cmp(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a.charCodeAt(i) - b.charCodeAt(i);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/** True when `later` may follow `earlier` under file, then path, then keyword order. */
function inOrder(earlier: SchemaIssue, later: SchemaIssue): boolean {
  const byFile = cmp(earlier.file, later.file);
  if (byFile !== 0) return byFile < 0;
  const byPath = cmp(earlier.path, later.path);
  if (byPath !== 0) return byPath < 0;
  return cmp(earlier.keyword, later.keyword) <= 0;
}

const JUNK: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(null),
  fc.integer(),
  fc.boolean(),
  fc.string({ maxLength: 6 }),
  fc.constant([]),
  fc.constant({}),
  fc.constant([1, "x", null]),
);

interface Corruption {
  keyPick: number;
  action: "set" | "delete" | "add";
  junk: unknown;
  extraKey: string;
}

const arbCorruption: fc.Arbitrary<Corruption> = fc.record({
  keyPick: fc.nat(),
  action: fc.constantFrom("set", "delete", "add"),
  junk: JUNK,
  extraKey: fc.stringMatching(/^[a-z]{1,5}$/).map((s) => `zz_${s}`),
});

/** Applies corruptions to a copy of a document's top level. */
function corrupt(doc: unknown, corruptions: readonly Corruption[]): unknown {
  const out: Record<string, unknown> = { ...(doc as Record<string, unknown>) };
  for (const c of corruptions) {
    const keys = Object.keys(out);
    const key = keys.length > 0 ? keys[c.keyPick % keys.length] : c.extraKey;
    if (c.action === "set") out[key] = c.junk;
    else if (c.action === "delete") delete out[key];
    else out[c.extraKey] = c.junk;
  }
  return out;
}

const arbCorruptions = fc.array(arbCorruption, { minLength: 0, maxLength: 4 });

type Group = "partCards" | "boardProfiles" | "recipes";

interface Scenario {
  docs: { group: Group; json: unknown }[];
  /** Ranks that drive the shuffles. */
  ranksA: number[];
  ranksB: number[];
}

const arbScenario: fc.Arbitrary<Scenario> = fc.record({
  docs: fc
    .array(
      fc.oneof(
        fc
          .tuple(arbCard(), arbCorruptions)
          .map(([d, c]) => ({ group: "partCards" as const, json: corrupt(d, c) })),
        fc
          .tuple(arbBoard(), arbCorruptions)
          .map(([d, c]) => ({ group: "boardProfiles" as const, json: corrupt(d, c) })),
        fc
          .tuple(arbRecipe(), arbCorruptions)
          .map(([d, c]) => ({ group: "recipes" as const, json: corrupt(d, c) })),
      ),
      { minLength: 1, maxLength: 6 },
    ),
  ranksA: fc.array(fc.nat(), { minLength: 6, maxLength: 6 }),
  ranksB: fc.array(fc.nat(), { minLength: 6, maxLength: 6 }),
});

function permute<T>(items: readonly T[], ranks: readonly number[]): T[] {
  return items
    .map((item, i) => ({ item, rank: ranks[i % ranks.length], i }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.item);
}

/** Builds loader input. File names are unique and fixed per document, not per position. */
function buildInput(docs: Scenario["docs"], ranks: readonly number[]): LoadInput {
  const named = docs.map((d, i) => ({
    group: d.group,
    doc: { fileName: `doc-${String(i).padStart(2, "0")}.json`, json: d.json } as NamedDocument,
  }));
  const shuffled = permute(named, ranks);
  const pick = (g: Group): NamedDocument[] =>
    shuffled.filter((n) => n.group === g).map((n) => n.doc);
  return {
    schemas: SCHEMAS,
    partCards: pick("partCards"),
    boardProfiles: pick("boardProfiles"),
    recipes: pick("recipes"),
  };
}

describe("Schema issue ordering", () => {
  // Feature: parts-and-schemas, Property 3: Schema issue ordering is deterministic
  // **Validates: Requirements 1.6**
  it("issues are sorted by file, path, keyword and identical across shuffles and reruns", () => {
    fc.assert(
      fc.property(arbScenario, (scenario) => {
        const baseline = loadLibrary(buildInput(scenario.docs, scenario.docs.map((_, i) => i)));
        const shuffledA = loadLibrary(buildInput(scenario.docs, scenario.ranksA));
        const shuffledB = loadLibrary(buildInput(scenario.docs, scenario.ranksB));
        const rerun = loadLibrary(buildInput(scenario.docs, scenario.ranksA));

        for (const result of [baseline, shuffledA, shuffledB, rerun]) {
          const issues = result.schemaIssues;
          for (let i = 1; i < issues.length; i++) {
            expect(inOrder(issues[i - 1], issues[i])).toBe(true);
          }
        }
        expect(shuffledA.schemaIssues).toEqual(baseline.schemaIssues);
        expect(shuffledB.schemaIssues).toEqual(baseline.schemaIssues);
        expect(rerun.schemaIssues).toEqual(shuffledA.schemaIssues);
      }),
      fcParams(),
    );
  });

  it("orders a hand-built example with several files, paths and keywords", () => {
    const result = loadLibrary({
      schemas: SCHEMAS,
      boardProfiles: [],
      recipes: [],
      partCards: [
        { fileName: "b.json", json: { zz: 1 } },
        { fileName: "a.json", json: 5 },
      ],
    });
    const files = result.schemaIssues.map((i) => i.file);
    expect(files).toEqual([...files].sort(cmp));
    expect(files[0]).toBe("a.json");
  });
});
