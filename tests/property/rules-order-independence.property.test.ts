import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan, IGORRecipe, Library } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import type { CheckResult, Problem } from "../../src/rules/types";
import { applyFault, arbRulePlan, FAULT_CLASSES } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 2: Order and name independence
/**
 * **Validates: Requirements 1.3, 1.5, 3.5**
 *
 * For any valid plan (and any plan with one injected fault), permuting `parts`, permuting
 * `connections` and exchanging `from` and `to` on any connections leaves the netlist and the
 * set of problems unchanged. Renaming a card id consistently across the library and the plan
 * changes only that id in the result (no part-specific code).
 *
 * A fix addresses a connection by its index, and an index follows the order of the plan, so a
 * fix is compared with each connection index replaced by the connection's content (the end
 * being moved and the end that stays), which is the same thing in every ordering.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const RENAMED_ID = "zz-renamed-card";
/** The renamed library depends only on the old id, so it is built once per id. */
const renamedLibraries = new Map<string, Library>();

type Conn = IGORPlan["connections"][number];

const arbInput = arbRulePlan(real.library, 1).chain((plan) =>
  fc.tuple(fc.boolean(), fc.constantFrom(...FAULT_CLASSES), fc.nat(1000)).map(([faulted, kind, pick]) =>
    faulted ? applyFault(plan, kind, pick, real.library).plan : plan,
  ),
);

/** Reorders `items` by a sort key list, cycling the keys when the list is shorter. */
function permute<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, index) => ({ item, index, key: keys[index % keys.length] ?? 0 }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map((entry) => entry.item);
}

function normalizeProblem(problem: Problem, connections: readonly Conn[]): string {
  const fix = problem.fix;
  const normalized = {
    ...problem,
    fix:
      fix === null
        ? null
        : {
            ...fix,
            ops: fix.ops
              .map((op) => {
                if (op.op === "move-end") {
                  const c = connections[op.connection];
                  const other = op.end === "from" ? c?.to : c?.from;
                  return { op: op.op, moved: c?.[op.end], other, to: op.to };
                }
                if (op.op === "remove-connection") {
                  const c = connections[op.connection];
                  return { op: op.op, ends: [c?.from, c?.to].sort() };
                }
                if (op.op === "add-connection") return { op: op.op, ends: [op.from, op.to].sort() };
                return op;
              })
              .map((op) => JSON.stringify(op))
              .sort(),
          },
  };
  return JSON.stringify(normalized);
}

function problemSet(result: CheckResult, plan: IGORPlan): string[] {
  return result.problems.map((p) => normalizeProblem(p, plan.connections)).sort();
}

const arbReorder = fc.record({
  partKeys: fc.array(fc.integer(), { minLength: 1, maxLength: 24 }),
  connKeys: fc.array(fc.integer(), { minLength: 1, maxLength: 120 }),
  flips: fc.array(fc.boolean(), { minLength: 1, maxLength: 120 }),
});

function renameLibrary(library: Library, oldId: string, newId: string): Library {
  const partCards = new Map<string, { fileName: string; card: IGORPartCard }>();
  for (const [id, entry] of library.partCards) {
    const card: IGORPartCard = structuredClone(entry.card);
    for (const lookalike of card.identity.lookalikes ?? []) {
      if (lookalike.part === oldId) lookalike.part = newId;
    }
    if (id === oldId) card.id = newId;
    partCards.set(id === oldId ? newId : id, { fileName: entry.fileName, card });
  }
  const recipes = new Map<string, { fileName: string; recipe: IGORRecipe }>();
  for (const [id, entry] of library.recipes) {
    const recipe: IGORRecipe = structuredClone(entry.recipe);
    recipe.applies_to.parts = recipe.applies_to.parts.map((p) => (p === oldId ? newId : p)) as typeof recipe.applies_to.parts;
    for (const action of recipe.actions) {
      if (action.do === "add-component" && action.part === oldId) action.part = newId;
    }
    recipes.set(id, { fileName: entry.fileName, recipe });
  }
  return { ...library, partCards, recipes };
}

describe("Property 2: Order and name independence", () => {
  it("reordering parts and connections and exchanging from/to keeps the netlist and problems", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbInput, arbReorder, (plan, reorder) => {
        const base = checkPlan(plan, context);
        const changed: IGORPlan = structuredClone(plan);
        changed.parts = permute(plan.parts, reorder.partKeys) as IGORPlan["parts"];
        changed.connections = permute(plan.connections, reorder.connKeys).map((c, i) =>
          reorder.flips[i % reorder.flips.length] ? { ...c, from: c.to, to: c.from } : c,
        ) as IGORPlan["connections"];
        const other = checkPlan(changed, context);
        expect(other.netlist).toStrictEqual(base.netlist);
        expect(problemSet(other, changed)).toStrictEqual(problemSet(base, plan));
        expect(other.buildable).toBe(base.buildable);
      }),
      fcParams(),
    );
  });

  it("renaming a card id consistently changes only that id in the result", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbInput, fc.nat(1000), (plan, pick) => {
        const used = [...new Set(plan.parts.map((p) => p.part))].filter((id) => real.library.partCards.has(id)).sort();
        fc.pre(used.length > 0);
        const oldId = used[pick % used.length] as string;
        const renamedPlan: IGORPlan = structuredClone(plan);
        for (const part of renamedPlan.parts) if (part.part === oldId) part.part = RENAMED_ID;
        let renamedLibrary = renamedLibraries.get(oldId);
        if (renamedLibrary === undefined) {
          renamedLibrary = renameLibrary(real.library, oldId, RENAMED_ID);
          renamedLibraries.set(oldId, renamedLibrary);
        }
        const renamedContext = { library: renamedLibrary, validator: real.validator };
        const base = checkPlan(plan, context);
        const renamed = checkPlan(renamedPlan, renamedContext);
        // The new id is unique, so mapping it back is exact.
        const mappedBack = JSON.parse(JSON.stringify(renamed).split(RENAMED_ID).join(oldId)) as CheckResult;
        // `dataFrom` is a sorted set of ids, so a new id may take another place in it: compare as sets.
        const asSets = (r: CheckResult): unknown => ({
          ...r,
          problems: r.problems.map((p) => (p.dataFrom ? { ...p, dataFrom: [...p.dataFrom].sort() } : p)),
        });
        expect(asSets(mappedBack)).toStrictEqual(asSets(JSON.parse(JSON.stringify(base)) as CheckResult));
      }),
      fcParams(),
    );
  });
});
