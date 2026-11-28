/**
 * Trust integrity checks (Requirements 10.4, 10.5, 10.6, 10.11). They only read
 * documents and report issues; none of them changes trust data.
 */
import type { Trust } from "../generated/part-card";
import type { Library } from "../load/library";
import type { IntegrityIssue } from "../schema/issues";
import type { IntegrityCheck } from "./index";

interface TrustDocument {
  fileName: string;
  trust: Trust;
}

/** Every trust-bearing document in the library: cards, boards and recipes. */
function trustDocuments(library: Library): TrustDocument[] {
  const docs: TrustDocument[] = [];
  for (const { fileName, card } of library.partCards.values()) {
    docs.push({ fileName, trust: card.trust });
  }
  for (const { fileName, board } of library.boardProfiles.values()) {
    docs.push({ fileName, trust: board.trust });
  }
  for (const { fileName, recipe } of library.recipes.values()) {
    docs.push({ fileName, trust: recipe.trust });
  }
  return docs;
}

function isBlank(text: string | null | undefined): boolean {
  return text === null || text === undefined || text.trim() === "";
}

/** 10.4: every hand check of a verified document has a non-empty result. */
const verifiedHasResults: IntegrityCheck = {
  name: "verified-has-results",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, trust } of trustDocuments(library)) {
      if (!trust.verified) continue;
      trust.hand_checks.forEach((check, index) => {
        if (isBlank(check.result)) {
          issues.push({
            check: "verified-has-results",
            file: fileName,
            path: `/trust/hand_checks/${index}/result`,
            message: `Hand check "${check.id}" of a verified document has no result.`,
            value: check.result ?? null,
            severity: "error",
          });
        }
      });
    }
    return issues;
  },
};

/** 10.5: a verified document has a non-null verified_on. */
const verifiedHasDate: IntegrityCheck = {
  name: "verified-has-date",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, trust } of trustDocuments(library)) {
      if (trust.verified && (trust.verified_on === null || trust.verified_on === undefined)) {
        issues.push({
          check: "verified-has-date",
          file: fileName,
          path: "/trust/verified_on",
          message: "A verified document must have a verified_on date.",
          value: trust.verified_on ?? null,
          severity: "error",
        });
      }
    }
    return issues;
  },
};

/** 10.6, 10.11: on an unverified document, a done hand check without a result is a warning. */
const unverifiedHandChecksOpen: IntegrityCheck = {
  name: "unverified-hand-checks-open",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, trust } of trustDocuments(library)) {
      if (trust.verified) continue;
      trust.hand_checks.forEach((check, index) => {
        if (check.done && isBlank(check.result)) {
          issues.push({
            check: "unverified-hand-checks-open",
            file: fileName,
            path: `/trust/hand_checks/${index}`,
            message: `Hand check "${check.id}" is marked done but has no result.`,
            value: check.result ?? null,
            severity: "warning",
          });
        }
      });
    }
    return issues;
  },
};

export const TRUST_CHECKS: readonly IntegrityCheck[] = [
  verifiedHasResults,
  verifiedHasDate,
  unverifiedHandChecksOpen,
];

export { verifiedHasResults, verifiedHasDate, unverifiedHandChecksOpen };
