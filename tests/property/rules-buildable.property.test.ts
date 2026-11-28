import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { ALL_PROBLEM_CODES, PROBLEM_CODES } from "../../src/rules/problems";
import { applyFault, arbRulePlan, FAULT_CLASSES } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 22: Buildable exactly when no blocker, and well-formed problems
/**
 * **Validates: Requirements 17.1, 17.2, 17.12**
 *
 * For any plan (valid, faulted, refused or schema-invalid):
 *  - `buildable` is true exactly when the result holds no blocker;
 *  - every problem has a stable code from PROBLEM_CODES, a severity that code allows, a
 *    location (refs or endpoints), a plain message of at most two sentences, a reason and a
 *    rule id;
 *  - a refusal (REFUSED_*) carries no fix, and when any refusal applies, only refusals come back.
 *
 * Oracle: counts blockers straight from the returned list and counts sentences with a
 * regular expression written here. It does not call any rule code.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const KNOWN = new Set<string>(ALL_PROBLEM_CODES);
const SEVERITIES = new Set(["blocker", "warning", "info"]);

function sentenceCount(text: string): number {
  return (text.match(/[.!?](?=\s|$)/g) ?? []).length;
}

type Shape = "valid" | "faulted" | "refused-voltage" | "invalid-schema" | "invalid-junk";

const arbInput: fc.Arbitrary<{ shape: Shape; input: unknown }> = arbRulePlan(real.library).chain((plan) =>
  fc
    .tuple(
      fc.constantFrom<Shape>("valid", "faulted", "faulted", "refused-voltage", "invalid-schema", "invalid-junk"),
      fc.constantFrom(...FAULT_CLASSES),
      fc.nat(1000),
      fc.integer({ min: 13, max: 400 }),
      fc.jsonValue(),
    )
    .map(([shape, kind, pick, volts, junk]): { shape: Shape; input: unknown } => {
      switch (shape) {
        case "valid":
          return { shape, input: plan };
        case "faulted":
          return { shape, input: applyFault(plan, kind, pick, real.library).plan };
        case "refused-voltage": {
          const draft = structuredClone(plan) as IGORPlan;
          draft.power = { ...(draft.power ?? {}), external_v: volts } as IGORPlan["power"];
          return { shape, input: draft };
        }
        case "invalid-schema": {
          const draft = structuredClone(plan) as unknown as Record<string, unknown>;
          delete draft.parts;
          return { shape, input: draft };
        }
        case "invalid-junk":
          return { shape, input: junk };
      }
    }),
);

describe("Property 22: Buildable exactly when no blocker, and well-formed problems", () => {
  it("buildable iff no blocker; every problem is well-formed; refusals carry no fix", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbInput, ({ shape, input }) => {
        const result = checkPlan(input, context);
        const blockers = result.problems.filter((problem) => problem.severity === "blocker");
        expect(result.buildable, `shape ${shape}`).toBe(blockers.length === 0);

        for (const problem of result.problems) {
          const where = `${shape} ${problem.code}`;
          expect(problem.code, `${where}: code is not UPPER_SNAKE`).toMatch(/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/);
          expect(SEVERITIES.has(problem.severity), `${where}: bad severity`).toBe(true);
          if (problem.rule.startsWith("recipe:")) {
            // problems.ts: recipes may raise codes of their own; those are not listed in PROBLEM_CODES.
            expect(KNOWN.has(problem.code), `${where}: recipe code shadows a listed code`).toBe(false);
          } else {
            expect(KNOWN.has(problem.code), `${where}: code not in PROBLEM_CODES`).toBe(true);
            const allowed = PROBLEM_CODES[problem.code as keyof typeof PROBLEM_CODES] as readonly string[];
            expect(allowed.includes(problem.severity), `${where}: severity ${problem.severity} not allowed`).toBe(true);
          }

          // Location: refs or endpoints. A schema-invalid plan has no parts or pins to name, so
          // PLAN_INVALID is located by the JSON path of the first failure, which its message states
          // ("... at <path>: ..."). Every other code must name a ref or an endpoint.
          if (problem.code === "PLAN_INVALID") {
            expect(problem.message, `${where}: no path in message`).toMatch(/ at \S*:/);
          } else {
            expect(problem.refs.length + problem.endpoints.length, `${where}: no location`).toBeGreaterThan(0);
          }

          const message = problem.message.trim();
          expect(message.length, `${where}: empty message`).toBeGreaterThan(0);
          expect(message, `${where}: message is the bare code`).not.toBe(problem.code);
          expect(message, `${where}: message holds a raw code`).not.toMatch(/\b[A-Z]{3,}(?:_[A-Z0-9]+)+\b/);
          expect(sentenceCount(message), `${where}: more than two sentences: ${message}`).toBeLessThanOrEqual(2);
          expect(problem.reason.length, `${where}: empty reason`).toBeGreaterThan(0);
          expect(problem.rule.length, `${where}: empty rule id`).toBeGreaterThan(0);
        }

        const refusals = result.problems.filter((problem) => problem.code.startsWith("REFUSED_"));
        for (const refusal of refusals) expect(refusal.fix, `${refusal.code} carries a fix`).toBeNull();
        if (refusals.length > 0) {
          expect(result.problems.length, "refusal returned with other problems").toBe(refusals.length);
          expect(result.buildable).toBe(false);
        }
      }),
      fcParams(),
    );
  });

  it("the generator reaches every shape (generator sanity)", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(arbInput, ({ shape, input }) => {
        const result = checkPlan(input, context);
        if (shape === "refused-voltage" && result.problems.some((p) => p.code === "REFUSED_VOLTAGE")) seen.add(shape);
        else if (shape.startsWith("invalid") && result.problems.some((p) => p.code === "PLAN_INVALID")) seen.add(shape);
        else seen.add(shape);
      }),
      { numRuns: 300 },
    );
    expect(seen.size).toBe(5);
  });
});
