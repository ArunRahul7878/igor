import { describe, expect, it } from "vitest";
import { evaluateConstraint } from "../../../src/rules/worst-case";

// Counterexample found by tests/property/p04-worst-case.property.test.ts
// (Feature: rules-and-recipes, Property 11), seed 1542502992, path "62:9:10:16:1:4:0:0:0:1:1:1".
// Shrunk input: LED current (vs - vf) / r * 1000, vs = 1 V, vf in [1.67, 1.73] V, r = 100 ohm,
// direction "max", limit = 0.5 * worst, function constraint.
// Wrong: the reported range ended at -6.7 while the corner value was -6.699999999999999.
// The range was one unit in the last place too small, so it did not contain every corner value.
// Fix: evaluateConstraint never lets rounding move a reported bound inside the raw corner extreme.
describe("counterexample: range must contain every corner value", () => {
  it("keeps the raw corner extreme inside the reported range", () => {
    const f = (vs: number, vf: number, r: number) => ((vs - vf) / r) * 1000;
    const out = evaluateConstraint({
      id: "led-current",
      kind: "function",
      quantities: [
        { name: "vs", range: { min: 1, max: 1 } },
        { name: "vf", range: { min: 1.67, max: 1.73 } },
        { name: "r", range: { min: 100, max: 100 } },
      ],
      evaluate: (c) => f(c.vs, c.vf, c.r),
      direction: "max",
      limit: -3.35,
      unit: "V",
      code: "TEST_LIMIT",
      rule: "test",
      what: "the value under test",
    });
    // The exact bad value: the raw corner at vf = 1.67 is one ulp above -6.7. The old range
    // ended at -6.7, which is below it.
    expect(f(1, 1.67, 100)).toBe(-6.699999999999999);
    expect(out.range.max).toBeGreaterThanOrEqual(-6.699999999999999);
    for (const vf of [1.67, 1.73]) {
      const v = f(1, vf, 100);
      expect(v).toBeGreaterThanOrEqual(out.range.min);
      expect(v).toBeLessThanOrEqual(out.range.max);
    }
    expect(out.report.worst).toBeGreaterThanOrEqual(f(1, 1.67, 100));
  });
});
