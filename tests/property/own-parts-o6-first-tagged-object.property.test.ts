// Feature: own-parts, Property 6: The reader finds the first tagged object regardless of surrounding text
// **Validates: Requirements 3.1, 3.2**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { printSketch, readPastedSketch } from "../../src/ownparts";
import { arbChatWrapped, arbNonSketchJson, arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 6 (O6): The reader finds the first tagged object regardless of surrounding text", () => {
  const { validator } = loadRealLibrary();

  it("returns the one tagged Part_Sketch surrounded by decoy JSON objects and chat text", () => {
    const arbWrappedDecoy = arbNonSketchJson().chain((json) => arbChatWrapped(json));

    fc.assert(
      fc.property(
        fc.array(arbWrappedDecoy, { minLength: 0, maxLength: 3 }),
        arbPartSketch().chain((sketch) =>
          arbChatWrapped(printSketch(sketch)).map((wrapped) => ({ sketch, wrapped })),
        ),
        fc.array(arbWrappedDecoy, { minLength: 0, maxLength: 3 }),
        (before, { sketch, wrapped }, after) => {
          const combined = [...before, wrapped, ...after].join("\n\n");
          const result = readPastedSketch(combined, validator);
          expect(result).toEqual({ ok: true, sketch });
        },
      ),
      fcParams(),
    );
  });
});
