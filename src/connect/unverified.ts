/**
 * Unverified-entry helpers (spec connect, Requirement 2.4 to 2.6, 2.9). A card is
 * trusted only when its trust level is "verified" and its `verified` flag is true.
 * Nothing here writes a trust field. Pure.
 */
import type { IGORBoardProfile, IGORPartCard, IGORPlan, Library } from "../parts";
import { sortUnverified } from "./envelope";
import type { UnverifiedEntry } from "./envelope";

/** Structural equality of two JSON values. Key order does not matter, array order does. */
export function deepEqualJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") {
    return typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => deepEqualJson(x, b[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every(
    (k) =>
      Object.prototype.hasOwnProperty.call(b, k) &&
      deepEqualJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

/** True when the card carries the verified level and flag. Reads only. */
export function isVerifiedCard(card: unknown): boolean {
  if (typeof card !== "object" || card === null) return false;
  const trust = (card as { trust?: unknown }).trust;
  if (typeof trust !== "object" || trust === null) return false;
  const t = trust as { level?: unknown; verified?: unknown };
  return t.level === "verified" && t.verified === true;
}

function levelOf(card: unknown): string {
  const trust = typeof card === "object" && card !== null ? (card as { trust?: unknown }).trust : undefined;
  const level = typeof trust === "object" && trust !== null ? (trust as { level?: unknown }).level : undefined;
  return typeof level === "string" ? level : "unknown";
}

/** The plain-words fact for a library card that is not verified. */
function factForCard(card: IGORPartCard): string {
  const level = levelOf(card);
  if (level === "community-tested") {
    return `Card "${card.id}" was tested by builders but no person has verified it against the datasheet. Its pin and voltage facts may be wrong.`;
  }
  return `Card "${card.id}" is imported data (${level}). No person has verified its pin and voltage facts against the datasheet.`;
}

/** Entry for a board profile, which carries the same trust block as a card. Empty when it is verified. */
export function unverifiedForBoard(board: IGORBoardProfile): UnverifiedEntry[] {
  if (isVerifiedCard(board)) return [];
  return [
    {
      id: board.id,
      fact: `Board profile "${board.id}" (${levelOf(board)}) has not been verified by a person against the board and its datasheet.`,
    },
  ];
}

/** One entry per distinct card id in `ids` that is in the library and not verified. Unknown ids are skipped. */
export function unverifiedForCards(lib: Library, ids: readonly string[]): UnverifiedEntry[] {
  const out: UnverifiedEntry[] = [];
  for (const id of [...new Set(ids)]) {
    const entry = lib.partCards.get(id);
    if (entry === undefined || isVerifiedCard(entry.card)) continue;
    out.push({ id, fact: factForCard(entry.card) });
  }
  return sortUnverified(out);
}

/** One entry per plan part whose card is in the library and not verified, named by plan ref. */
export function unverifiedForPlan(lib: Library, plan: IGORPlan): UnverifiedEntry[] {
  const out: UnverifiedEntry[] = [];
  const parts = Array.isArray(plan?.parts) ? plan.parts : [];
  for (const p of parts) {
    if (typeof p !== "object" || p === null || p.part === "unknown") continue;
    const entry = lib.partCards.get(p.part);
    if (entry === undefined || isVerifiedCard(entry.card)) continue;
    out.push({
      ref: p.ref,
      fact: `Part ${p.ref} uses card "${p.part}", which no person has verified against the datasheet (${levelOf(entry.card)}).`,
    });
  }
  return sortUnverified(out);
}

/**
 * Entry for a card supplied in a tool input. The card is listed unless a card with
 * the same id in the library is verified and the input is deep-equal to it
 * (Requirement 2.6).
 */
export function unverifiedForInput(lib: Library, card: unknown): UnverifiedEntry[] {
  const id =
    typeof card === "object" && card !== null && typeof (card as { id?: unknown }).id === "string"
      ? (card as { id: string }).id
      : null;
  if (id !== null) {
    const stored = lib.partCards.get(id);
    if (stored !== undefined && isVerifiedCard(stored.card) && deepEqualJson(stored.card, card)) return [];
  }
  return [
    {
      ...(id !== null ? { id } : { id: "(draft without an id)" }),
      fact: "This is a draft card supplied by the caller. No person has verified it, whatever the checks say.",
    },
  ];
}
