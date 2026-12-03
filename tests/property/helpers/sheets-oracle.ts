/** The sheets page pipeline, run directly, as the oracle for the get_sheets property tests. */
import { context } from "../../../app/check/library";
import type { IGORPlan } from "../../../src/parts";
import { planVerdict } from "../../../src/render/plan-verdict";
import { resolveDefaultVariants } from "../../../src/render/variant-choice";
import { sheetPack } from "../../../src/sheets/model";

/** What /sheets/<id> computes for a plan: default versions, IGOR's fixes, then the pack. */
export function pagePipeline(plan: IGORPlan) {
  const resolved = resolveDefaultVariants(plan, context);
  const verdict = planVerdict(resolved.plan, context);
  const made = verdict.tone === "refused" ? null : sheetPack("plan", verdict.plan, context);
  return { resolved, verdict, pack: made !== null && made.ok ? made.pack : null };
}