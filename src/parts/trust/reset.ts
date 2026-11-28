/**
 * The only trust-changing export of the parts module. It moves a document away
 * from verified and never towards it (Requirements 10.8, 10.10).
 */
import type { Trust } from "../generated/part-card";

/**
 * Returns a copy of the document with trust level "imported", unverified, no
 * verifier and no date. Hand checks whose `affects` names an edited field are
 * reopened. The input is not changed.
 */
export function resetToUnverified<T extends { trust: Trust }>(
  doc: T,
  editedFields: readonly string[],
): T {
  const edited = new Set(editedFields);
  const handChecks = doc.trust.hand_checks.map((check) =>
    (check.affects ?? []).some((field) => edited.has(field))
      ? { ...check, done: false }
      : { ...check },
  );
  return {
    ...doc,
    trust: {
      ...doc.trust,
      level: "imported",
      verified: false,
      verified_by: null,
      verified_on: null,
      hand_checks: handChecks,
    },
  };
}
