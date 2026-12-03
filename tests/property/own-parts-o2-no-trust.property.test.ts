// Feature: own-parts, Property 2: No path raises trust
// **Validates: Requirements 5.2, 5.3, 5.17, 7.6**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSketch, mapSketchToCard } from "../../src/ownparts";
import { arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 2 (O2): No path raises trust", () => {
  const { library, validator } = loadRealLibrary();
  const takenIds = new Set(library.partCards.keys());

  it("never produces trust above imported, verified true, a done hand check, a driver, or a self-test", () => {
    fc.assert(
      fc.property(arbPartSketch({ injectClaims: true }), (sketch) => {
        const checked = checkSketch(sketch, validator);
        expect(checked.ok).toBe(true);
        if (!checked.ok) return;

        const claimedCard = mapSketchToCard({
          sketch: checked.sketch,
          draftedOn: "2026-11-30",
          takenIds,
        });
        const neutralSketch = {
          ...checked.sketch,
          name: "Neutral sensor module",
          printed: ["MOD-1"],
          notes: ["Neutral note."],
        };
        const neutralCard = mapSketchToCard({
          sketch: neutralSketch,
          draftedOn: "2026-11-30",
          takenIds,
        });

        expect(claimedCard.trust).toEqual(neutralCard.trust);
        expect(claimedCard.trust.level).toBe("imported");
        expect(claimedCard.trust.verified).toBe(false);
        expect(claimedCard.trust.verified_by).toBeNull();
        expect(claimedCard.trust.verified_on).toBeNull();
        expect(claimedCard.trust.hand_checks.every((h) => h.done === false)).toBe(true);
        expect(claimedCard.checks.self_test).toBeNull();
        // Amendment 1 (Requirement 15): runtime driver depends solely on the signal pins,
        // never on claims in notes/name/printed, and stays within the allowed set.
        expect(claimedCard.runtime).toEqual(neutralCard.runtime);
        expect(["none", "digital-in", "adc", "digital-out"]).toContain(claimedCard.runtime.driver);
      }),
      fcParams(),
    );
  });
});
