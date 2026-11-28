import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan, Library } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 16: P12, unverified never gets fewer gates
// **Validates: Requirements 15.1, 15.3, 15.4, 15.5, 15.6**

const real = loadRealLibrary();

type Level = IGORPartCard["trust"]["level"];

/** In-memory copy of a card at the given trust level. Nothing under data/ is touched. */
function libraryWith(card: IGORPartCard, level: Level): Library {
  const entry = real.library.partCards.get(card.id);
  if (entry === undefined) throw new Error(`card ${card.id} missing`);
  const copy = structuredClone(card);
  copy.trust.level = level;
  const partCards = new Map(real.library.partCards);
  partCards.set(card.id, { ...entry, card: copy });
  return { ...real.library, partCards } as Library;
}

function gateIds(plan: IGORPlan, library: Library): Set<string> {
  const result = checkPlan(plan, { library, validator: real.validator });
  return new Set(result.gates.map((gate) => gate.id));
}

describe("Property 16: P12, unverified never gets fewer gates", () => {
  it("imported gate ids contain every verified gate id for the same plan", () => {
    fc.assert(
      fc.property(arbRulePlan(real.library, 3), fc.nat(50), (plan: IGORPlan, pick) => {
        const ids = [...new Set(plan.parts.map((p) => p.part))].filter((id) => real.library.partCards.has(id));
        fc.pre(ids.length > 0);
        const id = ids[pick % ids.length] as string;
        const base = real.library.partCards.get(id)?.card as IGORPartCard;
        const verified = gateIds(plan, libraryWith(base, "verified"));
        const imported = gateIds(plan, libraryWith(base, "imported"));
        const missing = [...verified].filter((gate) => !imported.has(gate));
        expect(missing).toEqual([]);
      }),
      fcParams(),
    );
  }, 60_000);

  it("every gate involving the imported card requires a recorded reading", () => {
    fc.assert(
      fc.property(arbRulePlan(real.library, 3), fc.nat(50), (plan: IGORPlan, pick) => {
        const ids = [...new Set(plan.parts.map((p) => p.part))].filter((id) => real.library.partCards.has(id));
        fc.pre(ids.length > 0);
        const id = ids[pick % ids.length] as string;
        const base = real.library.partCards.get(id)?.card as IGORPartCard;
        const refs = new Set(plan.parts.filter((p) => p.part === id).map((p) => p.ref));
        const result = checkPlan(plan, { library: libraryWith(base, "imported"), validator: real.validator });
        const weak = result.gates.filter((g) => g.ref !== null && refs.has(g.ref) && !g.requires_reading).map((g) => g.id);
        expect(weak).toEqual([]);
      }),
      fcParams(),
    );
  }, 60_000);
});
