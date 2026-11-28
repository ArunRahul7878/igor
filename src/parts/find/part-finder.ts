/** Part_Finder: look up Part_Cards in a Library by id or by name, alias and marking text. */
import type { IGORPartCard } from "../generated/part-card";
import type { Library } from "../load/library";

export type MatchReason = "id" | "name" | "alias" | "marking";

export interface PartMatch {
  card: IGORPartCard;
  fileName: string;
  reason: MatchReason;
}

/** Trim, collapse internal whitespace and case-fold. */
function normalize(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The part with exactly this id (no normalisation), or null. */
export function findById(library: Library, id: string): PartMatch | null {
  const entry = library.partCards.get(id);
  if (entry === undefined) return null;
  return { card: entry.card, fileName: entry.fileName, reason: "id" };
}

function reasonFor(card: IGORPartCard, query: string): MatchReason | null {
  if (normalize(card.id) === query) return "id";
  if (normalize(card.identity.name) === query) return "name";
  if (card.identity.aliases.some((a) => normalize(a) === query)) return "alias";
  if (card.identity.markings.some((m) => normalize(m.text) === query)) return "marking";
  return null;
}

/** Every part whose id, name, alias or marking equals the normalised query, sorted by id. */
export function findByText(library: Library, query: string): PartMatch[] {
  if (typeof query !== "string") return [];
  const q = normalize(query);
  if (q === "") return [];
  const matches: PartMatch[] = [];
  for (const { card, fileName } of library.partCards.values()) {
    const reason = reasonFor(card, q);
    if (reason !== null) matches.push({ card, fileName, reason });
  }
  return matches.sort((a, b) => compareIds(a.card.id, b.card.id));
}
