import { describe, expect, it } from "vitest";
import { interval, withTolerance } from "./interval";
import { evaluateConstraint, resistorRange } from "./worst-case";
import type { ConstraintSpec } from "./worst-case";
import type { Corner } from "./corners";

// Worked example: HC-SR04 echo (5 V push-pull) into an ESP32 pin through a divider.
//
//   echo --- R1 2.2 kOhm ---+--- GPIO (tap)
//                           |
//                          R2 3.3 kOhm
//                           |
//                          GND
//
//   tap = Vrail * R2 / (R1 + R2)
//   Rail (VIN on USB): 4.3 V to 5.25 V. Resistors 5 %: R1 2.09..2.31 kOhm, R2 3.135..3.465 kOhm.
//
//   Highest tap: Vrail max, R1 low, R2 high
//     5.25 * 3.465 / (2.09 + 3.465) = 18.19125 / 5.555 = 3.274752 V  (about 3.275 V, rounded up)
//     Limit 3.6 V (abs_max_v): margin 3.6 - 3.275 = 0.325 V. Safe at every corner.
//
//   Lowest tap: Vrail min, R1 high, R2 low
//     4.3 * 3.135 / (2.31 + 3.135) = 13.4805 / 5.445 = 2.4758 V  (reported 2.476 V rounded down: 2.475757)
//     Limit 2.475 V (vih_min_v): margin 2.475757 - 2.475 = 0.000757 V, under 1 mV.
//     That is under 100 mV, so MARGIN_TIGHT.
//
//   With 1 % resistors: R1 2.178..2.222 kOhm, R2 3.267..3.333 kOhm
//     Lowest tap: 4.3 * 3.267 / (2.222 + 3.267) = 14.0481 / 5.489 = 2.5593 V
//     Margin 2.5593 - 2.475 = 0.0843 V = about 84 mV. Still under 100 mV, so still MARGIN_TIGHT,
//     but the margin is 100 times wider.
//     Highest tap: 5.25 * 3.333 / (2.178 + 3.333) = 17.49825 / 5.511 = 3.1753 V.

const VRAIL = interval(4.3, 5.25);
const ABS_MAX_V = 3.6;
const VIH_MIN_V = 2.475;
const R1_OHM = 2200;
const R2_OHM = 3300;

function dividerSpecs(tolerancePct: number): { high: ConstraintSpec; low: ConstraintSpec } {
  const r1 = resistorRange(R1_OHM, tolerancePct).range;
  const r2 = resistorRange(R2_OHM, tolerancePct).range;
  const quantities = [
    { name: "vrail", range: VRAIL },
    { name: "r1", range: r1 },
    { name: "r2", range: r2 },
  ];
  const tap = (c: Corner): number => (c.vrail * c.r2) / (c.r1 + c.r2);
  const common = {
    ref: "U1",
    quantities,
    evaluate: tap,
    unit: "V" as const,
    rule: "test",
    what: "the voltage on board.D19",
    widenHint: "Use 1 % resistors to widen it.",
  };
  return {
    high: {
      ...common,
      id: "divider-high",
      kind: "safety",
      direction: "max",
      limit: ABS_MAX_V,
      code: "LEVEL_5V_ON_3V3",
    },
    low: {
      ...common,
      id: "divider-low",
      kind: "function",
      direction: "min",
      limit: VIH_MIN_V,
      code: "LEVEL_TOO_LOW",
    },
  };
}

