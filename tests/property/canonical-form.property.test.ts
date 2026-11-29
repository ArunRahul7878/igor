import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { serializeDocument } from "../../src/parts/canonical/serialize";
import type { DocKind } from "../../src/parts/canonical/serialize";
import { arbBoard, arbCard, arbPlan, arbRecipe } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";
import { parseOrdered, rootKeys, writeOrdered } from "./helpers/ordered-json";

const SCHEMA_DIR = join(__dirname, "..", "..", "data", "schemas");

/** Top-level `properties` order of a schema file: the oracle for root key order. */
function schemaRootKeys(name: string): string[] {
  const schema = JSON.parse(readFileSync(join(SCHEMA_DIR, `${name}.schema.json`), "utf8")) as {
    properties: Record<string, unknown>;
  };
  return Object.keys(schema.properties);
}

const ROOT_KEYS: Record<DocKind, string[]> = {
  "part-card": schemaRootKeys("part-card"),
  "board-profile": schemaRootKeys("board-profile"),
  recipe: schemaRootKeys("recipe"),
  "igor-plan": schemaRootKeys("igor-plan"),
  "build-guide": schemaRootKeys("build-guide"),
};

/** Rebuilds a value with the keys of every object in a seed-driven order. */
function shuffleKeys(value: unknown, seed: number): unknown {
  if (Array.isArray(value)) return (value as unknown[]).map((item) => shuffleKeys(item, seed + 1));
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value as Record<string, unknown>);
  const keyed = entries.map(([key, child], index) => ({
    key,
    child,
    rank: ((index + 1) * 2654435761 + seed * 40503) % 1000003,
  }));
  keyed.sort((a, b) => a.rank - b.rank);
  const out: Record<string, unknown> = {};
  for (const { key, child } of keyed) out[key] = shuffleKeys(child, seed + 1);
  return out;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function checkCanonical(doc: unknown, kind: DocKind, seed: number): void {
  const before = JSON.stringify(doc);
  const snapshot: unknown = structuredClone(doc);
  deepFreeze(doc); // a mutation attempt would throw in strict mode

  const result = serializeDocument(doc, kind);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const text = result.text;

  // Non-mutating: same content, same key order.
  expect(doc).toEqual(snapshot);
  expect(JSON.stringify(doc)).toBe(before);

  // Layout: LF only, exactly one trailing newline.
  expect(text.includes("\r")).toBe(false);
  expect(text.endsWith("\n")).toBe(true);
  expect(text.endsWith("\n\n")).toBe(false);

  // Content, array order and exact numbers: parsing gives back the input.
  // (toEqual ignores key order; key order is checked on the ordered tree below.)
  const parsed: unknown = JSON.parse(text);
  expect(parsed).toEqual(snapshot);

  // Two-space indent, shortest numbers, standard escaping: an independent
  // writer agrees on the text. It reads keys in textual order, because
  // JSON.parse + JSON.stringify would move integer-like keys ("5") to the front.
  const ordered = parseOrdered(text);
  expect(text).toBe(writeOrdered(ordered) + "\n");

  // Root keys follow the schema's property order.
  const present = rootKeys(ordered);
  const expectedRoot = ROOT_KEYS[kind].filter((key) => present.includes(key));
  expect(present.slice(0, expectedRoot.length)).toEqual(expectedRoot);
  // Keys the schema does not list come after, in code point order.
  const rest = present.slice(expectedRoot.length);
  expect(rest).toEqual([...rest].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));

  // Stable: repeating gives the same text, and the text is a fixed point.
  expect(serializeDocument(doc, kind)).toEqual(result);
  const again = serializeDocument(parsed, kind);
  expect(again.ok && again.text).toBe(text);

  // Ordered by schema, not by input: any key order serializes to the same text.
  const shuffled = serializeDocument(shuffleKeys(snapshot, seed), kind);
  expect(shuffled.ok && shuffled.text).toBe(text);
}

const arbSeed = fc.integer({ min: 0, max: 1_000_000 });

describe("Canonical_Serializer canonical form", () => {
  // Feature: parts-and-schemas, Property 16: Canonical serialization is stable, ordered, and non-mutating
  // **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.10**
  it("part cards", () => {
    fc.assert(
      fc.property(arbCard(), arbSeed, (card, seed) => checkCanonical(card, "part-card", seed)),
      fcParams(),
    );
  });

  // Feature: parts-and-schemas, Property 16: Canonical serialization is stable, ordered, and non-mutating
  // **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.10**
  it("board profiles", () => {
    fc.assert(
      fc.property(arbBoard(), arbSeed, (board, seed) => checkCanonical(board, "board-profile", seed)),
      fcParams(),
    );
  });

  // Feature: parts-and-schemas, Property 16: Canonical serialization is stable, ordered, and non-mutating
  // **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.10**
  it("recipes", () => {
    fc.assert(
      fc.property(arbRecipe(), arbSeed, (recipe, seed) => checkCanonical(recipe, "recipe", seed)),
      fcParams(),
    );
  });

  // Feature: parts-and-schemas, Property 16: Canonical serialization is stable, ordered, and non-mutating
  // **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.10**
  it("plans", () => {
    const arbLibraryAndPlan = fc
      .tuple(fc.array(arbCard(), { minLength: 1, maxLength: 2 }), fc.array(arbBoard(), { minLength: 1, maxLength: 1 }))
      .chain(([cards, boards]) => arbPlan({ cards, boards }));
    fc.assert(
      fc.property(arbLibraryAndPlan, arbSeed, (plan, seed) => checkCanonical(plan, "igor-plan", seed)),
      fcParams(),
    );
  });

  // Feature: parts-and-schemas, Property 16: Canonical serialization is stable, ordered, and non-mutating
  // **Validates: Requirements 8.4**
  it("numbers of any magnitude round-trip exactly through JSON.parse", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ noNaN: true, noDefaultInfinity: true }), { minLength: 1, maxLength: 8 }),
        (numbers) => {
          const result = serializeDocument({ id: "n", x_numbers: numbers }, "recipe");
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          const parsed = JSON.parse(result.text) as { x_numbers: number[] };
          expect(parsed.x_numbers.length).toBe(numbers.length);
          numbers.forEach((n, i) => expect(Object.is(parsed.x_numbers[i], n)).toBe(true));
        },
      ),
      fcParams(),
    );
  });
});
