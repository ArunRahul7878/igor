/** The in-memory Library: schema-valid documents indexed by id. */
import type { IGORBoardProfile } from "../generated/board-profile";
import type { IGORPartCard } from "../generated/part-card";
import type { IGORRecipe } from "../generated/recipe";

export type LibraryDocKind = "part-card" | "board-profile" | "recipe";

/** A schema-valid document that was not indexed because an earlier file already holds its id. */
export interface DuplicateId {
  file: string;
  id: string;
  kind: LibraryDocKind;
}

export interface Library {
  partCards: ReadonlyMap<string, { fileName: string; card: IGORPartCard }>;
  boardProfiles: ReadonlyMap<string, { fileName: string; board: IGORBoardProfile }>;
  recipes: ReadonlyMap<string, { fileName: string; recipe: IGORRecipe }>;
  /** Dropped duplicate-id documents, sorted by kind, id, file. Lets `ids-unique` see them. */
  duplicates: readonly DuplicateId[];
}
