/**
 * Parts_Store_Codec (spec own-parts, Requirement 7.2, 7.6, 7.7, 7.11).
 * Pure JSON codec for My_Parts: writes an array of Own_Cards in order and
 * reads it back validating each entry against `part-card.schema.json` and
 * requiring `trust.level === "imported"`. Never throws.
 */
import { validateDocument } from "../../parts";
import type { IGORPartCard, SchemaValidator } from "../../parts";
import { migrateOwnCard } from "../sketch/card-mapper";

export interface MyPartsReadResult {
  cards: IGORPartCard[];
  skipped: number;
  note: string | null;
}

const NOTE_UNREADABLE = "IGOR could not read your saved parts.";

function skippedNote(skipped: number): string | null {
  if (skipped === 0) return null;
  if (skipped === 1) return "IGOR could not read 1 saved part.";
  return `IGOR could not read ${skipped} saved parts.`;
}

function isValidOwnCard(item: unknown, validator: SchemaValidator): item is IGORPartCard {
  if (item === null || typeof item !== "object" || Array.isArray(item)) return false;
  let issues;
  try {
    issues = validateDocument(validator, "part-card", "my-parts.json", item).issues;
  } catch {
    return false;
  }
  if (issues.length > 0) return false;
  const card = item as IGORPartCard;
  return card.trust.level === "imported" && card.trust.verified === false;
}

/** Encodes a list of Own_Cards as JSON array text in input order. */
export function encodeMyParts(cards: readonly IGORPartCard[]): string {
  return JSON.stringify(cards);
}

/**
 * Decodes stored JSON text into schema-valid `imported` Own_Cards in order.
 * Skips invalid or non-imported entries and reports the count in `note`.
 * Returns an empty list with a plain note on invalid JSON. Never throws.
 */
export function decodeMyParts(text: string, validator: SchemaValidator): MyPartsReadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { cards: [], skipped: 0, note: NOTE_UNREADABLE };
  }

  if (!Array.isArray(parsed)) {
    return { cards: [], skipped: 1, note: skippedNote(1) };
  }

  const cards: IGORPartCard[] = [];
  let skipped = 0;
  for (const entry of parsed) {
    if (isValidOwnCard(entry, validator)) {
      const migrated = migrateOwnCard(entry);
      if (isValidOwnCard(migrated, validator)) {
        cards.push(migrated);
      } else {
        cards.push(entry);
      }
    } else {
      skipped += 1;
    }
  }

  return {
    cards,
    skipped,
    note: skippedNote(skipped),
  };
}
