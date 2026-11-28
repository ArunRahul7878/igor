import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadLibrary } from "../../src/parts/load/loader";
import type { LoadInput, NamedDocument } from "../../src/parts/load/loader";
import type { SchemaSources } from "../../src/parts/schema/validator";
import { arbBoard, arbCard, arbRecipe } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

// Feature: parts-and-schemas, Property 4: Loader validity flag matches issue counts
// **Validates: Requirements 1.8**
// Warning-severity integrity issues are still IntegrityIssues, so they count against `valid`
// (design.md: valid = schemaIssues.length === 0 && integrityIssues.length === 0).

const params = fcParams();

const SCHEMA_DIR = join(process.cwd(), "data", "schemas");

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

/** Ways to break a schema-valid document. Each one always yields a schema failure. */
type Fault = "id-not-string" | "id-missing" | "extra-root-type" | "not-an-object";

const arbFault: fc.Arbitrary<Fault> = fc.constantFrom<Fault>(
  "id-not-string",
  "id-missing",
  "extra-root-type",
  "not-an-object",
);

function breakDocument(doc: object, fault: Fault): unknown {
  const copy = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
  switch (fault) {
    case "id-not-string":
      copy.id = 42;
      return copy;
    case "id-missing":
      delete copy.id;
      return copy;
    case "extra-root-type":
      copy.trust = "not-an-object";
      return copy;
    case "not-an-object":
      return [copy];
  }
}

interface Slot {
  readonly doc: object;
  /** Fault to apply, or null to keep the document valid. */
  readonly fault: Fault | null;
}

function arbSlots<T extends object>(arb: fc.Arbitrary<T>): fc.Arbitrary<Slot[]> {
  return fc.array(
    fc.record({
      doc: arb,
      fault: fc.option(arbFault, { nil: null, freq: 2 }),
    }),
    { maxLength: 2 },
  );
}

function toDocs(prefix: string, slots: readonly Slot[]): NamedDocument[] {
  return slots.map((slot, index) => ({
    fileName: `${prefix}-${index}.json`,
    json: slot.fault === null ? slot.doc : breakDocument(slot.doc, slot.fault),
  }));
}

const arbInput = fc
  .record({
    cards: arbSlots(arbCard()),
    boards: arbSlots(arbBoard()),
    recipes: arbSlots(arbRecipe()),
  })
  .map(({ cards, boards, recipes }) => ({
    input: {
      schemas: SCHEMAS,
      partCards: toDocs("card", cards),
      boardProfiles: toDocs("board", boards),
      recipes: toDocs("recipe", recipes),
    } satisfies LoadInput,
    faulty: [...cards, ...boards, ...recipes].some((slot) => slot.fault !== null),
  }));

describe("Property 4: Loader validity flag matches issue counts", () => {
  it("valid is true exactly when there are no schema issues and no integrity issues", () => {
    fc.assert(
      fc.property(arbInput, ({ input, faulty }) => {
        const result = loadLibrary(input);
        const noIssues = result.schemaIssues.length === 0 && result.integrityIssues.length === 0;
        expect(result.valid).toBe(noIssues);
        // A document broken on purpose always produces a schema issue and clears the flag.
        if (faulty) {
          expect(result.schemaIssues.length).toBeGreaterThan(0);
          expect(result.valid).toBe(false);
        }
      }),
      params,
    );
  });
});
