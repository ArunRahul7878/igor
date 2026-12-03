/**
 * Merged_Library builder (spec own-parts, Requirement 8).
 * Pure, deterministic: returns a new Library combining `base` with schema-valid
 * `imported` Own_Cards in My_Parts order. Base ids always win; `base` and its
 * maps are never mutated.
 */
import commonSchema from "../../../data/schemas/common.schema.json";
import partCardSchema from "../../../data/schemas/part-card.schema.json";
import boardProfileSchema from "../../../data/schemas/board-profile.schema.json";
import recipeSchema from "../../../data/schemas/recipe.schema.json";
import igorPlanSchema from "../../../data/schemas/igor-plan.schema.json";
import { createSchemaValidator, runIntegrityChecks, validateDocument } from "../../parts";
import type { IGORPartCard, Library, SchemaValidator } from "../../parts";
import { migrateOwnCard } from "../sketch/card-mapper";

let defaultValidator: SchemaValidator | undefined;

function getDefaultValidator(): SchemaValidator {
  if (defaultValidator === undefined) {
    defaultValidator = createSchemaValidator({
      common: commonSchema,
      partCard: partCardSchema,
      boardProfile: boardProfileSchema,
      recipe: recipeSchema,
      igorPlan: igorPlanSchema,
    });
  }
  return defaultValidator;
}

function isMergeableOwnCard(
  card: IGORPartCard,
  base: Library,
  validator: SchemaValidator,
): boolean {
  if (card === null || typeof card !== "object") return false;
  const fileName = `${card.id}.json`;
  let schemaIssues;
  try {
    schemaIssues = validateDocument(validator, "part-card", fileName, card).issues;
  } catch {
    return false;
  }
  if (schemaIssues.length > 0) return false;
  if (card.trust.level !== "imported" || card.trust.verified !== false) return false;

  // Run the same card integrity checks loadLibrary runs, scoped to this card.
  const singleLib: Library = {
    partCards: new Map([[card.id, { fileName, card }]]),
    boardProfiles: base.boardProfiles,
    recipes: base.recipes,
    duplicates: [],
  };
  const integrityErrors = runIntegrityChecks(singleLib).filter(
    (issue) => issue.severity === "error" && issue.file === fileName,
  );
  return integrityErrors.length === 0;
}

/**
 * Merges `ownCards` onto `base` without mutating `base` or its inner maps.
 * - Built-in ids always win over Own_Cards.
 * - Own_Cards that fail `part-card.schema.json`, integrity checks, or are not
 *   `imported` are left out.
 * - `boardProfiles`, `recipes`, and `duplicates` pass through by reference.
 */
export function mergeLibrary(
  base: Library,
  ownCards: readonly IGORPartCard[],
  validator?: SchemaValidator,
): Library {
  const activeValidator = validator ?? getDefaultValidator();
  const partCards = new Map(base.partCards);

  for (const rawCard of ownCards) {
    if (rawCard === null || typeof rawCard !== "object" || typeof rawCard.id !== "string") continue;
    if (partCards.has(rawCard.id)) continue;
    if (!isMergeableOwnCard(rawCard, base, activeValidator)) continue;
    const migrated = migrateOwnCard(rawCard);
    const card =
      migrated !== rawCard && isMergeableOwnCard(migrated, base, activeValidator)
        ? migrated
        : rawCard;
    partCards.set(card.id, { fileName: `${card.id}.json`, card });
  }

  return {
    partCards,
    boardProfiles: base.boardProfiles,
    recipes: base.recipes,
    duplicates: base.duplicates,
  };
}
