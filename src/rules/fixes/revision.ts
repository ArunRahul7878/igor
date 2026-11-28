/**
 * Revision stamping (Requirements 17.10, 17.11). Pure.
 */
import type { IGORPlan } from "../../parts";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The letter after `rev`. After `Z` the schema allows no further letter, so `Z` stays. */
export function nextRevisionLetter(rev: string): string {
  const i = LETTERS.indexOf(rev);
  if (i < 0) return "A";
  return LETTERS[Math.min(i + 1, LETTERS.length - 1)];
}

/**
 * Returns a copy of the plan with its revision set: no revision gives `A` with
 * `based_on` null; otherwise the next letter based on the previous one.
 * `changes` holds one entry per applied fix.
 */
export function stampRevision(plan: IGORPlan, changes: string[]): IGORPlan {
  const out = structuredClone(plan);
  const previous = plan.revision?.rev;
  out.revision =
    previous === undefined
      ? { rev: "A", based_on: null, changes: [...changes] }
      : { rev: nextRevisionLetter(previous), based_on: previous, changes: [...changes] };
  return out;
}
