/**
 * Recipe condition evaluation (Requirements 14.2, 14.12).
 *
 * The predicate language is closed: always, all, any, not, and a fact test.
 * A fact that cannot be resolved is not guessed. The condition is evaluated
 * twice, once with every unresolved fact test taken as true and once as false,
 * and it holds when either evaluation is true. A `not` therefore cannot turn
 * "unknown" into "safe". `exists` and `missing` are the only operators that
 * give an absent fact a defined answer.
 */
import type { RecipeCondition } from "../../parts";
import { defaultSeverity } from "../problems";
import type { Problem } from "../types";
import type { FactView } from "./facts";

export interface ConditionResult {
  /** True when either evaluation (unresolved facts true, or false) is true. */
  holds: boolean;
  /** Names of the facts that could not be resolved, sorted, without repeats. */
  unresolved: string[];
}

type Leaf = Extract<RecipeCondition, { fact: string }>;

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) <= Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
  }
  return a === b;
}

function present(value: unknown): boolean {
  return value !== null && value !== undefined;
}

/** A fact test on a resolved value. Mismatched types compare as false. */
function test(op: Leaf["op"], actual: unknown, expected: unknown): boolean {
  switch (op) {
    case "eq":
      return sameValue(actual, expected);
    case "ne":
      return !sameValue(actual, expected);
    case "lt":
    case "le":
    case "gt":
    case "ge": {
      if (typeof actual !== "number" || typeof expected !== "number") return false;
      if (op === "lt") return actual < expected;
      if (op === "le") return actual <= expected;
      if (op === "gt") return actual > expected;
      return actual >= expected;
    }
    case "in":
      return Array.isArray(expected) && expected.some((item) => sameValue(actual, item));
    case "exists":
      return present(actual);
    case "missing":
      return !present(actual);
  }
}

function evaluate(
  condition: RecipeCondition,
  facts: FactView,
  assume: boolean,
  unresolved: Set<string>,
): boolean {
  if ("always" in condition) return true;
  // Every branch is evaluated (no short circuit) so all unresolved facts are reported.
  if ("all" in condition) {
    const parts = condition.all.map((c) => evaluate(c, facts, assume, unresolved));
    return parts.every((p) => p);
  }
  if ("any" in condition) {
    const parts = condition.any.map((c) => evaluate(c, facts, assume, unresolved));
    return parts.some((p) => p);
  }
  if ("not" in condition) {
    return !evaluate(condition.not, facts, assume, unresolved);
  }
  const result = facts.get(condition.fact);
  if (result.known) return test(condition.op, result.value, condition.value);
  // exists and missing give an absent fact a defined answer.
  if (condition.op === "exists") return false;
  if (condition.op === "missing") return true;
  unresolved.add(condition.fact);
  return assume;
}

/** Evaluates `condition` over `facts`. See the file comment for unresolved facts. */
export function evaluateCondition(condition: RecipeCondition, facts: FactView): ConditionResult {
  const unresolved = new Set<string>();
  const whenTrue = evaluate(condition, facts, true, unresolved);
  const whenFalse = evaluate(condition, facts, false, unresolved);
  return {
    holds: whenTrue || whenFalse,
    unresolved: [...unresolved].sort(),
  };
}

/** The `RECIPE_FACT_UNKNOWN` warning for a recipe whose `when` used unresolved facts (14.12). */
export function unknownFactProblem(
  recipeId: string,
  ref: string,
  unresolved: readonly string[],
): Problem {
  return {
    code: "RECIPE_FACT_UNKNOWN",
    severity: defaultSeverity("RECIPE_FACT_UNKNOWN"),
    refs: [ref],
    endpoints: [],
    message: `IGOR could not tell ${unresolved.join(", ")} for ${ref}, so it applied the rule for that part as if the answer could be either.`,
    reason: `Recipe "${recipeId}" has a condition on facts that are not known: ${unresolved.join(", ")}.`,
    rule: `recipe:${recipeId}`,
    fix: null,
  };
}
