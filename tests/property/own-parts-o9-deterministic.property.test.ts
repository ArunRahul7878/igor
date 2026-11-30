// Feature: own-parts, Property 9: Pure functions are deterministic
// **Validates: Requirements 4.13, 5.22, 8.6**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSketch, mapSketchToCard, mergeLibrary } from "../../src/ownparts";
import type { IGORPartCard } from "../../src/parts";
import { arbDuplicateLabelSketch, arbInvalidSupplySketch, arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 9 (O9): Pure functions are deterministic", () => {
  const { library, validator } = loadRealLibrary();
  const takenIds = new Set(library.partCards.keys());

  it("checkSketch and mapSketchToCard produce deep-equal outputs on repeated calls", () => {
    const arbAnyCandidate = fc.oneof(
      arbPartSketch(),
      arbDuplicateLabelSketch().map((x) => x.sketch),
      arbInvalidSupplySketch().map((x) => x.sketch),
    );

    fc.assert(
      fc.property(arbAnyCandidate, (candidate) => {
        const firstCheck = checkSketch(candidate, validator);
        const secondCheck = checkSketch(candidate, validator);
        expect(firstCheck).toEqual(secondCheck);

        if (firstCheck.ok) {
          const cardA = mapSketchToCard({
            sketch: firstCheck.sketch,
            draftedOn: "2026-11-30",
            takenIds,
          });
          const cardB = mapSketchToCard({
            sketch: firstCheck.sketch,
            draftedOn: "2026-11-30",
            takenIds,
          });
          expect(cardA).toEqual(cardB);
        }
      }),
      fcParams(),
    );
  });

  it("mergeLibrary produces deep-equal libraries in the same key order on repeated calls", () => {
    fc.assert(
      fc.property(fc.array(arbPartSketch(), { minLength: 0, maxLength: 4 }), (sketches) => {
        const used = new Set(takenIds);
        const ownCards: IGORPartCard[] = [];
        for (const sketch of sketches) {
          const checked = checkSketch(sketch, validator);
          if (!checked.ok) continue;
          const card = mapSketchToCard({
            sketch: checked.sketch,
            draftedOn: "2026-11-30",
            takenIds: used,
          });
          used.add(card.id);
          ownCards.push(card);
        }

        const mergedA = mergeLibrary(library, ownCards, validator);
        const mergedB = mergeLibrary(library, ownCards, validator);
        expect([...mergedA.partCards.entries()]).toEqual([...mergedB.partCards.entries()]);
        expect(mergedA.boardProfiles).toBe(mergedB.boardProfiles);
        expect(mergedA.recipes).toBe(mergedB.recipes);
        expect(mergedA.duplicates).toBe(mergedB.duplicates);
      }),
      fcParams(),
    );
  });
});
