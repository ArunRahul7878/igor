import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { findById, findByText } from "../../src/parts/find/part-finder";
import type { IGORPartCard } from "../../src/parts/generated/part-card";
import type { Library } from "../../src/parts/load/library";
import { arbCard } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

/** Every code point that JavaScript's trim() and \s treat as whitespace. */
const WHITESPACE = [
  "\t", "\n", "\v", "\f", "\r", " ", "\u00a0", "\u1680", "\u2000", "\u2001", "\u2002", "\u2003",
  "\u2004", "\u2005", "\u2006", "\u2007", "\u2008", "\u2009", "\u200a", "\u2028", "\u2029",
  "\u202f", "\u205f", "\u3000", "\ufeff",
];

const arbBlank = fc.array(fc.constantFrom(...WHITESPACE), { maxLength: 12 }).map((chars) => chars.join(""));

/** Small in-memory library with distinct ids and file names. */
const arbLibrary: fc.Arbitrary<Library> = fc.array(arbCard(), { maxLength: 2 }).map((cards) => {
  const partCards = new Map<string, { fileName: string; card: IGORPartCard }>();
  for (const card of cards) {
    if (!partCards.has(card.id)) partCards.set(card.id, { fileName: `${card.id}.json`, card });
  }
  return { partCards, boardProfiles: new Map(), recipes: new Map(), duplicates: [] };
});

/** Naive oracle: lower-case and strip every whitespace run to a single space. */
function fold(text: string): string {
  return text.split(/\s+/).filter((w) => w !== "").join(" ").toLowerCase();
}

function candidates(card: IGORPartCard): string[] {
  return [card.id, card.identity.name, ...card.identity.aliases, ...card.identity.markings.map((m) => m.text)];
}

function matchesAnything(library: Library, query: string): boolean {
  const q = fold(query);
  for (const { card } of library.partCards.values()) {
    if (candidates(card).some((c) => fold(c) === q)) return true;
  }
  return false;
}

/** Odd strings: whitespace padding, control characters, lone surrogates, long and Unicode text. */
const arbOdd = fc.oneof(
  fc.string({ unit: "binary", maxLength: 24 }),
  fc.string({ unit: "grapheme", maxLength: 24 }),
  fc.tuple(arbBlank, fc.string({ maxLength: 12 }), arbBlank).map(([a, b, c]) => a + b + c),
  fc.constantFrom("\ud800", "\udfff", "\u0000", "İ", "ß", "\u200b", "a\u0000b"),
);

const arbUnmatched = fc.tuple(arbLibrary, arbOdd).filter(([library, query]) => !matchesAnything(library, query));

describe("Finder empty and no-match queries", () => {
  // Feature: parts-and-schemas, Property 9: Empty query and no-match both resolve to an empty list without error
  // **Validates: Requirements 5.5, 5.8**
  it("returns [] for empty or whitespace-only queries", () => {
    fc.assert(
      fc.property(arbLibrary, arbBlank, (library, query) => {
        expect(findByText(library, query)).toEqual([]);
      }),
      fcParams(),
    );
  });

  // Feature: parts-and-schemas, Property 9: Empty query and no-match both resolve to an empty list without error
  // **Validates: Requirements 5.5, 5.8**
  it("returns [] for queries that match nothing in the library, and never throws", () => {
    fc.assert(
      fc.property(arbUnmatched, ([library, query]) => {
        expect(findByText(library, query)).toEqual([]);
      }),
      fcParams(),
    );
  });

  // Feature: parts-and-schemas, Property 9: Empty query and no-match both resolve to an empty list without error
  // **Validates: Requirements 5.5**
  it("findById returns null for an id that is not in the library", () => {
    fc.assert(
      fc.property(arbLibrary, arbOdd, (library, id) => {
        fc.pre(!library.partCards.has(id));
        expect(findById(library, id)).toBeNull();
      }),
      fcParams(),
    );
  });
});
