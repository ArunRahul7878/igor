/**
 * Spec planner task 4.4 (modules). Validates: Requirements 6.2, 6.3.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan } from "../../../tests/property/helpers/example-plans";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { IGORPlan } from "../../parts";
import { resolvePlan } from "../../rules";
import type { ResolvedPlan } from "../../rules";
import { groupModules, hostsOf } from "./group";

const real = loadRealLibrary();

function resolve(plan: IGORPlan): ResolvedPlan {
  const r = resolvePlan(plan, real.library).resolved;
  if (r === null) throw new Error("plan did not resolve");
  return r;
}

/** HX711 with a 4-wire load cell on channel A, built from the real cards (not a buildable plan; grouping only). */
type Part = IGORPlan["parts"][number];
type Connection = IGORPlan["connections"][number];

function scale(extra: { parts: Part[]; connections: Connection[] } = { parts: [], connections: [] }): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "HX711 and load cell",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [{ ref: "U1", part: "hx711" }, { ref: "LC1", part: "load-cell-4wire" }, ...extra.parts],
    connections: [
      { from: "U1.VCC", to: "board.3V3" },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.DT", to: "board.D19" },
      { from: "U1.SCK", to: "board.D18" },
      { from: "LC1.E+", to: "U1.E+" },
      { from: "LC1.E-", to: "U1.E-" },
      { from: "LC1.A+", to: "U1.A+" },
      { from: "LC1.A-", to: "U1.A-" },
      ...extra.connections,
    ],
  } as IGORPlan;
}

describe("groupModules", () => {
  it("puts the load cell (a passive bridge) in the module of the HX711 that hosts it, host first", () => {
    const resolved = resolve(scale());
    expect(hostsOf(resolved).get("LC1")).toBe("U1");
    expect(groupModules(resolved)).toEqual([{ leadRef: "U1", refs: ["U1", "LC1"] }]);
  });

  it("orders the host's module before the guest's module even when the guest joined a lower ref (6.3)", () => {
    // LC1 also shares a signal net with A1 (a lower ref than U1), so LC1 joins A1's module;
    // U1 hosts LC1, so U1's module still comes first.
    const resolved = resolve(
      scale({
        parts: [{ ref: "A1", part: "led-5mm", variant: "red" }],
        connections: [
          { from: "A1.A", to: "U1.A+" },
          { from: "A1.K", to: "board.GND" },
        ],
      }),
    );
    const modules = groupModules(resolved);
    expect(modules.map((m) => m.leadRef)).toEqual(["U1", "A1"]);
    expect(modules[1].refs).toEqual(["A1", "LC1"]);
  });

  it("gives each LED its resistor and keeps a divider with the part it touches", () => {
    expect(groupModules(resolve(buildablePlan(examplePlan("blink-button"))))).toEqual([
      { leadRef: "LED1", refs: ["LED1", "R1"] },
      { leadRef: "SW1", refs: ["SW1"] },
    ]);
    expect(groupModules(resolve(examplePlan("ultrasonic-distance")))).toEqual([
      { leadRef: "LED1", refs: ["LED1", "R3"] },
      { leadRef: "U1", refs: ["U1", "R1", "R2"] },
    ]);
  });

  it("puts a passive that touches only rails and board pins in the lowest-ref module sharing a rail with it", () => {
    // servo-pot: C1 sits across VIN and GND, RV1 between 3V3, GND and an analog pin.
    const modules = groupModules(resolve(buildablePlan(examplePlan("servo-pot"))));
    expect(modules).toEqual([{ leadRef: "M1", refs: ["M1", "C1", "RV1"] }]);
  });

  it("does not depend on the order of the plan's arrays", () => {
    const plan = examplePlan("plant-alarm");
    const reversed = { ...plan, parts: [...plan.parts].reverse(), connections: [...plan.connections].reverse() } as IGORPlan;
    expect(groupModules(resolve(reversed))).toEqual(groupModules(resolve(plan)));
  });
});
