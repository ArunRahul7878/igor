import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan, Library } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { cardView } from "../../src/rules/conservative";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 17: Imported cards ignore claimed levels
// **Validates: Requirements 15.2, 7.5, 7.6**

const real = loadRealLibrary();

interface Claims {
  output: number | null;
  tolerant: boolean | null;
}

const arbClaims: fc.Arbitrary<Claims> = fc.record({
  output: fc.option(fc.double({ min: 0, max: 12, noNaN: true }), { nil: null }),
  tolerant: fc.option(fc.boolean(), { nil: null }),
});

const arbRail = fc
  .tuple(fc.double({ min: 0, max: 12, noNaN: true }), fc.double({ min: 0, max: 12, noNaN: true }))
  .map(([a, b]) => ({ min_v: Math.min(a, b), max_v: Math.max(a, b) }));

/** In-memory copy of a card: trust `imported`, the given claims. data/ is never touched. */
function withClaims(card: IGORPartCard, claims: Claims, imported: boolean): IGORPartCard {
  const copy = structuredClone(card);
  if (imported) copy.trust.level = "imported";
  copy.electrical.logic.output_high_max_v = claims.output;
  copy.electrical.logic.tolerant_5v = claims.tolerant;
  return copy;
}

function libraryWith(card: IGORPartCard): Library {
  const entry = real.library.partCards.get(card.id);
  if (entry === undefined) throw new Error(`card ${card.id} missing`);
  const partCards = new Map(real.library.partCards);
  partCards.set(card.id, { ...entry, card });
  return { ...real.library, partCards } as Library;
}

describe("Property 17: imported cards ignore claimed levels", () => {
  it("the view gives the rail range and no 5 V tolerance whatever the claims say", () => {
    const cards = real.cards.filter((card) => card.electrical.logic.family !== "none");
    fc.assert(
      fc.property(fc.constantFrom(...cards), arbClaims, arbRail, (card, claims, rail) => {
        const view = cardView(withClaims(card, claims, true));
        expect(view.outputHighMaxV(rail)).toEqual({ min: rail.min_v, max: rail.max_v });
        expect(view.tolerant5v()).toBe(false);
      }),
      fcParams(),
    );
  }, 60_000);

  it("checkPlan returns identical problems whatever an imported card claims", () => {
    fc.assert(
      fc.property(arbRulePlan(real.library, 3), fc.nat(50), arbClaims, arbClaims, (plan: IGORPlan, pick, a, b) => {
        const ids = [...new Set(plan.parts.map((p) => p.part))].filter((id) => real.library.partCards.has(id));
        fc.pre(ids.length > 0);
        const id = ids[pick % ids.length] as string;
        const base = real.library.partCards.get(id)?.card as IGORPartCard;
        const context = (claims: Claims) => ({
          library: libraryWith(withClaims(base, claims, true)),
          validator: real.validator,
        });
        const first = checkPlan(plan, context(a));
        const second = checkPlan(plan, context(b));
        expect(second.problems).toEqual(first.problems);
        expect(second.buildable).toBe(first.buildable);
      }),
      fcParams(),
    );
  }, 60_000);
});
