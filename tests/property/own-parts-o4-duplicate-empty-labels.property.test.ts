// Feature: own-parts, Property 4: Duplicate or empty pin labels are always refused
// **Validates: Requirements 4.2, 4.3, 4.14**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSketch } from "../../src/ownparts";
import { arbDuplicateLabelSketch, arbEmptyLabelSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 4 (O4): Duplicate or empty pin labels are always refused", () => {
  const { validator } = loadRealLibrary();

  it("refuses every sketch with duplicate pin labels after trim and case fold", () => {
    fc.assert(
      fc.property(arbDuplicateLabelSketch(), ({ sketch, duplicatedLabel }) => {
        const result = checkSketch(sketch, validator);
        expect(result.ok).toBe(false);
        if (!result.ok && "issues" in result) {
          const dup = result.issues.find((i) => i.code === "OWN_PART_DUPLICATE_LABEL");
          expect(dup).toBeDefined();
          expect(dup!.message.length).toBeGreaterThan(0);
          expect(dup!.message.toLowerCase()).toContain(duplicatedLabel.toLowerCase());
        } else {
          throw new Error("expected issues with OWN_PART_DUPLICATE_LABEL");
        }
      }),
      fcParams(),
    );
  });

  it("refuses every sketch with an empty or whitespace-only pin label", () => {
    fc.assert(
      fc.property(arbEmptyLabelSketch(), ({ sketch, emptyPosition }) => {
        const result = checkSketch(sketch, validator);
        expect(result.ok).toBe(false);
        if (!result.ok && "issues" in result) {
          const empty = result.issues.find((i) => i.code === "OWN_PART_EMPTY_LABEL");
          expect(empty).toBeDefined();
          expect(empty!.message.length).toBeGreaterThan(0);
          expect(empty!.message).toContain(String(emptyPosition));
        } else {
          throw new Error("expected issues with OWN_PART_EMPTY_LABEL");
        }
      }),
      fcParams(),
    );
  });
});
