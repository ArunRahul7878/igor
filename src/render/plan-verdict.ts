/**
 * View model for the home page's "bring your own plan" strip. Pure: reads a
 * pasted AI answer, and turns a plan into ONE plain line about safety. No rule
 * logic here: every count comes from `checkPlan` and `acceptFixes` in
 * src/rules; this file only counts what they report and picks the words.
 */
import { validateDocument } from "../parts";
import type { IGORPlan, Library, SchemaValidator } from "../parts";
import { acceptFixes, checkPlan } from "../rules";
import type { AcceptResult, CheckResult, Problem, RuleContext } from "../rules";
import { repairUncalibratedRules } from "./reading-repair";
import type { DeadRule, ReadingRepair } from "./reading-repair";

// ---------------------------------------------------------------------------
// Reading what the person pasted
// ---------------------------------------------------------------------------

/**
 * The JSON inside a pasted AI answer. People paste the whole reply (a few
 * sentences, a code block, a closing line), so take the fenced code block when
 * there is one, otherwise everything from the first `{` to the last `}`.
 * Returns the trimmed text unchanged when neither is found.
 */
export function extractPlanJson(text: string): string {
  const fenced = /```[a-zA-Z]*\s*\n([\s\S]*?)```/.exec(text);
  if (fenced !== null && fenced[1].includes("{")) return fenced[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) return text.slice(start, end + 1);
  return text.trim();
}

/** `/parts/0/ref` becomes `part 1, "ref"`. */
function whereInWords(path: string): string {
  const bits = path.split("/").filter((b) => b.length > 0);
  if (bits.length === 0) return "The plan";
  const out: string[] = [];
  for (let i = 0; i < bits.length; i++) {
    const b = bits[i];
    const next = bits[i + 1];
    if ((b === "parts" || b === "connections") && next !== undefined && /^\d+$/.test(next)) {
      out.push(`${b === "parts" ? "Part" : "Connection"} ${Number(next) + 1}`);
      i++;
    } else if (/^\d+$/.test(b)) {
      out.push(`item ${Number(b) + 1}`);
    } else {
      out.push(`"${b}"`);
    }
  }
  return out.join(", ");
}

/** An Ajv message in plain words, for example `must have required property 'board'`. */
function messageInWords(message: string): string {
  const req = /must have required property '([^']+)'/.exec(message);
  if (req !== null) return `is missing "${req[1]}"`;
  if (/must NOT have additional properties/.test(message)) return "has a field IGOR does not know";
  if (/must be equal to one of the allowed values/.test(message)) return "has a value IGOR does not know";
  const type = /^must be (string|number|integer|boolean|object|array)$/.exec(message);
  if (type !== null) return `should be ${type[1] === "array" ? "a list" : type[1] === "object" ? "a group of fields" : `a ${type[1]}`}`;
  return message.replace(/^must /, "should ");
}

export type PastedPlan =
  | { ok: true; plan: IGORPlan }
  | {
      ok: false;
      /** One calm sentence for the top of the message. */
      headline: string;
      /** At most `max` problems, in plain words. */
      issues: string[];
      /** How many more were not listed. */
      more: number;
    };

/** Reads pasted text into a plan. Never throws: bad input comes back as words. */
export function readPastedPlan(text: string, validator: SchemaValidator, max = 3): PastedPlan {
  if (text.trim() === "") {
    return { ok: false, headline: "Paste the AI's answer first.", issues: [], more: 0 };
  }
  const body = extractPlanJson(text);
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return {
      ok: false,
      headline: "IGOR could not find a plan in that text.",
      issues: [
        "Paste the AI's whole answer, or just its code block from the first { to the last }.",
        "If the AI did not give a code block, send it the IGOR prompt again.",
      ],
      more: 0,
    };
  }
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    return {
      ok: false,
      headline: "IGOR could not find a plan in that text.",
      issues: ["A plan starts with { and has a title, a board, parts and connections."],
      more: 0,
    };
  }
  let issues: { path: string; message: string }[];
  try {
    issues = validateDocument(validator, "igor-plan", "plan", json).issues;
  } catch {
    issues = [{ path: "/", message: "could not be read" }];
  }
  if (issues.length > 0) {
    const seen = new Set<string>();
    const words: string[] = [];
    for (const i of issues) {
      const w = `${whereInWords(i.path)} ${messageInWords(i.message)}.`;
      if (!seen.has(w)) {
        seen.add(w);
        words.push(w);
      }
    }
    return {
      ok: false,
      headline: "This looks like a plan, but it is not written the way IGOR reads plans.",
      issues: words.slice(0, max),
      more: Math.max(0, words.length - max),
    };
  }
  return { ok: true, plan: json as IGORPlan };
}

