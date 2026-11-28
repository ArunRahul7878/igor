/**
 * Counterexample from tests/property/p05-gate-phases.property.test.ts (Property 18, data side of P5).
 * Seed -870935132 (real cards), path "0:0:0:3:1:1:1:1:1:1:1:1"; also found with every card imported
 * (seed -1761117494). Shrunk input: BME280 (gy-6pin-3v3) on I2C plus HX711 (green-xfw) on D27/D26,
 * wifi false. The gate `recipe:hx711:U2:hx711-bridge-midpoint` has phase `powered` and carries
 * `protects_against: ["missing-wire", "wrong-row"]`. Design (Property 18, generate.ts header) says a
 * powered or self-test gate never carries a protection claim. Cause: `applyAddGate` in
 * src/rules/recipes/actions.ts copies `protects_against` from the recipe without the phase filter
 * that `GateGenerator.add` applies.
 *
 * Fixed: `withPhaseProtection` in src/rules/gates/generate.ts drops `protects_against` for any
 * phase other than part-alone or unpowered; `applyAddGate` calls it. Before the fix this test
 * listed `recipe:hx711:U2:hx711-bridge-midpoint` in `bad`.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../property/helpers/real-library";
import type { IGORPlan } from "../../../src/parts";
import { checkPlan } from "../../../src/rules";

const real = loadRealLibrary();

const plan = {
  igor_plan: "1.0",
  title: "Generated rule plan",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: false,
  parts: [
    { ref: "U1", part: "bme280", variant: "gy-6pin-3v3" },
    { ref: "U2", part: "hx711", variant: "green-xfw" },
  ],
  connections: [
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.SCL", to: "board.D22" },
    { from: "U1.SDA", to: "board.D21" },
    { from: "U2.GND", to: "board.GND" },
    { from: "U2.DT", to: "board.D27" },
    { from: "U2.SCK", to: "board.D26" },
    { from: "U2.VCC", to: "board.3V3" },
  ],
  source: { kind: "human" },
} as IGORPlan;

describe("counterexample: recipe gate in a powered phase claims protection", () => {
  it("no powered or self-test gate carries protects_against", () => {
    const result = checkPlan(plan, { library: real.library, validator: real.validator });
    const bad = result.gates
      .filter((g) => (g.phase === "powered" || g.phase === "self-test") && (g.check.protects_against?.length ?? 0) > 0)
      .map((g) => g.id);
    expect(bad).toEqual([]);
  });

  it("the HX711 recipe gate exists, is powered, and has no protection claim", () => {
    const result = checkPlan(plan, { library: real.library, validator: real.validator });
    const gate = result.gates.find((g) => g.id === "recipe:hx711:U2:hx711-bridge-midpoint");
    expect(gate?.phase).toBe("powered");
    expect(gate?.check.protects_against ?? []).toEqual([]);
  });
});
