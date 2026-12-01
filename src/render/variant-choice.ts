/**
 * Variant chooser view model. When the check reports VARIANT_UNCONFIRMED, the
 * user picks which version of the part they hold. The choice is written to the
 * plan's `parts[].variant` (the IGOR Plan schema field) and the plan is checked
 * again by the caller. No rule logic here: the variants and their facts come
 * from the part card, the verdict comes from `checkPlan`.
 */
import type { IGORPlan, Library } from "../parts";
import type { CheckResult, RuleContext } from "../rules";
import { checkPlan } from "../rules";
import { buildCheckView } from "./check-view";
import type { CheckView } from "./check-view";

export interface VariantChoice {
  id: string;
  name: string;
  /** What tells this version apart, straight from the card's `how_to_tell`. */
  fact: string;
  /** Further facts the card states for this variant, such as its address or supply range. */
  extras: string[];
}

export interface VariantQuestion {
  ref: string;
  /** The plan's name for the part, or the card's name. */
  label: string;
  choices: VariantChoice[];
}

export interface DefaultVariantChoice {
  ref: string;
  /** Short part label without leading ref (for example "Buzzer" or "Display"). */
  partLabel: string;
  /** Variant id selected automatically by IGOR. */
  variantId: string;
  /** Display name of the selected variant. */
  variantName: string;
  /** Full question with every variant option so the user can switch it. */
  question: VariantQuestion;
}

type Loose = Record<string, unknown>;
const asRecord = (v: unknown): Loose | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Loose) : null;

/** Facts a variant overrides on the card, printed from the card's own numbers. */
function extrasOf(variant: { interface?: unknown; electrical?: unknown }): string[] {
  const out: string[] = [];
  const iface = asRecord(variant.interface);
  const addr = iface?.default_address;
  if (typeof addr === "string" || typeof addr === "number") out.push(`Address ${String(addr)}`);
  const supply = asRecord(asRecord(variant.electrical)?.supply);
  const min = supply?.min_v ?? supply?.min;
  const max = supply?.max_v ?? supply?.max;
  if (typeof min === "number" && typeof max === "number") out.push(`Supply ${min} to ${max} V`);
  return out;
}

/** One question per unconfirmed part in the check result. Empty when nothing is unconfirmed. */
export function variantQuestions(
  plan: IGORPlan,
  result: CheckResult,
  library: Library,
): VariantQuestion[] {
  const questions: VariantQuestion[] = [];
  for (const problem of result.problems) {
    if (problem.code !== "VARIANT_UNCONFIRMED") continue;
    for (const ref of problem.refs) {
      const entry = plan.parts.find((p) => p.ref === ref);
      const card = entry === undefined ? undefined : library.partCards.get(entry.part)?.card;
      if (entry === undefined || card === undefined) continue;
      questions.push({
        ref,
        label: entry.name ? `${ref} ${entry.name}` : `${ref} ${card.identity.name}`,
        choices: (card.variants ?? []).map((v) => ({
          id: v.id,
          name: v.name,
          fact: v.how_to_tell,
          extras: extrasOf(v),
        })),
      });
    }
  }
  return questions;
}

/** A copy of the plan with the chosen variant written to `parts[ref].variant`. */
export function withVariant(plan: IGORPlan, ref: string, variantId: string): IGORPlan {
  const parts = plan.parts.map((p) => (p.ref === ref ? { ...p, variant: variantId } : p));
  return { ...plan, parts: parts as IGORPlan["parts"] };
}

export interface VariantOutcome {
  plan: IGORPlan;
  result: CheckResult;
  view: CheckView;
}

/** Writes the choice into the plan, re-runs the check and builds the view. */
export function chooseVariant(
  plan: IGORPlan,
  ref: string,
  variantId: string,
  context: RuleContext,
): VariantOutcome {
  const next = withVariant(plan, ref, variantId);
  const result = checkPlan(next, context);
  return { plan: next, result, view: buildCheckView(next, result, context.library) };
}

/**
 * Fills in a safe default variant for every VARIANT_UNCONFIRMED part so good plans
 * can proceed straight to the sheets without stopping on a chooser screen.
 * Records every part where IGOR picked a default so the sheets strip can offer "Change".
 */
export function resolveDefaultVariants(
  plan: IGORPlan,
  context: RuleContext,
): { plan: IGORPlan; defaults: DefaultVariantChoice[] } {
  const questions = variantQuestions(plan, checkPlan(plan, context), context.library);
  if (questions.length === 0) return { plan, defaults: [] };

  let next = plan;
  const defaults: DefaultVariantChoice[] = [];
  for (const q of questions) {
    const entry = next.parts.find((p) => p.ref === q.ref);
    const card = entry === undefined ? undefined : context.library.partCards.get(entry.part)?.card;
    const variants = card?.variants ?? [];
    const chosen = variants.find((v) => v.default === true) ?? variants[0];
    if (chosen === undefined) continue;
    next = withVariant(next, q.ref, chosen.id);
    defaults.push({
      ref: q.ref,
      partLabel: q.label.replace(/^[A-Z]+\d+\s+(?=\S)/, ""),
      variantId: chosen.id,
      variantName: chosen.name,
      question: q,
    });
  }
  return { plan: next, defaults };
}
