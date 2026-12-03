// Feature: own-parts, Property 5: Printing and reading a sketch round-trips
// **Validates: Requirements 3.9, 3.10**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { printSketch, readPastedSketch } from "../../src/ownparts";
import { arbChatWrapped, arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 5 (O5): Printing and reading a sketch round-trips", () => {
  const { validator } = loadRealLibrary();

  it("round-trips every valid Part_Sketch with or without code fences and chat text", () => {
    fc.assert(
      fc.property(
        arbPartSketch().chain((sketch) =>
          arbChatWrapped(printSketch(sketch)).map((wrapped) => ({ sketch, wrapped })),
        ),
        ({ sketch, wrapped }) => {
          const direct = readPastedSketch(printSketch(sketch), validator);
          expect(direct).toEqual({ ok: true, sketch });

          const fromWrapped = readPastedSketch(wrapped, validator);
          expect(fromWrapped).toEqual({ ok: true, sketch });
        },
      ),
      fcParams(),
    );
  });
});
