import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan, IGORRecipe, Library } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { sortRecipes } from "../../src/rules/recipes/actions";
import { arbRecipeLibrary, arbRulePlan } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 13: Recipe applicability and order
/**
 * **Validates: Requirements 14.2, 14.3, 14.12**
 *
 * Oracle (written here, not taken from the engine):
 *  - a recipe applies to a part exactly when its card is in `applies_to.parts`, its variant is
 *    in `applies_to.variants` (when listed), and `when` holds;
 *  - `when` is read from the plan with a naive walk over the connections (supply rail of the
 *    part), the plan's `wifi` flag, and the card's own `interface.type`;
 *  - a fact that cannot be resolved applies the recipe under either truth value, so a leaf
 *    over an unknown fact and its `not` both apply.
 * Observable effect: every generated recipe holds a `raise` action, and a `raise` always
 * yields one problem with `rule === "recipe:<id>"` and `refs === [ref]` for each part it
 * applies to, so the set of (recipe, ref) pairs in the result must equal the oracle's.
 * Order: the library is rebuilt with its recipes inserted in reverse and the result must be
 * deep-equal; `sortRecipes` is compared with a plain sort on (priority ?? 100, id).
 */

const real = loadRealLibrary();
const board = real.boards[0];
if (board === undefined) throw new Error("no board profile in data/boards");
const params = fcParams();

const trustOfReal = [...real.library.recipes.values()][0]?.recipe.trust;
if (trustOfReal === undefined) throw new Error("no real recipe to copy trust from");

// --- oracle -------------------------------------------------------------------------------

/** Node of a board pin: one node per rail, every ground pin is one node. */
function boardNode(name: string): string {
  const pin = board.pins.find((p) => p.label.toLowerCase() === name.toLowerCase());
  if (pin === undefined) throw new Error(`no board pin ${name}`);
  const rail = board.power.rails.find((r) => r.pin.toLowerCase() === pin.label.toLowerCase());
  if (rail !== undefined) return `RAIL ${rail.provides}`;
  if (pin.kind === "ground") return "RAIL GND";
  return `BOARD ${pin.label}`;
}

function nodeOf(endpoint: string): string {
  const dot = endpoint.indexOf(".");
  const owner = endpoint.slice(0, dot);
  const name = endpoint.slice(dot + 1);
  return owner === "board" ? boardNode(name) : endpoint;
}

