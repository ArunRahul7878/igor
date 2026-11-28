import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { findByText } from "../../src/parts/find/part-finder";
import type { IGORPartCard } from "../../src/parts/generated/part-card";
import type { Library } from "../../src/parts/load/library";
import { arbCard } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

type Mode = "none" | "decoy" | "name" | "alias" | "marking" | "name+alias" | "alias+marking";

const TOKENS = ["bme280", "part-0", "dual chip", "x1", "ünï code", "sensor v2"] as const;

/** Same token, random letter case, random padding and random whitespace runs between words. */
function arbSpelling(token: string): fc.Arbitrary<string> {
  return fc
    .tuple(
      fc.array(fc.boolean(), { minLength: token.length, maxLength: token.length }),
      fc.constantFrom("", " ", "  ", "\t"),
      fc.constantFrom("", " ", "\n"),
      fc.constantFrom(" ", "  ", "\t"),
    )
    .map(([upper, lead, trail, gap]) => {
      const cased = [...token].map((ch, i) => (upper[i] ? ch.toUpperCase() : ch)).join("");
      return `${lead}${cased.split(" ").join(gap)}${trail}`;
    });
}

interface Scenario {
  cards: IGORPartCard[];
  query: string;
  orders: number[][];
}

const arbMode = fc.constantFrom<Mode>(
  "none", "decoy", "name", "alias", "marking", "name+alias", "alias+marking",
);

const arbScenario: fc.Arbitrary<Scenario> = fc
  .tuple(fc.constantFrom(...TOKENS), fc.integer({ min: 2, max: 4 }))
  .chain(([token, count]) =>
    fc.record({
      base: fc.array(arbCard(), { minLength: count, maxLength: count }),
      modes: fc.array(arbMode, { minLength: count, maxLength: count }),
      spellings: fc.array(arbSpelling(token), { minLength: count, maxLength: count }),
      query: arbSpelling(token),
      orders: fc.array(
        fc.shuffledSubarray([...Array(count).keys()], { minLength: count, maxLength: count }),
        { minLength: 2, maxLength: 3 },
      ),
    }).map(({ base, modes, spellings, query, orders }): Scenario => {
      const cards = base.map((card, i): IGORPartCard => {
        const copy = structuredClone(card);
        copy.id = `part-${i}`;
        const text = spellings[i] ?? token;
        const mode = modes[i] ?? "none";
        if (mode === "decoy") copy.identity.aliases.push(`${token}x`);
        if (mode.includes("name")) copy.identity.name = text;
        if (mode.includes("alias")) copy.identity.aliases.push(text);
        if (mode.includes("marking")) copy.identity.markings.push({ text, where: "chip" });
        return copy;
      });
      return { cards, query, orders };
    }),
  );

function libraryOf(cards: readonly IGORPartCard[]): Library {
  const partCards = new Map<string, { fileName: string; card: IGORPartCard }>();
  for (const card of cards) partCards.set(card.id, { fileName: `${card.id}.json`, card });
  return { partCards, boardProfiles: new Map(), recipes: new Map(), duplicates: [] };
}

/** Independent normalisation: split on whitespace runs, rejoin with one space, lower-case. */
function fold(text: string): string {
  return text.split(/\s+/).filter((word) => word !== "").join(" ").toLowerCase();
}

function oracle(cards: readonly IGORPartCard[], query: string): { id: string; reason: string }[] {
  const q = fold(query);
  const out: { id: string; reason: string }[] = [];
  for (const card of cards) {
    let reason: string | null = null;
    if (fold(card.id) === q) reason = "id";
    else if (fold(card.identity.name) === q) reason = "name";
    else if (card.identity.aliases.some((a) => fold(a) === q)) reason = "alias";
    else if (card.identity.markings.some((m) => fold(m.text) === q)) reason = "marking";
    if (reason !== null) out.push({ id: card.id, reason });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

describe("Part finder multiple matches", () => {
  // Feature: parts-and-schemas, Property 8: Multiple matches are complete, ordered, and deterministic
  // **Validates: Requirements 5.4, 5.7**
  it("returns exactly the predicted cards, sorted by id, once each, in any insertion order", () => {
    fc.assert(
      fc.property(arbScenario, ({ cards, query, orders }) => {
        const expected = oracle(cards, query);
        const baseline = findByText(libraryOf(cards), query);
        expect(baseline.map((m) => ({ id: m.card.id, reason: m.reason }))).toEqual(expected);
        for (const match of baseline) {
          expect(match.fileName).toBe(`${match.card.id}.json`);
        }
        expect(new Set(baseline.map((m) => m.card.id)).size).toBe(baseline.length);

        const library = libraryOf(cards);
        expect(findByText(library, query)).toEqual(baseline);
        for (const order of orders) {
          const shuffled = libraryOf(order.map((i) => cards[i] as IGORPartCard));
          expect(findByText(shuffled, query)).toEqual(baseline);
        }
      }),
      fcParams(),
    );
  });
});
