import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { HandCheck, Trust } from "../../src/parts/generated/part-card";
import { unverifiedHandChecksOpen } from "../../src/parts/integrity/trust-checks";
import type { Library } from "../../src/parts/load/library";
import { arbBoard, arbCard, arbRecipe } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

type ResultKind = "missing" | "null" | "empty" | "blank" | "text";

interface HandCheckMutation {
  done: boolean;
  result: ResultKind;
}

const arbMutations: fc.Arbitrary<HandCheckMutation[]> = fc.array(
  fc.record({
    done: fc.boolean(),
    result: fc.constantFrom<ResultKind>("missing", "null", "empty", "blank", "text"),
  }),
  { minLength: 3, maxLength: 3 },
);

/** Sets done and result on every hand check, cycling through the mutations. */
function mutateTrust(trust: Trust, mutations: readonly HandCheckMutation[]): Trust {
  const hand_checks = trust.hand_checks.map((check, i): HandCheck => {
    const m = mutations[i % mutations.length];
    const { result: _drop, ...rest } = check;
    void _drop;
    const base: HandCheck = { ...rest, done: m.done };
    switch (m.result) {
      case "missing":
        return base;
      case "null":
        return { ...base, result: null };
      case "empty":
        return { ...base, result: "" };
      case "blank":
        return { ...base, result: " \t\n " };
      case "text":
        return { ...base, result: "measured 3.3 V" };
    }
  });
  return { ...trust, hand_checks };
}

const arbScenario = fc.record({
  card: arbCard(),
  board: arbBoard(),
  recipe: arbRecipe(),
  cardMuts: arbMutations,
  boardMuts: arbMutations,
  recipeMuts: arbMutations,
});

describe("Property 22: unverified hand checks open", () => {
  // Feature: parts-and-schemas, Property 22: unverified-hand-checks-open warns exactly when a done check lacks a result
  // **Validates: Requirements 10.6, 10.11**
  it("warns once per done hand check without a result, at its path, and never otherwise", () => {
    fc.assert(
      fc.property(arbScenario, (s) => {
        const card = { ...s.card, trust: mutateTrust(s.card.trust, s.cardMuts) };
        const board = { ...s.board, trust: mutateTrust(s.board.trust, s.boardMuts) };
        const recipe = { ...s.recipe, trust: mutateTrust(s.recipe.trust, s.recipeMuts) };

        const library: Library = {
          partCards: new Map([[card.id, { fileName: "card.json", card }]]),
          boardProfiles: new Map([[board.id, { fileName: "board.json", board }]]),
          recipes: new Map([[recipe.id, { fileName: "recipe.json", recipe }]]),
          duplicates: [],
        };

        // Oracle: a plain filter over each document's hand checks.
        const expected: string[] = [];
        const docs = [
          { file: "card.json", trust: card.trust },
          { file: "board.json", trust: board.trust },
          { file: "recipe.json", trust: recipe.trust },
        ];
        for (const { file, trust } of docs) {
          trust.hand_checks.forEach((check, i) => {
            const hasResult = typeof check.result === "string" && check.result.trim() !== "";
            if (check.done === true && !hasResult) {
              expected.push(`${file}|/trust/hand_checks/${i}`);
            }
          });
        }

        const issues = unverifiedHandChecksOpen.run(library);
        for (const issue of issues) {
          expect(issue.severity).toBe("warning");
          expect(issue.check).toBe("unverified-hand-checks-open");
        }
        const actual = issues.map((issue) => `${issue.file}|${issue.path}`);
        expect([...actual].sort()).toEqual([...expected].sort());
      }),
      fcParams(),
    );
  });
});
