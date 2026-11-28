/**
 * Integrity checks that schemas cannot express. Each check is a named function
 * registered in INTEGRITY_CHECKS; later tasks add checks here and nothing else
 * in the loader changes.
 */
import type { Library } from "../load/library";
import { sortIntegrityIssues } from "../schema/issues";
import type { IntegrityIssue } from "../schema/issues";

export interface IntegrityCheck {
  /** Check name reported in IntegrityIssue.check. */
  name: string;
  run: (library: Library) => IntegrityIssue[];
}

/** Registry of all checks. Empty until the check tasks add theirs. */
export const INTEGRITY_CHECKS: readonly IntegrityCheck[] = [];

/** Runs every registered check and returns the issues in sorted order. */
export function runIntegrityChecks(library: Library): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  for (const check of INTEGRITY_CHECKS) {
    issues.push(...check.run(library));
  }
  return sortIntegrityIssues(issues);
}
