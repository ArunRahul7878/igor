/**
 * Recipe example tests (Requirement 14.13).
 *
 * Each `tests` entry runs through the same action code as a real check
 * (`applyActions`), with facts from the test's `given` map. There is no
 * resolved plan in a test, so fixes are not built; problems, gates and
 * components are. The board is `given["board.id"]` or the first in the library.
 * Pure: no I/O, no clock, no randomness.
 */
import type { IGORBoardProfile, IGORRecipe, Library } from "../../parts";
import type { RecipeTestFailure } from "../types";
import { applyActions, newSharedState, paramDefaults, recipeApplies } from "./actions";
import { evaluateCondition, unknownFactProblem } from "./condition";
import { createGivenFactView } from "./facts";

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function pickBoard(library: Library, given: { [fact: string]: unknown }): IGORBoardProfile | null {
  const id = given["board.id"];
  if (typeof id === "string") return library.boardProfiles.get(id)?.board ?? null;
  const first = library.boardProfiles.values().next();
  return first.done === true ? null : first.value.board;
}

interface Outcome {
  fires: boolean;
  codes: string[];
  components: number;
  gates: number;
}

function runOne(recipe: IGORRecipe, given: { [fact: string]: unknown }, library: Library): Outcome {
  const facts = createGivenFactView(given, paramDefaults(recipe));
  const variant = typeof given["part.variant"] === "string" ? given["part.variant"] : null;
  const applies = recipeApplies(recipe, recipe.applies_to.parts[0], variant);
  const condition = evaluateCondition(recipe.when, facts);
  if (!applies || !condition.holds) return { fires: false, codes: [], components: 0, gates: 0 };
  const codes: string[] = [];
  if (condition.unresolved.length > 0) {
    codes.push(unknownFactProblem(recipe.id, "part", condition.unresolved).code);
  }
  const effects = applyActions({
    recipe,
    ref: "U1",
    facts,
    answered: (name) => given[`param.${name}`],
    board: pickBoard(library, given),
    library,
    env: null,
    shared: newSharedState(),
  });
  codes.push(...effects.problems.map((p) => p.code));
  return {
    fires: true,
    codes: [...new Set(codes)].sort(compareText),
    components: effects.addedComponents.length,
    gates: effects.gates.length,
  };
}

/** Runs every recipe's `tests`. Returns one failure per mismatch, sorted. */
export function runRecipeTests(library: Library): RecipeTestFailure[] {
  const failures: RecipeTestFailure[] = [];
  for (const { recipe } of library.recipes.values()) {
    for (const test of recipe.tests) {
      const fail = (message: string): void => {
        failures.push({ recipe: recipe.id, test: test.name, message });
      };
      const given = test.given as { [fact: string]: unknown };
      let outcome: Outcome;
      try {
        outcome = runOne(recipe, given, library);
      } catch (error) {
        fail(`The test threw: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      const want = test.expect;
      if (want.fires !== undefined && want.fires !== outcome.fires) {
        fail(`Expected fires=${String(want.fires)} but got ${String(outcome.fires)}.`);
      }
      if (want.problem_codes !== undefined) {
        const expected = [...new Set(want.problem_codes)].sort(compareText);
        if (expected.join(",") !== outcome.codes.join(",")) {
          fail(`Expected problem codes [${expected.join(", ")}] but got [${outcome.codes.join(", ")}].`);
        }
      }
      if (want.adds_components !== undefined && want.adds_components !== outcome.components) {
        fail(`Expected ${String(want.adds_components)} added components but got ${String(outcome.components)}.`);
      }
      if (want.adds_gates !== undefined && want.adds_gates !== outcome.gates) {
        fail(`Expected ${String(want.adds_gates)} added gates but got ${String(outcome.gates)}.`);
      }
    }
  }
  return failures.sort(
    (a, b) => compareText(a.recipe, b.recipe) || compareText(a.test, b.test) || compareText(a.message, b.message),
  );
}
