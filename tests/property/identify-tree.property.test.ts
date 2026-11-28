import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { IGORPartCard } from "../../src/parts/generated/part-card";
import { identifyTreeReference } from "../../src/parts/integrity/card-checks";
import type { Library } from "../../src/parts/load/library";
import { arbCard } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

function libraryOf(cards: readonly IGORPartCard[]): Library {
  const partCards = new Map<string, { fileName: string; card: IGORPartCard }>();
  for (const card of cards) {
    if (!partCards.has(card.id)) partCards.set(card.id, { fileName: `${card.id}.json`, card });
  }
  return {
    partCards,
    boardProfiles: new Map(),
    recipes: new Map(),
    duplicates: [],
  };
}

/** A card list where each card's identify_tree is absent, missing, or names another card id. */
const arbCards: fc.Arbitrary<IGORPartCard[]> = fc
  .tuple(
    fc.array(arbCard(), { minLength: 1, maxLength: 2 }),
    fc.array(fc.constantFrom("keep", "drop", "existing-id", "missing"), {
      minLength: 3,
      maxLength: 3,
    }),
  )
  .map(([cards, modes]) =>
    cards.map((card, i) => {
      const mode = modes[i];
      const copy: IGORPartCard = { ...card };
      if (mode === "drop") delete copy.identify_tree;
      else if (mode === "existing-id") copy.identify_tree = cards[0].id;
      else if (mode === "missing") copy.identify_tree = "no-such-tree-anywhere";
      return copy;
    }),
  );

describe("identify-tree-reference", () => {
  // Feature: parts-and-schemas, Property 6: identify-tree-reference never reports an issue
  // **Validates: Requirements 3.9**
  it("reports no issue for any identify_tree value, existing, missing or absent", () => {
    fc.assert(
      fc.property(arbCards, (cards) => {
        expect(identifyTreeReference.name).toBe("identify-tree-reference");
        expect(identifyTreeReference.run(libraryOf(cards))).toEqual([]);
      }),
      fcParams(),
    );
  });

  it("reports no issue for an empty library", () => {
    expect(identifyTreeReference.run(libraryOf([]))).toEqual([]);
  });
});
