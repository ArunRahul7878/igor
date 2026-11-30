// Feature: own-parts, Property 3: My_Parts round-trips through storage
// **Validates: Requirements 7.2, 7.11**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  checkSketch,
  decodeMyParts,
  encodeMyParts,
  mapSketchToCard,
} from "../../src/ownparts";
import { loadLibrary, serializeDocument, validateDocument } from "../../src/parts";
import type { IGORPartCard } from "../../src/parts";
import { arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

describe("Property 3 (O3): My_Parts round-trips through storage", () => {
  const { library, schemas, validator } = loadRealLibrary();
  const baseIds = new Set(library.partCards.keys());

  it("round-trips lists of Own_Cards in exact order and preserves each card through the P11 oracle", () => {
    fc.assert(
      fc.property(fc.array(arbPartSketch(), { minLength: 0, maxLength: 5 }), (sketches) => {
        const taken = new Set(baseIds);
        const cards: IGORPartCard[] = [];
        for (const sketch of sketches) {
          const checked = checkSketch(sketch, validator);
          if (!checked.ok) continue;
          const card = mapSketchToCard({
            sketch: checked.sketch,
            draftedOn: "2026-11-30",
            takenIds: taken,
          });
          taken.add(card.id);
          cards.push(card);
        }

        // List-level store codec round trip (O3).
        const encoded = encodeMyParts(cards);
        const decoded = decodeMyParts(encoded, validator);
        expect(decoded.skipped).toBe(0);
        expect(decoded.note).toBeNull();
        expect(decoded.cards).toEqual(cards);

        // Single-card P11 round-trip oracle on every decoded card.
        for (const card of decoded.cards) {
          expect(validateDocument(validator, "part-card", `${card.id}.json`, card).issues).toEqual([]);
          const ser1 = serializeDocument(card, "part-card");
          expect(ser1.ok).toBe(true);
          if (!ser1.ok) return;
          const reloaded = loadLibrary({
            schemas,
            boardProfiles: [],
            partCards: [{ fileName: `${card.id}.json`, json: JSON.parse(ser1.text) }],
            recipes: [],
          });
          expect(reloaded.schemaIssues).toEqual([]);
          const loadedCard = reloaded.library.partCards.get(card.id)?.card;
          expect(loadedCard).toEqual(card);
          const ser2 = serializeDocument(loadedCard, "part-card");
          expect(ser2).toEqual(ser1);
        }
      }),
      fcParams(),
    );
  });
});
