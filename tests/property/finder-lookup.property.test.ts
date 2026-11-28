import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { findById, findByText } from "../../src/parts/find/part-finder";
import type { MatchReason } from "../../src/parts/find/part-finder";
import type { IGORPartCard } from "../../src/parts/generated/part-card";
import type { Library } from "../../src/parts/load/library";
import { arbCard } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

type Source = MatchReason;

const SOURCES: readonly Source[] = ["id", "name", "alias", "marking"];

/** Independent oracle: trim, collapse whitespace runs, lower-case. */
function fold(text: string): string {
  return text.trim().split(/\s+/).join(" ").toLowerCase();
}

/** Highest-priority reason (id > name > alias > marking) for a folded query, or null. */
function oracleReason(card: IGORPartCard, folded: string): MatchReason | null {
  if (fold(card.id) === folded) return "id";
  if (fold(card.identity.name) === folded) return "name";
  for (const alias of card.identity.aliases) if (fold(alias) === folded) return "alias";
  for (const marking of card.identity.markings) if (fold(marking.text) === folded) return "marking";
  return null;
}

/** Every text of the card that a user could type, with where it came from. */
function sourceTexts(card: IGORPartCard): { source: Source; text: string }[] {
  return [
    { source: "id", text: card.id },
    { source: "name", text: card.identity.name },
    ...card.identity.aliases.map((text) => ({ source: "alias" as const, text })),
    ...card.identity.markings.map((marking) => ({ source: "marking" as const, text: marking.text })),
  ];
}

/**
 * Re-case each character up or down. A character is left alone when upper-casing it
 * and then folding back would not give its own lower-case form (for example µ, which
 * becomes Greek capital mu): that rewrite is not a letter-case change of the same text.
 */
function recase(text: string, bits: readonly boolean[]): string {
  return Array.from(text)
    .map((char, index) => {
      const lower = char.toLowerCase();
      const upper = char.toUpperCase();
      if (upper.toLowerCase() !== lower) return char;
      return bits[index % bits.length] ? upper : lower;
    })
    .join("");
}

const arbPad = fc.string({ unit: fc.constantFrom(" ", "\t", "\n"), maxLength: 4 });

/** Makes one reason's text also appear under a lower-priority reason, so priority matters. */
function withOverlap(card: IGORPartCard, overlap: number): IGORPartCard {
  const copy = structuredClone(card);
  if (overlap === 1) copy.identity.aliases.push(copy.identity.name);
  if (overlap === 2) copy.identity.markings.push({ text: copy.id, where: "chip" });
  if (overlap === 3) {
    copy.identity.aliases.push(copy.id);
    copy.identity.markings.push({ text: copy.identity.name, where: "label" });
  }
  if (overlap === 4 && copy.identity.aliases[0] !== undefined) {
    copy.identity.markings.push({ text: copy.identity.aliases[0], where: "body" });
  }
  return copy;
}

function buildLibrary(cards: readonly IGORPartCard[]): Library {
  return {
    partCards: new Map(cards.map((card) => [card.id, { fileName: `${card.id}.json`, card }])),
    boardProfiles: new Map(),
    recipes: new Map(),
    duplicates: [],
  };
}

const arbScenario = fc
  .tuple(
    fc.uniqueArray(fc.tuple(arbCard(), fc.integer({ min: 0, max: 4 })), {
      minLength: 1,
      maxLength: 3,
      selector: ([card]) => card.id,
    }),
    fc.nat(),
    fc.nat(),
    fc.array(fc.boolean(), { minLength: 24, maxLength: 24 }),
    arbPad,
    arbPad,
    fc.boolean(),
  )
  .map(([entries, ownerPick, textPick, bits, lead, trail, recaseIt]) => {
    const cards = entries.map(([card, overlap]) => withOverlap(card, overlap));
    const owner = cards[ownerPick % cards.length] as IGORPartCard;
    const texts = sourceTexts(owner);
    const picked = texts[textPick % texts.length] as { source: Source; text: string };
    return { cards, owner, picked, bits, lead, trail, recaseIt };
  });

describe("Lookup by id, alias or marking", () => {
  // Feature: parts-and-schemas, Property 7: Lookup by id, alias or marking finds the right card, every time, in every letter case
  // **Validates: Requirements 5.1, 5.2, 5.3, 5.6, 5.9**
  it("finds the owning card with the highest-priority reason for any recased, padded query", () => {
    fc.assert(
      fc.property(arbScenario, ({ cards, owner, picked, bits, lead, trail, recaseIt }) => {
        const library = buildLibrary(cards);
        const body = recaseIt ? recase(picked.text, bits) : picked.text;
        const query = `${lead}${body}${trail}`;

        const results = findByText(library, query);
        const folded = fold(query);

        // The owner is found, once, with the reason the oracle gives (never lower than its source).
        const own = results.filter((match) => match.card.id === owner.id);
        expect(own).toHaveLength(1);
        const expected = oracleReason(owner, folded);
        expect(expected).not.toBeNull();
        expect(own[0]?.reason).toBe(expected);
        expect(SOURCES.indexOf(expected as Source)).toBeLessThanOrEqual(SOURCES.indexOf(picked.source));
        expect(own[0]?.card).toBe(owner);
        expect(own[0]?.fileName).toBe(`${owner.id}.json`);

        // Every card is reported exactly when the oracle says it matches, with the oracle's reason.
        const expectedAll = cards
          .map((card) => ({ id: card.id, reason: oracleReason(card, folded) }))
          .filter((entry) => entry.reason !== null);
        const actualAll = results.map((match) => ({ id: match.card.id, reason: match.reason }));
        expect([...actualAll].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
          [...expectedAll].sort((a, b) => a.id.localeCompare(b.id)),
        );

        // findById (Requirement 5.1): the exact id returns that card with reason id.
        for (const card of cards) {
          const match = findById(library, card.id);
          expect(match).not.toBeNull();
          expect(match?.card).toBe(card);
          expect(match?.reason).toBe("id");
          expect(match?.fileName).toBe(`${card.id}.json`);
        }
      }),
      fcParams(),
    );
  });
});
