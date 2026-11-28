import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { serializeDocument } from "../../src/parts/canonical/serialize";
import type { DocKind } from "../../src/parts/canonical/serialize";
import { arbBoard, arbCard, arbRecipe } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

const DATA_DIR = join(__dirname, "..", "..", "data");

function serializeOk(doc: unknown, kind: DocKind): string {
  const result = serializeDocument(doc, kind);
  if (!result.ok) throw new Error(`serialize failed at ${result.path}: ${result.reason}`);
  return result.text;
}

/** serialize, parse, serialize again: same text, and the parse equals the input. */
function roundTrips(doc: unknown, kind: DocKind): void {
  const text1 = serializeOk(doc, kind);
  const parsed: unknown = JSON.parse(text1);
  const text2 = serializeOk(parsed, kind);
  expect(text2).toBe(text1);
  expect(parsed).toEqual(doc);
}

// Feature: parts-and-schemas, Property 18: Canonical round trip holds for cards, boards and recipes
// **Validates: Requirements 8.6, 8.8**
describe("Property 18: Canonical round trip holds for cards, boards and recipes", () => {
  it("part cards round-trip through the serializer", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbCard(), (card) => roundTrips(card, "part-card")),
      fcParams(),
    );
  });

  it("board profiles round-trip through the serializer", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbBoard(), (board) => roundTrips(board, "board-profile")),
      fcParams(),
    );
  });

  it("recipes round-trip through the serializer", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbRecipe(), (recipe) => roundTrips(recipe, "recipe")),
      fcParams(),
    );
  });

  // data/parts was migrated to canonical text (task 1.3), so its files must come back
  // byte-identical. data/boards and data/recipes are still hand-formatted (single-line
  // pins and checks); this test is read-only and must not rewrite data/, so for those two
  // folders it checks the round trip of the parsed document instead (re-serializing gives
  // stable text that parses back to the same document). Tighten them to byte-identical
  // once those files are rewritten as canonical JSON.
  const DIRS: ReadonlyArray<{ dir: string; kind: DocKind; canonicalOnDisk: boolean }> = [
    { dir: "parts", kind: "part-card", canonicalOnDisk: true },
    { dir: "boards", kind: "board-profile", canonicalOnDisk: false },
    { dir: "recipes", kind: "recipe", canonicalOnDisk: false },
  ];

  for (const { dir, kind, canonicalOnDisk } of DIRS) {
    const folder = join(DATA_DIR, dir);
    const files = readdirSync(folder).filter((f) => f.endsWith(".json"));
    it(`data/${dir}: ${String(files.length)} real files round-trip`, () => {
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const text = readFileSync(join(folder, file), "utf8");
        const doc = JSON.parse(text) as unknown;
        if (canonicalOnDisk) expect(serializeOk(doc, kind), `${dir}/${file}`).toBe(text);
        else roundTrips(doc, kind);
      }
    });
  }
});
