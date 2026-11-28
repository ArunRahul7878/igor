import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkPlan } from "../../src/rules";
import { applyFault, arbRulePlan, FAULT_CLASSES } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 1: Determinism and plain-JSON results
/**
 * **Validates: Requirements 1.2, 19.5, 19.6**
 *
 * For any plan (valid or faulted), `checkPlan` called twice returns deeply equal results,
 * including the order of problems and gates, and the result survives a JSON round trip
 * unchanged and holds no undefined, function, symbol, bigint, non-finite number or cycle.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

/** Returns a description of the first non-plain-JSON value found, or null. */
function findNonJson(value: unknown, path: string, stack: object[]): string | null {
  if (value === null) return null;
  switch (typeof value) {
    case "string":
    case "boolean":
      return null;
    case "number":
      return Number.isFinite(value) ? null : `${path}: non-finite number`;
    case "object": {
      const obj = value as object;
      if (stack.includes(obj)) return `${path}: cycle`;
      stack.push(obj);
      try {
        if (Array.isArray(obj)) {
          for (let i = 0; i < obj.length; i++) {
            const found = findNonJson(obj[i], `${path}[${i}]`, stack);
            if (found) return found;
          }
        } else {
          const proto = Object.getPrototypeOf(obj);
          if (proto !== Object.prototype && proto !== null) return `${path}: non-plain object`;
          for (const [key, child] of Object.entries(obj)) {
            const found = findNonJson(child, `${path}.${key}`, stack);
            if (found) return found;
          }
        }
      } finally {
        stack.pop();
      }
      return null;
    }
    default:
      return `${path}: ${typeof value}`;
  }
}

const arbInput = arbRulePlan(real.library, 1).chain((plan) =>
  fc.tuple(fc.boolean(), fc.constantFrom(...FAULT_CLASSES), fc.nat(1000)).map(([faulted, kind, pick]) =>
    faulted ? applyFault(plan, kind, pick, real.library).plan : plan,
  ),
);

describe("Property 1: Determinism and plain-JSON results", () => {
  it("checkPlan twice is deep-equal and the result survives a JSON round trip", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbInput, (plan) => {
        const input = structuredClone(plan);
        const first = checkPlan(plan, context);
        const second = checkPlan(plan, context);
        expect(second).toStrictEqual(first);
        expect(plan, "checkPlan mutated its input").toStrictEqual(input);
        expect(findNonJson(first, "result", [])).toBeNull();
        expect(JSON.parse(JSON.stringify(first))).toStrictEqual(first);
      }),
      fcParams(),
    );
  });
});
