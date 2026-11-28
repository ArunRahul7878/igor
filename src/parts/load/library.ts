/** The in-memory Library: schema-valid documents indexed by id. */
import type { IGORBoardProfile } from "../generated/board-profile";
import type { IGORPartCard } from "../generated/part-card";
import type { IGORRecipe } from "../generated/recipe";

export interface Library {
  partCards: ReadonlyMap<string, { fileName: string; card: IGORPartCard }>;
  boardProfiles: ReadonlyMap<string, { fileName: string; board: IGORBoardProfile }>;
  recipes: ReadonlyMap<string, { fileName: string; recipe: IGORRecipe }>;
}
