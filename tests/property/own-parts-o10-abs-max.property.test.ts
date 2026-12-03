// Feature: own-parts, Property 10: `abs_max_v` never claims more headroom than the sketch states
// **Validates: Requirements 5.15, 5.24**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ABS_MAX_MARGIN_V, checkSketch, mapSketchToCard } from "../../src/ownparts";
import { arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 10 (O10): abs_max_v never claims more headroom than the sketch states", () => {
  const { library, validator } = loadRealLibrary();
  const takenIds = new Set(library.partCards.keys());

  it("derives abs_max_v solely as supply.max_v + ABS_MAX_MARGIN_V regardless of claims in text", () => {
    fc.assert(
      fc.property(arbPartSketch({ injectClaims: true }), (sketch) => {
        const checked = checkSketch(sketch, validator);
        expect(checked.ok).toBe(true);
        if (!checked.ok || checked.sketch.supply === null || checked.sketch.supply.max_v === null) return;

        const maxV = checked.sketch.supply.max_v;
        const cardWithClaims = mapSketchToCard({
          sketch: checked.sketch,
          draftedOn: "2026-11-30",
          takenIds,
        });
        const cardNeutral = mapSketchToCard({
          sketch: { ...checked.sketch, name: "Neutral part", printed: [], notes: [] },
          draftedOn: "2026-11-30",
          takenIds,
        });

        const absMax = cardWithClaims.electrical.supply?.abs_max_v;
        expect(absMax).toBe(maxV + ABS_MAX_MARGIN_V);
        expect(absMax).toBe(cardNeutral.electrical.supply?.abs_max_v);
        expect(absMax).toBeGreaterThanOrEqual(maxV);
        expect(absMax).toBeLessThanOrEqual(maxV + ABS_MAX_MARGIN_V);
      }),
      fcParams(),
    );
  });
});
