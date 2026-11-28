/**
 * Spec parts-and-schemas, task 4.2: loader examples.
 * Requirements: 1.1, 1.5, 1.6, 1.7, 1.8, 1.12, 1.13.
 */
import { describe, expect, it } from "vitest";
import common from "../../../data/schemas/common.schema.json";
import partCard from "../../../data/schemas/part-card.schema.json";
import boardProfile from "../../../data/schemas/board-profile.schema.json";
import recipe from "../../../data/schemas/recipe.schema.json";
import igorPlan from "../../../data/schemas/igor-plan.schema.json";
import ledCard from "../../../data/parts/led-5mm.json";
import buzzerCard from "../../../data/parts/active-buzzer.json";
import { loadLibrary } from "./loader";

const schemas = { common, partCard, boardProfile, recipe, igorPlan };
const empty = { boardProfiles: [], recipes: [] };

describe("loadLibrary", () => {
  it("indexes valid cards by id with their file name", () => {
    const r = loadLibrary({
      schemas,
      ...empty,
      partCards: [{ fileName: "led-5mm.json", json: ledCard }],
    });
    expect(r.valid).toBe(true);
    expect(r.library.partCards.get(ledCard.id)?.fileName).toBe("led-5mm.json");
  });

  it("reports every failing document and does not index them", () => {
    const r = loadLibrary({
      schemas,
      ...empty,
      partCards: [
        { fileName: "b.json", json: { ...buzzerCard, hazard: "bogus" } },
        { fileName: "a.json", json: { ...ledCard, hazard: "bogus" } },
        { fileName: "ok.json", json: buzzerCard },
      ],
    });
    expect(r.valid).toBe(false);
    expect(r.schemaIssues.map((i) => i.file)).toEqual(["a.json", "b.json"]);
    expect([...r.library.partCards.keys()]).toEqual([buzzerCard.id]);
  });

  it("gives the same result for any input order", () => {
    const docs = [
      { fileName: "led-5mm.json", json: ledCard },
      { fileName: "active-buzzer.json", json: buzzerCard },
      { fileName: "bad.json", json: 42 },
    ];
    const a = loadLibrary({ schemas, ...empty, partCards: docs });
    const b = loadLibrary({ schemas, ...empty, partCards: [...docs].reverse() });
    expect(b.schemaIssues).toEqual(a.schemaIssues);
    expect([...b.library.partCards.entries()].sort()).toEqual(
      [...a.library.partCards.entries()].sort(),
    );
  });
});
