import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan, Library } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import type { Problem } from "../../src/rules/types";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 23: Missing data never removes a blocker
// **Validates: Requirements 18.1, 18.3, 18.4, 8.11**

const real = loadRealLibrary();

/** Limit-relevant card fields: a path into the card, applied only when the value is present and non-null. */
const FIELDS: readonly (readonly string[])[] = [
  ["electrical", "current_ma", "typ"],
  ["electrical", "current_ma", "max"],
  ["electrical", "current_ma", "idle"],
  ["electrical", "logic", "tolerant_5v"],
  ["electrical", "logic", "output_high_max_v"],
  ["electrical", "logic", "input_high_min_v"],
  ["electrical", "supply", "abs_max_v"],
  ["interface", "forward_voltage_v"],
  ["interface", "current_ma"],
  ["interface", "tolerance_pct"],
];

function readPath(root: unknown, path: readonly string[]): unknown {
  let node: unknown = root;
  for (const key of path) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

/** Sets the field to null; returns false when it is absent or already null. */
function nullField(card: IGORPartCard, path: readonly string[]): boolean {
  const parent = readPath(card, path.slice(0, -1));
  const leaf = path[path.length - 1] as string;
  if (parent === null || typeof parent !== "object") return false;
  const value = (parent as Record<string, unknown>)[leaf];
  if (value === undefined || value === null) return false;
  (parent as Record<string, unknown>)[leaf] = null;
  return true;
}

const blockers = (problems: readonly Problem[]): Problem[] => problems.filter((p) => p.severity === "blocker");
const key = (p: Problem): string => `${p.code}|${[...p.refs].sort().join(",")}`;

describe("Property 23: missing data never removes a blocker", () => {
  it("nulling limit-relevant card fields keeps every blocker or fails closed with DATA_MISSING naming the field", () => {
    let nulled = 0;
    fc.assert(
      fc.property(
        arbRulePlan(real.library, 1),
        fc.array(fc.tuple(fc.nat(50), fc.nat(FIELDS.length - 1)), { minLength: 1, maxLength: 3 }),
        (plan: IGORPlan, picks) => {
          const ids = [...new Set(plan.parts.map((p) => p.part))].filter((id) => real.library.partCards.has(id));
          fc.pre(ids.length > 0);
          const partCards = new Map(real.library.partCards);
          const touched: { card: string; field: string }[] = [];
          for (const [pickCard, pickField] of picks) {
            const id = ids[pickCard % ids.length] as string;
            const entry = partCards.get(id);
            if (entry === undefined) continue;
            const card = structuredClone(entry.card);
            const path = FIELDS[pickField] as readonly string[];
            if (nullField(card, path)) {
              partCards.set(id, { ...entry, card });
              touched.push({ card: id, field: path.join(".") });
            }
          }
          fc.pre(touched.length > 0);
          nulled += 1;

          const context = { validator: real.validator };
          const before = checkPlan(plan, { ...context, library: real.library });
          const after = checkPlan(plan, { ...context, library: { ...real.library, partCards } as Library });

          const afterBlockers = blockers(after.problems);
          const afterKeys = new Set(afterBlockers.map(key));
          const missing = afterBlockers.filter((p) => p.code === "DATA_MISSING");
          const missingText = missing.map((p) => `${p.message} ${p.reason}`);

          for (const blocker of blockers(before.problems)) {
            if (afterKeys.has(key(blocker))) continue;
            // The blocker changed shape: it must have been replaced by a DATA_MISSING on one of the nulled fields.
            const mentions = (text: string): boolean =>
              touched.some((t) => text.includes(t.field) || text.includes(t.field.split(".").pop() as string));
            const named = missingText.some(mentions);
            expect({ lost: key(blocker), touched, named }).toMatchObject({ named: true });
          }
          if (!before.buildable) expect(after.buildable).toBe(false);
        },
      ),
      fcParams(),
    );
    expect(nulled).toBeGreaterThan(0);
  }, 60_000);
});
