/**
 * Example plans with their build guides, for the bridge tests (spec
 * firmware-and-bridge). A plan the rules offer a fix for is taken after `acceptFixes`; a
 * part with several variants and none chosen gets the card's default variant
 * (built here, never written to data/). Plans the planner cannot draw are left
 * out and listed in `UNBUILDABLE`.
 */
import type { IGORPlan } from "../../src/parts";
import { planBuild } from "../../src/planner";
import type { BuildGuide } from "../../src/planner";
import { acceptFixes, checkPlan } from "../../src/rules";
import { examplePlan, examplePlanNames, library, profile, ruleContext } from "./connect-fixtures";

export { library, profile, ruleContext };

export interface PlanAndGuide {
  name: string;
  plan: IGORPlan;
  guide: BuildGuide;
}

export function buildablePlan(name: string): IGORPlan {
  const plan = structuredClone(examplePlan(name));
  for (const p of plan.parts) {
    const card = library.partCards.get(p.part)?.card;
    if (p.variant === undefined && (card?.variants?.length ?? 0) > 1) p.variant = card?.variants?.find((v) => v.default === true)?.id;
  }
  // The product accepts every offered fix, warnings included (a servo's bulk capacitor is one).
  const check = checkPlan(plan, ruleContext);
  return check.buildable && !check.problems.some((p) => p.fix !== null) ? plan : acceptFixes(plan, ruleContext).plan;
}

const cache = new Map<string, PlanAndGuide | null>();

export function planAndGuide(name: string): PlanAndGuide | null {
  const stem = name.replace(/\.igor\.json$/, "");
  if (!cache.has(stem)) {
    const plan = buildablePlan(stem);
    const r = planBuild(plan, ruleContext);
    cache.set(stem, r.ok ? { name: stem, plan, guide: r.guide } : null);
  }
  return cache.get(stem)!;
}

export function buildableExamples(): PlanAndGuide[] {
  return examplePlanNames()
    .map((n) => planAndGuide(n))
    .filter((x): x is PlanAndGuide => x !== null);
}
