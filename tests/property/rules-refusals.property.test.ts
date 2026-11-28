import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan, Library } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 4: Refusals decide first and leave no fix
// **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**
//
// Note on 4.1 and `power.external_v`: the plan schema caps `external_v` at 12, so a plan
// with more is rejected as PLAN_INVALID before any rule runs. The voltage refusal is
// therefore driven here through a card supply `min_v` above 12 V.

const real = loadRealLibrary();
const ORDER = ["REFUSED_VOLTAGE", "REFUSED_HIGH_POWER", "REFUSED_HAZARD"] as const;
type Refusal = (typeof ORDER)[number];

interface Mutation {
  kind: Refusal;
  target: number;
  amount: number;
  mode: number;
  hazard: "mains" | "lithium-cell" | "charger";
}

const arbMutation: fc.Arbitrary<Mutation> = fc.record({
  kind: fc.constantFrom<Refusal>(...ORDER),
  target: fc.nat(50),
  amount: fc.integer({ min: 1, max: 5000 }),
  mode: fc.nat(2),
  hazard: fc.constantFrom("mains" as const, "lithium-cell" as const, "charger" as const),
});

function cardsOfPlan(plan: IGORPlan): string[] {
  return [...new Set(plan.parts.map((p) => p.part).filter((id) => id !== "unknown"))];
}

/** Returns a library whose cards are altered in memory, or undefined when the mutation has nothing to act on. */
function mutate(library: Library, plan: IGORPlan, mutations: Mutation[]): Library | undefined {
  const partCards = new Map(library.partCards);
  const ids = cardsOfPlan(plan);
  for (const m of mutations) {
    const id = ids[m.target % ids.length];
    const entry = id === undefined ? undefined : partCards.get(id);
    if (entry === undefined) return undefined;
    const card = structuredClone(entry.card) as IGORPartCard;
    if (m.kind === "REFUSED_VOLTAGE") {
      const supply = card.electrical.supply;
      if (supply === null) return undefined;
      supply.min_v = 12 + m.amount / 100;
      supply.max_v = Math.max(supply.max_v, supply.min_v);
    } else if (m.kind === "REFUSED_HIGH_POWER") {
      const over = 1000 + m.amount;
      if (m.mode === 0) card.electrical.current_ma.typ = over;
      else if (m.mode === 1) card.electrical.current_ma.max = over;
      else if (card.interface.type === "load") card.interface.current_ma = over;
      else card.electrical.current_ma.max = over;
    } else {
      card.hazard = m.hazard;
    }
    partCards.set(entry.card.id, { ...entry, card });
  }
  return { ...library, partCards } as Library;
}

/** Oracle: a plain scan of the cards the plan uses, written against the requirement text. */
function expectedCodes(plan: IGORPlan, library: Library): Refusal[] {
  let voltage = false;
  let power = false;
  let hazard = false;
  for (const part of plan.parts) {
    const card = library.partCards.get(part.part)?.card;
    if (card === undefined) continue;
    const supply = card.electrical.supply;
    if (supply !== null && supply.min_v > 12) voltage = true;
    const { typ, max } = card.electrical.current_ma;
    if ((typ !== null && typ > 1000) || (max !== null && max > 1000)) power = true;
    if (card.interface.type === "load" && card.interface.current_ma > 1000) power = true;
    if (card.hazard === "mains" || card.hazard === "lithium-cell" || card.hazard === "charger") hazard = true;
  }
  const out: Refusal[] = [];
  if (voltage) out.push("REFUSED_VOLTAGE");
  if (power) out.push("REFUSED_HIGH_POWER");
  if (hazard) out.push("REFUSED_HAZARD");
  return out;
}

describe("Property 4: refusals decide first and leave no fix", () => {
  it("returns exactly the applicable refusal blockers, in order, with no fix and nothing else", () => {
    fc.assert(
      fc.property(arbRulePlan(real.library), fc.array(arbMutation, { minLength: 1, maxLength: 3 }), (plan, mutations) => {
        const library = mutate(real.library, plan, mutations);
        fc.pre(library !== undefined);
        if (library === undefined) return;
        const expected = expectedCodes(plan, library);
        expect(expected.length).toBeGreaterThan(0);

        const result = checkPlan(plan, { library, validator: real.validator });

        expect(result.problems.map((p) => p.code)).toEqual(expected);
        expect(result.buildable).toBe(false);
        expect(result.gates).toEqual([]);
        for (const problem of result.problems) {
          expect(problem.severity).toBe("blocker");
          expect(problem.fix).toBeNull();
          expect(problem.message.trim().length).toBeGreaterThan(0);
          // One plain sentence: exactly one sentence-ending stop (decimal points do not count).
          expect(problem.message.match(/[.!?](\s|$)/g)?.length).toBe(1);
        }
      }),
      fcParams(),
    );
  }, 60_000);
});
