// Feature: own-parts, Property 9: Pure functions are deterministic
// **Validates: Requirements 4.13, 5.22, 8.6**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSketch, mapSketchToCard } from "../../src/ownparts";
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
});