describe("worst case: HC-SR04 echo divider, 2.2 k over 3.3 k", () => {
  it("5 % resistors: tap 2.476 to 3.275 V, safe at every corner", () => {
    const { high } = dividerSpecs(5);
    const ev = evaluateConstraint(high);
    expect(ev.violated).toBe(false);
    expect(ev.report.worst).toBeCloseTo(3.275, 3);
    expect(ev.report.worst).toBeGreaterThanOrEqual(3.27475); // rounds up, never below the true 3.274752
    expect(ev.report.margin).toBeCloseTo(0.325, 3);
    expect(ev.problems).toEqual([]);
  });

  it("5 % resistors: logic-high margin is under 1 mV and reports MARGIN_TIGHT with a 1 % hint", () => {
    const { low } = dividerSpecs(5);
    const ev = evaluateConstraint(low);
    expect(ev.violated).toBe(false);
    expect(ev.report.worst).toBeCloseTo(2.4757, 3);
    expect(ev.report.margin).toBeGreaterThan(0);
    expect(ev.report.margin).toBeLessThan(0.001);
    expect(ev.tight).toBe(true);
    expect(ev.problems).toHaveLength(1);
    expect(ev.problems[0].code).toBe("MARGIN_TIGHT");
    expect(ev.problems[0].severity).toBe("info");
    expect(ev.problems[0].message).toContain("1 % resistors");
    // The worst corner is: rail at its minimum, R1 high, R2 low.
    expect(ev.report.corner.vrail).toBe(4.3);
    expect(ev.report.corner.r1).toBeCloseTo(2310, 6);
    expect(ev.report.corner.r2).toBeCloseTo(3135, 6);
  });

  it("1 % resistors: margin widens to about 84 mV", () => {
    const { low, high } = dividerSpecs(1);
    const ev = evaluateConstraint(low);
    expect(ev.report.worst).toBeCloseTo(2.5593, 3);
    expect(ev.report.margin).toBeCloseTo(0.0843, 3);
    expect(evaluateConstraint(high).report.worst).toBeCloseTo(3.1753, 3);
  });

  it("a divider of 1.0 k over 3.3 k breaks the 3.6 V limit and is a blocker naming the corner", () => {
    // R1 1.0 k low = 950, R2 3.3 k high = 3465, rail 5.25 V:
    // 5.25 * 3465 / (950 + 3465) = 18191.25 / 4415 = 4.12 V, above 3.6 V.
    const r1 = resistorRange(1000, 5).range;
    const r2 = resistorRange(3300, 5).range;
    const spec: ConstraintSpec = {
      id: "bad-divider",
      kind: "safety",
      ref: "U1",
      quantities: [
        { name: "vrail", range: VRAIL },
        { name: "r1", range: r1 },
        { name: "r2", range: r2 },
      ],
      evaluate: (c) => (c.vrail * c.r2) / (c.r1 + c.r2),
      direction: "max",
      limit: ABS_MAX_V,
      unit: "V",
      code: "LEVEL_5V_ON_3V3",
      rule: "test",
      what: "the voltage on board.D19",
    };
    const ev = evaluateConstraint(spec);
    expect(ev.violated).toBe(true);
    expect(ev.report.worst).toBeCloseTo(4.12, 2);
    expect(ev.problems[0].severity).toBe("blocker");
    expect(ev.problems[0].reason).toContain("vrail = 5.25");
  });
});

// Worked example: red LED on a 3.3 V pin with a 220 Ohm series resistor, resistor 5 %.
//
//   I = (Vsupply - Vf) / R
//   Supply: 3V3 rail 3.2 to 3.4 V. Forward voltage 1.6 to 2.5 V. R 220 Ohm +-5 % = 209..231 Ohm.
//
//   Highest current: Vsupply 3.4, Vf 1.6, R 209
//     (3.4 - 1.6) / 209 = 1.8 / 209 = 8.612 mA. Limit 12 mA (design_limit_ma): margin 3.388 mA. Safe.
//
//   Lowest current: Vsupply 3.2, Vf 2.5, R 231
//     (3.2 - 2.5) / 231 = 0.7 / 231 = 3.030 mA. Above the 1 mA "too dim" limit by 2.03 mA.
//
//   A 100 Ohm resistor would give (3.4 - 1.6) / 95 = 18.95 mA at the worst corner: a blocker.
describe("worst case: LED series resistor at 3.3 V", () => {
  const supply = interval(3.2, 3.4);
  const vf = interval(1.6, 2.5);
  const DESIGN_LIMIT_MA = 12;
  const DIM_LIMIT_MA = 1;

  function ledSpec(
    nominalOhm: number,
    direction: "max" | "min",
    limit: number,
    kind: "safety" | "function",
  ): ConstraintSpec {
    return {
      id: `led-${direction}-${nominalOhm}`,
      kind,
      ref: "LED1",
      quantities: [
        { name: "supply", range: supply },
        { name: "vf", range: vf },
        { name: "r", range: withTolerance(nominalOhm, 5) },
      ],
      evaluate: (c) => ((c.supply - c.vf) / c.r) * 1000,
      direction,
      limit,
      unit: "mA",
      code: direction === "max" ? "SERIES_RESISTOR_MISSING" : "LED_TOO_DIM",
      rule: "test",
      what: "the current through LED1",
    };
  }

  it("220 Ohm: highest current is 8.612 mA, within 12 mA", () => {
    const ev = evaluateConstraint(ledSpec(220, "max", DESIGN_LIMIT_MA, "safety"));
    expect(ev.violated).toBe(false);
    expect(ev.report.worst).toBeCloseTo(8.612, 3);
    expect(ev.report.margin).toBeCloseTo(3.388, 3);
    expect(ev.report.corner).toEqual({ supply: 3.4, vf: 1.6, r: expect.closeTo(209, 6) });
  });

  it("220 Ohm: lowest current is 3.030 mA, bright enough", () => {
    const ev = evaluateConstraint(ledSpec(220, "min", DIM_LIMIT_MA, "function"));
    expect(ev.violated).toBe(false);
    expect(ev.report.worst).toBeCloseTo(3.03, 2);
    expect(ev.report.margin).toBeCloseTo(2.03, 2);
  });

  it("100 Ohm: highest current is 18.95 mA, a blocker", () => {
    const ev = evaluateConstraint(ledSpec(100, "max", DESIGN_LIMIT_MA, "safety"));
    expect(ev.violated).toBe(true);
    expect(ev.report.worst).toBeCloseTo(18.947, 2);
    expect(ev.problems[0].severity).toBe("blocker");
  });
});
