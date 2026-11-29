/**
 * `validate_part_card` (spec connect, Requirement 7). Schema and integrity issues for a
 * draft card. Never returns a card, never stores the draft, and never marks the draft
 * trusted: it is always listed in `unverified`. The checks run on a throwaway copy of
 * the library; if the real library changes during the call, the call aborts with an
 * error result. Pure.
 */
import { runIntegrityChecks, validateDocument } from "../../parts";
import type { IGORBoardProfile, Library } from "../../parts";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope, UnverifiedEntry } from "../envelope";
import { errorResult, schemaErrorResult } from "../results";
import type { ErrorResult, SchemaErrorResult } from "../results";
import { validateInput } from "../validate-input";
import { ruleContext } from "./rule-context";

export interface CardIssue {
  path: string;
  code: string;
  message: string;
}
export interface ValidateCardOutput {
  passed: boolean;
  schema_issues: CardIssue[];
  integrity_issues: Array<CardIssue & { severity: "error" | "warning" }>;
}

/** The stable code for a draft that says it is verified. */
export const DRAFT_CLAIMS_VERIFIED = "DRAFT_CLAIMS_VERIFIED";

function snapshot(lib: Library): string {
  return JSON.stringify([[...lib.partCards], [...lib.boardProfiles], [...lib.recipes], lib.duplicates]);
}

function claimsVerified(card: unknown): boolean {
  if (typeof card !== "object" || card === null) return false;
  const trust = (card as { trust?: unknown }).trust;
  if (typeof trust !== "object" || trust === null) return false;
  const t = trust as { verified?: unknown; level?: unknown };
  return t.verified === true || t.level === "verified";
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function validatePartCardTool(
  input: unknown,
  lib: Library,
  _profile: IGORBoardProfile,
  ctx: ConnectContext,
): ResultEnvelope<ValidateCardOutput | SchemaErrorResult | ErrorResult> {
  const checked = validateInput("validate_part_card", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const { card } = checked.value as { card: unknown };

  const before = snapshot(lib);
  const schema = validateDocument(ruleContext(lib).validator, "part-card", "draft.json", card).issues;
  const schemaIssues: CardIssue[] = schema.map((i) => ({ path: i.path, code: i.keyword, message: i.message }));
  if (claimsVerified(card)) {
    schemaIssues.push({
      path: "/trust",
      code: DRAFT_CLAIMS_VERIFIED,
      message: "A draft card cannot claim to be verified. Only a person who checks it against the datasheet can do that, outside this tool.",
    });
  }

  let integrity: ValidateCardOutput["integrity_issues"] = [];
  if (schema.length === 0) {
    const draft = card as { id: string };
    const fileName = `${draft.id}.json`;
    const copy: Library = {
      ...lib,
      partCards: new Map(lib.partCards).set(draft.id, { fileName, card: card as never }),
    };
    integrity = runIntegrityChecks(copy)
      .filter((i) => i.file === fileName)
      .map((i) => ({ path: i.path, code: i.check, message: i.message, severity: i.severity }));
  }

  if (snapshot(lib) !== before) {
    return errorResult(ctx, "The call was aborted because the part library changed while the draft was checked.");
  }

  schemaIssues.sort((a, b) => compareText(a.path, b.path) || compareText(a.code, b.code) || compareText(a.message, b.message));
  integrity.sort((a, b) => compareText(a.path, b.path) || compareText(a.code, b.code) || compareText(a.message, b.message));
  const id =
    typeof card === "object" && card !== null && typeof (card as { id?: unknown }).id === "string"
      ? (card as { id: string }).id
      : "(draft without an id)";
  const unverified: UnverifiedEntry[] = [
    { id, fact: "This is a draft card supplied by the caller. No person has verified it, whatever the checks say." },
  ];
  return envelope(ctx, unverified, {
    passed: schemaIssues.length === 0 && !integrity.some((i) => i.severity === "error"),
    schema_issues: schemaIssues,
    integrity_issues: integrity,
  });
}