// ---------------------------------------------------------------------------
// The one-line verdict
// ---------------------------------------------------------------------------

export type VerdictTone =
  /** Blockers were found and IGOR's own fixes removed every one. */
  | "fixed"
  /** No blockers in the plan as given. */
  | "safe"
  /** Blockers remain after IGOR's fixes: a person has to decide something. */
  | "decide"
  /** The rules refuse to guide this build at all. */
  | "refused";

export interface PlanVerdict {
  tone: VerdictTone;
  /** The one line, for example `IGOR found 1 mistake that could damage your board or stop it working, and fixed it`. */
  headline: string;
  /** An optional quieter second line, or null. */
  detail: string | null;
  /** Blockers in the plan as given. */
  found: number;
  /** Blockers IGOR's fixes removed. */
  fixed: number;
  /** Blockers left for a person. */
  open: number;
  /** Warnings left in the plan IGOR would build. */
  warnings: number;
  /** The check of the plan as given. */
  check: CheckResult;
  /** The result of accepting IGOR's fixes, or null when nothing was offered. */
  accepted: AcceptResult | null;
  /** The plan IGOR would build: the fixed copy when fixes were offered, else the plan as given. */
  plan: IGORPlan;
  /** Rules IGOR switched to a raw reading because the plan's reading needs a calibration it does not give. */
  repairs: ReadingRepair[];
  /** Rules still on a reading the board can never give a value: they would never switch anything on. */
  dead: DeadRule[];
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Adds IGOR's rule repairs to the plan's revision: to this round's revision when
 * the rules' fixes already stamped one, else a new revision letter (as `acceptFixes` stamps).
 */
function withRepairChanges(plan: IGORPlan, before: IGORPlan, sentences: string[]): IGORPlan {
  const out = structuredClone(plan);
  if (plan !== before && plan.revision !== undefined && JSON.stringify(plan.revision) !== JSON.stringify(before.revision)) {
    out.revision = { ...plan.revision, changes: [...(plan.revision.changes ?? []), ...sentences] };
    return out;
  }
  const previous = before.revision?.rev;
  out.revision =
    previous === undefined
      ? { rev: "A", based_on: null, changes: [...sentences] }
      : { rev: LETTERS[Math.min(Math.max(0, LETTERS.indexOf(previous) + 1), LETTERS.length - 1)], based_on: previous, changes: [...sentences] };
  return out;
}

const blockers = (r: CheckResult): number => r.problems.filter((p) => p.severity === "blocker").length;
const warningsOf = (r: CheckResult): number => r.problems.filter((p) => p.severity === "warning").length;
const things = (n: number): string => (n === 1 ? "1 thing" : `${n} things`);
const mistakes = (n: number): string => (n === 1 ? "1 mistake" : `${n} mistakes`);

/**
 * A wire to a pin of the person's own part that is marked not connected (`nc`, from an "unused" sketch pin) is a
 * blocker, the same code as a wire to a pin the part does not have. Built-in cards are unchanged. Added 4 December
 * 2026 with part cards carried in links; src/rules is not changed.
 */
function withUnusedOwnPins(result: CheckResult, plan: IGORPlan, library: Library): CheckResult {
  const extra: Problem[] = [];
  for (const c of plan.connections ?? []) {
    for (const ep of [c.from, c.to]) {
      const dot = typeof ep === "string" ? ep.indexOf(".") : -1;
      if (dot <= 0 || extra.some((e) => e.endpoints[0] === ep)) continue;
      const ref = ep.slice(0, dot);
      const part = plan.parts.find((p) => p.ref === ref);
      const card = part === undefined ? undefined : library.partCards.get(part.part)?.card;
      if (card?.trust.origin !== "user-import") continue;
      const pin = card.pins.find((p) => p.role === "nc" && (p.id === ep.slice(dot + 1) || p.label === ep.slice(dot + 1)));
      if (pin === undefined) continue;
      extra.push({ code: "ENDPOINT_UNKNOWN", severity: "blocker", refs: [ref], endpoints: [ep], rule: "own-part-unused-pin", fix: null,
        message: `"${ep}" is a pin your own part leaves unconnected. Remove that wire.`, reason: `${pin.label} on ${ref} is marked not connected.` });
    }
  }
  if (extra.length === 0) return result;
  return { ...result, buildable: false, problems: [...result.problems, ...extra], codes: [...new Set([...result.codes, "ENDPOINT_UNKNOWN"])] };
}

/** Runs the real check and IGOR's fixes, and says the result in one line. */
export function planVerdict(plan: IGORPlan, context: RuleContext): PlanVerdict {
  const check = withUnusedOwnPins(checkPlan(plan, context), plan, context.library);
  const found = blockers(check);
  const offered = check.problems.some((p) => p.fix !== null);
  let ruled = offered ? acceptFixes(plan, context) : null;
  // acceptFixes stops once no blocker has a fix. A warning whose fix appears only after a pass (a servo's
  // 470 µF capacitor once its GND wire is moved to GND) is applied too, in the same revision, so this plan
  // is the one the check picture marks and the sheets wire (sheetPack runs planVerdict on it again).
  for (let round = 0; ruled !== null && ruled.converged && round < 3 && ruled.result.problems.some((p) => p.fix !== null); round++) {
    const again = acceptFixes(ruled.plan, context);
    if (JSON.stringify({ ...again.plan, revision: null }) === JSON.stringify({ ...ruled.plan, revision: null })) break;
    const changes = [...(ruled.plan.revision?.changes ?? []), ...(again.plan.revision?.changes ?? [])];
    const revision = ruled.plan.revision === undefined ? again.plan.revision : { ...ruled.plan.revision, changes };
    ruled = { ...again, plan: { ...again.plan, revision }, passes: ruled.passes + again.passes };
  }
  // A rule on a reading that needs a calibration the plan does not give is never true on the board:
  // IGOR switches it to the part's raw reading when it can, and lists that with its other fixes.
  const repair = repairUncalibratedRules(ruled?.plan ?? plan, context.library);
  let accepted: AcceptResult | null = ruled;
  if (repair.repairs.length > 0) {
    const repaired = withRepairChanges(repair.plan, plan, repair.repairs.map((r) => r.sentence));
    accepted = { plan: repaired, result: checkPlan(repaired, context), passes: ruled?.passes ?? 0, converged: ruled?.converged ?? true };
  }
  if (accepted !== null) accepted = { ...accepted, result: withUnusedOwnPins(accepted.result, accepted.plan, context.library) };
  const final = accepted?.result ?? check;
  const open = blockers(final);
  const fixed = Math.max(0, found - open);
  const warnings = warningsOf(final);
  const base = { found, fixed, open, warnings, check, accepted, plan: accepted?.plan ?? plan, repairs: repair.repairs, dead: repair.dead };

  if (check.problems.some((p) => p.code.startsWith("REFUSED_"))) {
    return {
      ...base,
      tone: "refused",
      headline: "IGOR will not guide this build: it is not safe for a beginner's bench",
      detail: null,
    };
  }
  if (open > 0) {
    return {
      ...base,
      tone: "decide",
      headline: `IGOR cannot make this safe yet: ${things(open)} ${open === 1 ? "needs" : "need"} your decision`,
      detail: fixed > 0 ? `IGOR already fixed ${things(fixed)} on its own.` : null,
    };
  }
  if (fixed > 0) {
    return {
      ...base,
      tone: "fixed",
      headline: `IGOR found ${mistakes(fixed)} that could damage your board or stop it working, and fixed ${fixed === 1 ? "it" : "them"}`,
      detail: warnings > 0 ? `${warnings === 1 ? "1 warning" : `${warnings} warnings`} to read in the details.` : null,
    };
  }
  return {
    ...base,
    tone: "safe",
    headline: "IGOR found nothing dangerous",
    detail: warnings > 0 ? `${warnings === 1 ? "1 warning" : `${warnings} warnings`} to read in the details.` : null,
  };
}
