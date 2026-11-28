import fc from "fast-check";
import type { IGORBoardProfile } from "../../../src/parts/generated/board-profile";
import type { IGORPartCard } from "../../../src/parts/generated/part-card";
import type { IGORRecipe } from "../../../src/parts/generated/recipe";
import type { DuplicateId, Library } from "../../../src/parts/load/library";
import { arbBoard } from "./board";
import { arbCard } from "./card";
import { arbRecipe } from "./recipe";

/**
 * One card, one board and one recipe that agree with each other, plus the file
 * names and dropped duplicates a Library is built from. A fixture with no
 * mutation applied passes every card and board integrity check.
 */
export interface Fixture {
  card: IGORPartCard;
  board: IGORBoardProfile;
  recipe: IGORRecipe;
  cardFile: string;
  boardFile: string;
  recipeFile: string;
  duplicates: DuplicateId[];
}

/**
 * Makes the cross references of three independently generated documents valid:
 * the card names the recipe, the recipe targets the card (and its first variant),
 * lookalikes carry no part reference, and the file names equal the ids.
 */
export function normalizeFixture(
  card: IGORPartCard,
  board: IGORBoardProfile,
  recipe: IGORRecipe,
): Fixture {
  const fixedCard = structuredClone(card);
  const fixedRecipe = structuredClone(recipe);
  fixedCard.recipes = [fixedRecipe.id];
  for (const variant of fixedCard.variants ?? []) delete variant.recipes;
  for (const lookalike of fixedCard.identity.lookalikes ?? []) delete lookalike.part;
  fixedRecipe.applies_to.parts = [fixedCard.id];
  const firstVariant = fixedCard.variants?.[0];
  if (firstVariant === undefined) delete fixedRecipe.applies_to.variants;
  else fixedRecipe.applies_to.variants = [firstVariant.id];
  return {
    card: fixedCard,
    board: structuredClone(board),
    recipe: fixedRecipe,
    cardFile: `${fixedCard.id}.json`,
    boardFile: `${board.id}.json`,
    recipeFile: `${fixedRecipe.id}.json`,
    duplicates: [],
  };
}

export function arbFixture(): fc.Arbitrary<Fixture> {
  return fc
    .tuple(arbCard(), arbBoard(), arbRecipe())
    .map(([card, board, recipe]) => normalizeFixture(card, board, recipe));
}

/** Builds the in-memory Library for a fixture (no schema validation). */
export function buildLibrary(fixture: Fixture): Library {
  return {
    partCards: new Map([[fixture.card.id, { fileName: fixture.cardFile, card: fixture.card }]]),
    boardProfiles: new Map([
      [fixture.board.id, { fileName: fixture.boardFile, board: fixture.board }],
    ]),
    recipes: new Map([
      [fixture.recipe.id, { fileName: fixture.recipeFile, recipe: fixture.recipe }],
    ]),
    duplicates: fixture.duplicates,
  };
}
