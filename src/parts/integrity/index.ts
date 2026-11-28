/**
 * Integrity checks that schemas cannot express. Each check is a named function
 * registered in INTEGRITY_CHECKS; the loader only calls runIntegrityChecks.
 */
import type { Library } from "../load/library";
import { sortIntegrityIssues } from "../schema/issues";
import type { IntegrityIssue } from "../schema/issues";
import { BOARD_CHECKS } from "./board-checks";
import { CARD_CHECKS } from "./card-checks";
import { TRUST_CHECKS } from "./trust-checks";

export interface IntegrityCheck {
  /** Check name reported in IntegrityIssue.check. */
  name: string;
  run: (library: Library) => IntegrityIssue[];
}

/** Registry of all checks: card and recipe, board, then trust checks. */
export const INTEGRITY_CHECKS: readonly IntegrityCheck[] = [
  ...CARD_CHECKS,
  ...BOARD_CHECKS,
  ...TRUST_CHECKS,
];

/** Names of every registered check, in registration order. */
export const INTEGRITY_CHECK_NAMES: readonly string[] = INTEGRITY_CHECKS.map(
  (check) => check.name,
);

/** Runs every registered check and returns the issues in sorted order. */
export function runIntegrityChecks(library: Library): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  for (const check of INTEGRITY_CHECKS) {
    issues.push(...check.run(library));
  }
  return sortIntegrityIssues(issues);
}
