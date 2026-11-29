/**
 * View model for the /check page. Pure: turns a plan and its CheckResult into
 * plain data the page prints. No rule logic here: every finding, count, fix and
 * revision comes from src/rules; this file only picks words and groups things.
 */
import { validateDocument } from "../parts";
import type { IGORPlan, Library, SchemaValidator } from "../parts";
import type { CheckResult, Problem } from "../rules";
import { problemText } from "./problem-text";

export type SeverityWord = "Blocker" | "Warning" | "Note";

export interface FindingCard {
  /** Stable problem code from src/rules. */
  code: string;
  severity: Problem["severity"];
  /** The word shown beside the colour, so colour is never the only signal. */
  severityWord: SeverityWord;
  /** A beginner-friendly title from `problem-text.ts`, or the code in words when it has none. */
  title: string;
  /** One sentence on what could go wrong, or null when the table has no entry. */
  why: string | null;
  /** The message from the check, written for the person at the desk. */
  message: string;
  /** Technical derivation from the check, for a "how IGOR got there" fold. */
  reason: string;
  /** Part refs with the plan's own names, for example `U1 Distance sensor`. */
  parts: string[];
  /** Pins and board points involved, for example `U1.Echo`, `board.D19`. */
  pins: string[];
  /** One-line fix summary, or null when the check offers none. */
  fix: string | null;
}

export interface Verdict {
  blockers: number;
  warnings: number;
  notes: number;
  buildable: boolean;
  /** One line, for example `2 Blockers, 1 Warning, 0 Notes. Not buildable yet.` */
  text: string;
}

export interface CheckView {
  title: string;
  verdict: Verdict;
  /** One calm line, set when any card used by the plan is unverified. */
  unverifiedBanner: string | null;
  /** Ids of the unverified cards, for a fold under the banner. */
  unverifiedParts: string[];
  cards: FindingCard[];
  /** True when at least one finding carries a fix. */
  hasFixes: boolean;
}

export interface RevisionView {
  rev: string;
  changes: string[];
  before: Verdict;
  after: CheckView;
}

const SEVERITY_WORD: Record<Problem["severity"], SeverityWord> = {
  blocker: "Blocker",
  warning: "Warning",
  info: "Note",
};

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** `LEVEL_5V_ON_3V3` becomes `Level 5V on 3V3`. */
export function codeToTitle(code: string): string {
  const words = code.toLowerCase().split("_").filter((w) => w.length > 0);
  return words
    .map((w, i) => {
      if (/\d/.test(w)) return w.toUpperCase();
      return i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w;
    })
    .join(" ");
}

function verdictOf(result: CheckResult): Verdict {
  const count = (s: Problem["severity"]): number =>
    result.problems.filter((p) => p.severity === s).length;
  const blockers = count("blocker");
  const warnings = count("warning");
  const notes = count("info");
  const tail = result.buildable ? "Buildable." : "Not buildable yet.";
  return {
    blockers,
    warnings,
    notes,
    buildable: result.buildable,
    text: `${plural(blockers, "Blocker")}, ${plural(warnings, "Warning")}, ${plural(notes, "Note")}. ${tail}`,
  };
}

/** Ids of cards the plan uses that are not verified by a person. */
function unverifiedCards(plan: IGORPlan, library: Library): string[] {
  const ids = new Set<string>();
  for (const part of plan.parts) {
    const entry = library.partCards.get(part.part);
    if (entry !== undefined && entry.card.trust.verified !== true) ids.add(part.part);
  }
  return [...ids].sort();
}

export function buildCheckView(
  plan: IGORPlan,
  result: CheckResult,
  library: Library,
): CheckView {
  const names = new Map<string, string>();
  for (const part of plan.parts) names.set(part.ref, part.name ?? "");

  const cards: FindingCard[] = result.problems.map((p) => ({
    code: p.code,
    severity: p.severity,
    severityWord: SEVERITY_WORD[p.severity],
    title: problemText(p.code)?.title ?? codeToTitle(p.code),
    why: problemText(p.code)?.why ?? null,
    message: p.message,
    reason: p.reason,
    parts: p.refs.map((ref) => {
      const name = names.get(ref);
      return name ? `${ref} ${name}` : ref;
    }),
    pins: [...p.endpoints],
    fix: p.fix === null ? null : p.fix.summary,
  }));

  const unverified = unverifiedCards(plan, library);
  const unverifiedBanner =
    unverified.length === 0
      ? null
      : "The part data has not been hand-checked yet, so IGOR added extra checks.";

  return {
    title: plan.title,
    verdict: verdictOf(result),
    unverifiedBanner,
    unverifiedParts: unverified,
    cards,
    hasFixes: cards.some((c) => c.fix !== null),
  };
}

/** Builds the "Revision A" view from the result of `acceptFixes`. */
export function buildRevisionView(
  before: CheckResult,
  accepted: { plan: IGORPlan; result: CheckResult },
  library: Library,
): RevisionView {
  return {
    rev: accepted.plan.revision?.rev ?? "A",
    changes: [...(accepted.plan.revision?.changes ?? [])],
    before: verdictOf(before),
    after: buildCheckView(accepted.plan, accepted.result, library),
  };
}

export type ParsePlanResult =
  | { ok: true; plan: IGORPlan }
  | { ok: false; errors: string[] };

/** Parses pasted text. Bad JSON or schema failures come back as a list, never a throw. */
export function parsePlanText(text: string, validator: SchemaValidator): ParsePlanResult {
  if (text.trim() === "") return { ok: false, errors: ["Nothing pasted yet."] };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { ok: false, errors: [`This is not valid JSON: ${(err as Error).message}`] };
  }
  const { issues } = validateDocument(validator, "igor-plan", "plan", json);
  if (issues.length > 0) {
    return { ok: false, errors: issues.map((i) => `${i.path || "/"}: ${i.message}`) };
  }
  return { ok: true, plan: json as IGORPlan };
}