/** Every node reachable from `start`, by depth-first walk. */
function reach(plan: IGORPlan, start: string): Set<string> {
  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length > 0) {
    const at = stack.pop() as string;
    for (const c of plan.connections) {
      const a = nodeOf(c.from);
      const b = nodeOf(c.to);
      const next = a === at ? b : b === at ? a : undefined;
      if (next !== undefined && !seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}

type Rail = "3V3" | "5V" | "none";

/**
 * The supply rail the part's first power pin sits on, or `undefined` when its net holds more
 * than one rail (a short; the netlist class is then not a plain rail and is out of scope here).
 */
function supplyRail(plan: IGORPlan, ref: string, powerPins: string[]): Rail | undefined {
  for (const pinId of powerPins) {
    const nodes = reach(plan, `${ref}.${pinId}`);
    const rails = [...nodes].filter((n) => n.startsWith("RAIL "));
    if (rails.length > 1) return undefined;
    if (rails[0] === "RAIL 3V3") return "3V3";
    if (rails[0] === "RAIL 5V") return "5V";
  }
  return "none";
}

/** Truth of a generated `when` for one part. `null` means a fact the oracle cannot resolve. */
function holdsFor(when: IGORRecipe["when"], plan: IGORPlan, interfaceType: string, rail: Rail): boolean {
  const leaf = (c: IGORRecipe["when"]): boolean | null => {
    if ("always" in c) return true;
    if ("not" in c) {
      const inner = leaf(c.not);
      return inner === null ? null : !inner;
    }
    if (!("fact" in c)) throw new Error("unexpected condition in generated recipe");
    if (c.fact === "card.interface.type") return interfaceType === c.value;
    if (c.fact === "plan.wifi") return (plan.wifi === true) === c.value;
    if (c.fact === "part.supply_rail") return rail === c.value;
    return null;
  };
  // Unresolved: true under either assumption, so the recipe applies.
  return leaf(when) ?? true;
}

interface Pair {
  recipe: string;
  ref: string;
}

function key(pair: Pair): string {
  return `${pair.recipe}|${pair.ref}`;
}

/** Expected (recipe, ref) pairs for the generated recipes, or undefined when a part is out of scope. */
function expectedPairs(plan: IGORPlan, library: Library, recipes: readonly IGORRecipe[]): string[] | undefined {
  const out: string[] = [];
  for (const part of plan.parts) {
    const card = library.partCards.get(part.part)?.card;
    if (card === undefined) continue;
    const variant = card.variants?.find((v) => v.id === part.variant) ?? card.variants?.find((v) => v.default === true);
    const pins = variant?.pins ?? card.pins;
    const powerPins = pins.filter((p) => p.role === "power").map((p) => p.id);
    const rail = supplyRail(plan, part.ref, powerPins);
    if (rail === undefined) return undefined;
    for (const recipe of recipes) {
      if (!recipe.applies_to.parts.includes(part.part)) continue;
      const listed = recipe.applies_to.variants;
      // An unknown variant cannot be excluded.
      if (listed !== undefined && variant !== undefined && !listed.includes(variant.id)) continue;
      if (holdsFor(recipe.when, plan, card.interface.type, rail)) out.push(key({ recipe: recipe.id, ref: part.ref }));
    }
  }
  return out.sort();
}

function observedPairs(result: ReturnType<typeof checkPlan>, ids: ReadonlySet<string>, code?: string): string[] {
  const out: string[] = [];
  for (const problem of result.problems) {
    if (!problem.rule.startsWith("recipe:")) continue;
    const id = problem.rule.slice("recipe:".length);
    if (!ids.has(id) || (code !== undefined && problem.code !== code)) continue;
    for (const ref of problem.refs) out.push(key({ recipe: id, ref }));
  }
  return out.sort();
}

function generated(library: Library): IGORRecipe[] {
  return [...library.recipes.values()].map((e) => e.recipe).filter((r) => r.id.startsWith("generated-"));
}

/** The raise codes of a generated recipe, used to pick the one problem that must exist. */
function raiseOf(recipe: IGORRecipe): string | undefined {
  const action = recipe.actions.find((a) => a.do === "raise");
  return action?.do === "raise" ? action.code : undefined;
}

// --- properties ----------------------------------------------------------------------------

describe("recipe applicability and order", () => {
  it("a generated recipe raises on exactly the parts the card, variant and condition select", () => {
    let applied = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), arbRecipeLibrary(real.library), (plan, library) => {
        const recipes = generated(library).filter((r) => raiseOf(r) !== undefined);
        const expected = expectedPairs(plan, library, recipes);
        fc.pre(expected !== undefined);
        const result = checkPlan(plan, { library, validator: real.validator });
        const ids = new Set(recipes.map((r) => r.id));
        // Each recipe has several actions; check the pair set through its own raise code.
        const seen = new Set<string>();
        for (const recipe of recipes) {
          const code = raiseOf(recipe);
          for (const pair of observedPairs(result, new Set([recipe.id]), code)) seen.add(pair);
        }
        expect([...seen].sort()).toEqual([...new Set(expected)]);
        // Nothing from a generated recipe appears for a part it does not select.
        const anyCode = new Set(observedPairs(result, ids));
        for (const pair of anyCode) expect(expected).toContain(pair);
        applied += expected?.length ?? 0;
      }),
      params,
    );
    // Generator sanity: recipes really did apply in some runs.
    expect(applied).toBeGreaterThan(0);
  });

  it("an unresolved fact applies the recipe under either truth value and is reported", () => {
    const unresolved: IGORRecipe["when"][] = [
      { fact: "card.no_such.field", op: "eq", value: 1 },
      { not: { fact: "card.no_such.field", op: "eq", value: 1 } },
    ];
    let seenWarning = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), fc.constantFrom(0, 1), (plan, which) => {
        const recipes = new Map(real.library.recipes);
        const when = unresolved[which] as IGORRecipe["when"];
        const recipe = {
          schema_version: "1.0",
          id: "unresolved-probe",
          title: "Unresolved probe",
          applies_to: { parts: [...real.library.partCards.keys()] },
          when,
          actions: [{ do: "raise", severity: "info", code: "PROBE", message: "Probe." }],
          explain: { why: "Probe for a property test.", source: "none" },
          tests: [{ name: "probe", given: {}, expect: {} }],
          trust: trustOfReal,
        } as unknown as IGORRecipe;
        recipes.set(recipe.id, { fileName: "unresolved-probe.json", recipe });
        const library = { ...real.library, recipes } as Library;
        const result = checkPlan(plan, { library, validator: real.validator });
        const ids = new Set([recipe.id]);
        const expected = plan.parts
          .filter((p) => real.library.partCards.has(p.part))
          .map((p) => key({ recipe: recipe.id, ref: p.ref }))
          .sort();
        expect([...new Set(observedPairs(result, ids, "PROBE"))]).toEqual([...new Set(expected)]);
        expect([...new Set(observedPairs(result, ids, "RECIPE_FACT_UNKNOWN"))]).toEqual([...new Set(expected)]);
        seenWarning += expected.length;
      }),
      params,
    );
    expect(seenWarning).toBeGreaterThan(0);
  });

  it("the result does not depend on the order recipes were inserted, and sortRecipes sorts by priority then id", () => {
    fc.assert(
      fc.property(arbRulePlan(real.library), arbRecipeLibrary(real.library), (plan, library) => {
        const entries = [...library.recipes.entries()];
        const reversed = { ...library, recipes: new Map([...entries].reverse()) } as Library;
        const a = checkPlan(plan, { library, validator: real.validator });
        const b = checkPlan(plan, { library: reversed, validator: real.validator });
        expect(b).toEqual(a);

        const list = entries.map(([, e]) => e.recipe);
        const oracle = [...list].sort((x, y) => {
          const px = x.priority ?? 100;
          const py = y.priority ?? 100;
          if (px !== py) return px - py;
          return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
        });
        expect(sortRecipes(list).map((r) => r.id)).toEqual(oracle.map((r) => r.id));
        expect(sortRecipes([...list].reverse()).map((r) => r.id)).toEqual(oracle.map((r) => r.id));
      }),
      params,
    );
  });
});
