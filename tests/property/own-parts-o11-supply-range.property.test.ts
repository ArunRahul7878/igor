// Feature: own-parts, Property 11: A missing or invalid supply range is always refused, a valid one never is
// **Validates: Requirements 4.9, 4.15, 4.16**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSketch } from "../../src/ownparts";
import { arbInvalidSupplySketch, arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 11 (O11): A missing or invalid supply range is always refused, a valid one never is", () => {
  const { validator } = loadRealLibrary();

  it("always refuses missing or invalid supply ranges with the exact OWN_PART_SUPPLY_RANGE_* code", () => {
    fc.assert(
      fc.property(arbInvalidSupplySketch(), ({ sketch, expectedCode }) => {
        const result = checkSketch(sketch, validator);
        expect(result.ok).toBe(false);
        if (!result.ok && "issues" in result) {
          const issue = result.issues.find((i) => i.code === expectedCode);
          expect(issue).toBeDefined();
          expect(issue!.message.length).toBeGreaterThan(0);
        } else {
          throw new Error(`expected issues with ${expectedCode}`);
        }
      }),
      fcParams(),
    );
  });

  it("never emits either supply-range code when 0 < min_v < max_v are finite", () => {
    fc.assert(
      fc.property(arbPartSketch({ maxSupplyV: 12 }), (sketch) => {
        const result = checkSketch(sketch, validator);
        expect(result.ok).toBe(true);
      }),
      fcParams(),
    );
  });
});
