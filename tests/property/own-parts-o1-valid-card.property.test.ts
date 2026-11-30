// Feature: own-parts, Property 1: Every checked sketch becomes a valid card
// **Validates: Requirements 5.1**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSketch, mapSketchToCard } from "../../src/ownparts";
import { validateDocument } from "../../src/parts";
import { arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 1 (O1): Every checked sketch becomes a valid card", () => {
  const { library, validator } = loadRealLibrary();
  const takenIds = new Set(library.partCards.keys());

  it("maps every sketch passing checkSketch into a schema-valid IGORPartCard", () => {
    fc.assert(
      fc.property(arbPartSketch(), (sketch) => {
        const checked = checkSketch(sketch, validator);
        expect(checked.ok).toBe(true);
        if (!checked.ok) return;

        const card = mapSketchToCard({
          sketch: checked.sketch,
          draftedOn: "2026-11-30",
          takenIds,
        });
        const validation = validateDocument(validator, "part-card", `${card.id}.json`, card);
        expect(validation.issues).toEqual([]);
      }),
      fcParams(),
    );
  });
});
