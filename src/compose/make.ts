/**
 * `makePlan`: the whole move from choices to a checked plan.
 *
 * draftPlan writes the naive plan; `acceptFixes` (the rules' own) adds the protection parts;
 * the person's spare parts are tried in place of the parts the fixes added, and each swap is
 * kept only when `checkPlan` still finds no more blockers than before. No electrical value
 * is decided here.
 */
import type { IGORPlan } from "../parts";
import { acceptFixes, checkPlan } from "../rules";
import type { AcceptResult, CheckResult, Problem, RuleContext } from "../rules";
import { draftPlan } from "./draft";
import type { Choices, Draft, StockChoice } from "./types";
import { speak, valueNumber, valueWords } from "./words";

export interface AddedPart {
  ref: string;
  part: string;
  name: string;
  /** "a 220 Ω resistor (LED resistor)". */
  text: string;
  /** The person had this part in their drawer and IGOR used it. */
  fromStock: boolean;
}

export interface Made {
  draft: Draft;
  /** The plan after the rules' fixes and the swaps for the person's spare parts. */
  plan: IGORPlan;
  accepted: AcceptResult;
  /** The check of `plan`. */
  result: CheckResult;
  blockers: Problem[];
  warnings: Problem[];
  added: AddedPart[];
  /** The rules' own sentences for what they changed. */
  changes: string[];
  /** Why a spare part could not be used, in plain words. */
  stockNotes: string[];
}

const blockersOf = (r: CheckResult): Problem[] => r.problems.filter((p) => p.severity === "blocker");

function setPart(plan: IGORPlan, ref: string, change: { variant?: string; value?: string }): IGORPlan {
  return { ...plan, parts: plan.parts.map((p) => (p.ref === ref ? { ...p, ...change } : p)) as IGORPlan["parts"] };
}

function nominalOf(context: RuleContext, part: string, variant: string): string | null {
  const v = context.library.partCards.get(part)?.card.variants?.find((x) => x.id === variant);
  const n = (v?.interface as { nominal_value?: unknown } | undefined)?.nominal_value;
  return typeof n === "string" ? n : null;
}

/** Tries the person's spare parts in place of each part the fixes added. */
function swapStock(plan: IGORPlan, addedRefs: readonly string[], stock: readonly StockChoice[], context: RuleContext): { plan: IGORPlan; used: Set<string>; notes: string[]; swaps: [string, string][] } {
  let current = plan;
  const swaps: [string, string][] = [];
  const used = new Set<string>();
  const notes: string[] = [];
  const first = checkPlan(current, context);
  let baseline = blockersOf(first).length;
  let baselineWarnings = first.problems.filter((p) => p.severity === "warning").length;
  for (const ref of addedRefs) {
    const added = current.parts.find((p) => p.ref === ref);
    if (added === undefined || added.value === undefined) continue;
    const have = stock.filter((s) => s.part === added.part);
    if (have.length === 0) continue;
    const want = valueNumber(added.value);
    const trials = have
      .map((s) => ({
        variant: s.variant,
        value: s.variant !== undefined ? (nominalOf(context, s.part, s.variant) ?? s.value) : s.value,
      }))
      .filter((t): t is { variant: string | undefined; value: string } => t.value !== undefined)
      .sort((a, b) => {
        const da = want === null ? 0 : Math.abs(Math.log((valueNumber(a.value) ?? want) / want));
        const db = want === null ? 0 : Math.abs(Math.log((valueNumber(b.value) ?? want) / want));
        return da - db || a.value.localeCompare(b.value);
      });
    if (trials.some((t) => t.value === added.value && (t.variant === undefined || t.variant === added.variant))) {
      used.add(ref);
      continue;
    }
    let firstProblem: string | null = null;
    let fallback: { trial: IGORPlan; warnings: Problem[]; blockers: number; value: string } | null = null;
    let settled = false;
    for (const t of trials) {
      const trial = setPart(current, ref, { value: t.value, ...(t.variant === undefined ? {} : { variant: t.variant }) });
      const r = checkPlan(trial, context);
      const blockers = blockersOf(r);
      const warnings = r.problems.filter((p) => p.severity === "warning");
      if (blockers.length <= baseline && warnings.length <= baselineWarnings) {
        swaps.push([added.value, t.value]);
        current = trial;
        baseline = blockers.length;
        baselineWarnings = warnings.length;
        used.add(ref);
        settled = true;
        break;
      }
      if (blockers.length <= baseline && fallback === null) fallback = { trial, warnings, blockers: blockers.length, value: t.value };
      firstProblem ??= blockers[0]?.message ?? warnings[0]?.message ?? null;
    }
    if (!settled && fallback !== null) {
      // The spare part is safe but not ideal: use it and say what the rules said.
      swaps.push([added.value, fallback.value]);
      current = fallback.trial;
      baseline = fallback.blockers;
      baselineWarnings = fallback.warnings.length;
      used.add(ref);
      const said = fallback.warnings.find((w) => w.refs.includes(ref) || w.refs.length > 0) ?? fallback.warnings[0];
      if (said !== undefined) notes.push(speak(said.message, fallback.trial.parts));
      settled = true;
    }
    if (!settled) {
      notes.push(`IGOR wants ${valueWords(added.value)} for the ${added.name ?? ref}, and the one you have does not work${firstProblem === null ? "." : `: ${firstProblem}`}`);
    }
  }
  return { plan: current, used, notes, swaps };
}

export type MakeResult = ({ ok: true } & Made) | { ok: false; draft: Draft; reason: string };

export function makePlan(choices: Choices, context: RuleContext, boardId: string): MakeResult | null {
  const profile = context.library.boardProfiles.get(boardId)?.board;
  if (profile === undefined || choices.parts.length === 0) return null;
  const draft = draftPlan(choices, context.library, profile);
  if (draft.plan === null) {
    return { ok: false, draft, reason: draft.unwired[0]?.why ?? "Nothing here connects to the board yet. Add a part that does." };
  }
  const accepted = acceptFixes(draft.plan, context);
  const had = new Set(draft.plan.parts.map((p) => p.ref));
  const addedRefs = accepted.plan.parts.filter((p) => !had.has(p.ref)).map((p) => p.ref);
  const swapped = swapStock(accepted.plan, addedRefs, choices.stock, context);
  const plan = swapped.plan;
  const result = swapped.plan === accepted.plan ? accepted.result : checkPlan(plan, context);
  const added: AddedPart[] = addedRefs.flatMap((ref) => {
    const p = plan.parts.find((x) => x.ref === ref);
    if (p === undefined) return [];
    const card = context.library.partCards.get(p.part)?.card;
    const kind = card?.identity.short_name ?? card?.identity.name ?? p.part;
    const what = p.value === undefined ? kind : `${valueWords(p.value)} ${kind}`;
    const name = p.name ?? kind;
    return [{ ref, part: p.part, name, text: `${/^[aeiou8]/i.test(what) ? "an" : "a"} ${what}${p.name === undefined ? "" : ` (${p.name})`}`, fromStock: swapped.used.has(ref) }];
  });
  return {
    ok: true,
    draft,
    plan,
    accepted,
    result,
    blockers: blockersOf(result),
    warnings: result.problems.filter((p) => p.severity === "warning"),
    added,
    changes: (plan.revision?.changes ?? []).map((c) => swapped.swaps.reduce((text, [from, to]) => text.split(from).join(to), c)),
    stockNotes: swapped.notes,
  };
}
