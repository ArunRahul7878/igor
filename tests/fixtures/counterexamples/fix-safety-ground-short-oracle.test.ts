import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../../src/parts";
import { applyFixes, checkPlan } from "../../../src/rules";
import type { CheckResult } from "../../../src/rules/types";
import { loadRealLibrary } from "../../property/helpers/real-library";

// Counterexample found by tests/property/p04-fix-safety.property.test.ts
// (Feature: rules-and-recipes, Property 12), seed 1183171846, path "142:17".
// Shrunk input: the plan below. An injected fault ties U1.GND (BME280) to board.3V3 and
// board.GND, so the ground net also holds the 3V3 rail. HC-SR04 Echo is on RX2 with no divider.
// checkPlan offers the divider fix (R3 2k2 from Echo to RX2, R4 3k3 from RX2 to GND).
// Wrong: the test oracle, not the code. Its rail lookup gave "no rail" for a net holding two
// rails, so it dropped R4 and saw RX2 at Echo's 5.25 V. Fix (oracle): ground sets a net to 0 V
// even with a rail shorted onto it; the short is its own blocker (SUPPLY_SHORT).
// This test pins that the code still reports the short and that the divider is safe with R4 at 0 V.
const PLAN = {
  igor_plan: "1.0",
  title: "Generated rule plan",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: true,
  parts: [
    { ref: "U1", part: "bme280", variant: "gy-4pin-5v" },
    { ref: "U2", part: "hc-sr04", variant: "hc-sr04-5v" },
    { ref: "R1", part: "resistor", value: "2.2k" },
    { ref: "R2", part: "resistor", value: "2.2k" },
  ],
  connections: [
    { from: "U1.GND", to: "board.3V3" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.SCL", to: "board.D22" },
    { from: "U1.SDA", to: "board.D21" },
    { from: "U2.VCC", to: "board.VIN" },
    { from: "U2.Trig", to: "board.D4" },
    { from: "U2.Echo", to: "board.RX2" },
    { from: "U2.GND", to: "board.GND" },
    { from: "board.D27", to: "R1.1" },
    { from: "R1.2", to: "board.GND" },
    { from: "board.D14", to: "R2.1" },
    { from: "R2.2", to: "board.3V3" },
  ],
  source: { kind: "human" },
} as unknown as IGORPlan;

describe("counterexample: fix safety oracle with a rail shorted to ground", () => {
  it("reports the short and offers a divider that keeps RX2 below abs_max_v with the bottom at 0 V", () => {
    const real = loadRealLibrary();
    const board = real.boards[0];
    const result = checkPlan(PLAN, { library: real.library, validator: real.validator });
    expect(result.problems.some((p) => p.code === "SUPPLY_SHORT")).toBe(true);
    const fix = result.problems.find((p) => p.code === "LEVEL_5V_ON_3V3")?.fix;
    expect(fix).toBeTruthy();
    const fixed = applyFixes(PLAN, { problems: [{ fix }] } as unknown as CheckResult);
    const added = fixed.parts.filter((p) => !PLAN.parts.some((q) => q.ref === p.ref));
    expect(added.map((p) => p.value).sort()).toEqual(["2k2", "3k3"]);
    // Worst corner: Echo at VIN max 5.25 V, top 2.2k at -5 %, bottom 3.3k at +5 %, bottom end at 0 V.
    // 5.25 * 3465 / (2090 + 3465) = 3.275 V, below 3.6 V.
    const vin = board.power.rails.find((r) => r.provides === "5V");
    const top = 2200 * 0.95;
    const bottom = 3300 * 1.05;
    const tap = ((vin?.max_v ?? Number.NaN) * bottom) / (top + bottom);
    expect(tap).toBeLessThanOrEqual(board.gpio_electrical.abs_max_v);
  });
});
