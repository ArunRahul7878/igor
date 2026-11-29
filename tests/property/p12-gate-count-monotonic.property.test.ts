import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan, Library } from "../../src/parts";
import { planBuild } from "../../src/planner";
import { acceptFixes, checkPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 12: An imported card's guide never has fewer gates than a verified one (gate level)
// **Validates: Requirements 12.1, 12.2, 12.3**
/**
 * Oracle: set inclusion of gate ids. For a generated plan and one of its cards,
 * the guide built with that card at `trust.level` "imported" holds every gate
 * id of the guide built with the card at "verified" (in-memory copies, nothing
 * under data/ changes; same technique as p12-imported-gates). Plans the rules
 * or the planner refuse at either level are skipped and counted.
 */

const real = loadRealLibrary();

type Level = IGORPartCard["trust"]["level"];

function libraryWith(card: IGORPartCard, level: Level): Library {
  const entry = real.library.partCards.get(card.id);
  if (entry === undefined) throw new Error(`card ${card.id} missing`);
  const copy = structuredClone(card);
  copy.trust.level = level;
  const partCards = new Map(real.library.partCards);
  partCards.set(card.id, { ...entry, card: copy });
  return { ...real.library, partCards } as Library;
}

function guideGateIds(plan: IGORPlan, library: Library): Set<string> | null {
  const context = { library, validator: real.validator };
  let p = plan;
  if (!checkPlan(p, context).buildable) {
    const accepted = acceptFixes(p, context);
    if (!accepted.result.buildable) return null;
    p = accepted.plan;
  }
  const r = planBuild(p, context);
  return r.ok ? new Set(r.guide.gates.map((g) => g.id)) : null;
}

describe("planner P12: an imported card's guide never has fewer gates than a verified one", () => {
  it("imported guide gate ids contain every verified guide gate id", () => {
    let compared = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 0), fc.nat(50), (plan: IGORPlan, pick) => {
        const ids = [...new Set(plan.parts.map((p) => p.part))].filter((id) => real.library.partCards.has(id));
        fc.pre(ids.length > 0);
        const card = real.library.partCards.get(ids[pick % ids.length] as string)?.card as IGORPartCard;
        const verified = guideGateIds(plan, libraryWith(card, "verified"));
        if (verified === null) return;
        const imported = guideGateIds(plan, libraryWith(card, "imported"));
        if (imported === null) return;
        compared++;
        expect([...verified].filter((g) => !imported.has(g)), `${plan.title}, card ${card.id}`).toEqual([]);
      }),
      fcParams(),
    );
    expect(compared).toBeGreaterThan(0);
  }, 60000);
});
