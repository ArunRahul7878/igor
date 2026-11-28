import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateConstraint } from "../../src/rules/worst-case";
import type { ConstraintSpec } from "../../src/rules/worst-case";
import { fcParams } from "./helpers/fc-config";

// Feature: rules-and-recipes, Property 11: P4, interval soundness against a brute-force oracle
// **Validates: Requirements 13.1, 13.2, 13.3, 13.4**
//
// Oracle: a plain loop over the 2^n bit masks. Bit i of the mask picks the min or max
// of quantity i. It does not import corners.ts and does not call the analyzer.

interface Range {
  min: number;
  max: number;
}

type Formula = (v: readonly number[]) => number;

const FORMULAS: Record<"divider" | "led" | "series", { names: string[]; f: Formula }> = {
  // supply, r1, r2: tap voltage of a resistor divider
  divider: { names: ["vs", "r1", "r2"], f: (v) => (v[0] * v[2]) / (v[1] + v[2]) },
  // supply, forward voltage, resistor: LED current in mA
  led: { names: ["vs", "vf", "r"], f: (v) => ((v[0] - v[1]) / v[2]) * 1000 },
  // supply, r1, r2, r3: current through three series resistors in mA
  series: { names: ["vs", "r1", "r2", "r3"], f: (v) => (v[0] / (v[1] + v[2] + v[3])) * 1000 },
};

function bruteForce(ranges: readonly Range[], f: Formula): number[] {
  const values: number[] = [];
  for (let mask = 0; mask < 2 ** ranges.length; mask++) {
    const point = ranges.map((r, i) => (Math.floor(mask / 2 ** i) % 2 === 1 ? r.max : r.min));
    values.push(f(point));
  }
  return values;
}

const arbNominalRange = (lo: number, hi: number): fc.Arbitrary<Range> =>
  fc
    .record({
      nominal: fc.integer({ min: lo, max: hi }),
      tolPct: fc.integer({ min: 0, max: 40 }).map((t) => t / 2),
    })
    .map(({ nominal, tolPct }) => ({
      min: nominal * (1 - tolPct / 100),
      max: nominal * (1 + tolPct / 100),
    }));

const arbSupply: fc.Arbitrary<Range> = fc
  .record({ lo: fc.integer({ min: 100, max: 500 }), span: fc.integer({ min: 0, max: 300 }) })
  .map(({ lo, span }) => ({ min: lo / 100, max: (lo + span) / 100 }));

const arbCase = fc
  .constantFrom<keyof typeof FORMULAS>("divider", "led", "series")
  .chain((kind) => {
    const names = FORMULAS[kind].names;
    const arbs = names.map((name) => {
      if (name === "vs") return arbSupply;
      if (name === "vf") return fc.integer({ min: 15, max: 35 }).chain((v) =>
        fc.integer({ min: 0, max: 30 }).map((d) => ({ min: v / 10 - d / 100, max: v / 10 + d / 100 })),
      );
      return arbNominalRange(100, 100000);
    });
    return fc.record({
      kind: fc.constant(kind),
      ranges: fc.tuple(...arbs),
      direction: fc.constantFrom<"max" | "min">("max", "min"),
      limitFactor: fc.integer({ min: 50, max: 150 }),
      safety: fc.boolean(),
    });
  });

describe("worst-case analyzer, interval soundness", () => {
  it("matches a brute-force corner loop", () => {
    fc.assert(
      fc.property(arbCase, ({ kind, ranges, direction, limitFactor, safety }) => {
        const { names, f } = FORMULAS[kind];
        const values = bruteForce(ranges, f);
        const trueMax = Math.max(...values);
        const trueMin = Math.min(...values);
        const trueWorst = direction === "max" ? trueMax : trueMin;
        const limit = (trueWorst * limitFactor) / 100;

        const spec: ConstraintSpec = {
          id: "oracle-case",
          kind: safety ? "safety" : "function",
          quantities: names.map((name, i) => ({ name, range: { min: ranges[i].min, max: ranges[i].max } })),
          evaluate: (corner) => f(names.map((n) => corner[n])),
          direction,
          limit,
          unit: "V",
          code: "TEST_LIMIT",
          rule: "test",
          what: "the value under test",
        };
        const out = evaluateConstraint(spec);

        // Interval contains the value at every corner.
        for (const v of values) {
          expect(v).toBeGreaterThanOrEqual(out.range.min);
          expect(v).toBeLessThanOrEqual(out.range.max);
        }

        // Reported worst value is the brute-force extreme, rounded toward safety (6 decimals).
        const tol = 2e-6 + Math.abs(trueWorst) * 1e-9;
        expect(Math.abs(out.report.worst - trueWorst)).toBeLessThanOrEqual(tol);
        if (direction === "max") expect(out.report.worst).toBeGreaterThanOrEqual(trueWorst);
        else expect(out.report.worst).toBeLessThanOrEqual(trueWorst);

        // Limit violation at any corner is reported, and a safety violation is a blocker.
        // A margin of one rounding step (1e-6) either way is treated as undecided, not skipped silently:
        // anything beyond it must be flagged.
        const violatedTrue = direction === "max" ? trueMax > limit + tol : trueMin < limit - tol;
        const clearlyInside = direction === "max" ? trueMax < limit - tol * 2 : trueMin > limit + tol * 2;
        const blockers = out.problems.filter((p) => p.severity === "blocker");
        if (violatedTrue) {
          expect(out.violated).toBe(true);
          if (safety) expect(blockers.length).toBeGreaterThanOrEqual(1);
        }
        if (clearlyInside) {
          expect(out.violated).toBe(false);
          expect(blockers).toHaveLength(0);
        }
        if (!safety) expect(blockers).toHaveLength(0);
      }),
      fcParams(),
    );
  });
});
