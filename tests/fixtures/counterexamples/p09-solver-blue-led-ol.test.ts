/**
 * Counterexample from tests/property/p09-gate-readings-solver.property.test.ts (spec 5,
 * virtual-lab, Property 2, P9 solver form). Found by lab-2 on 2026-11-29, seed 604529350,
 * path "34:0:0:3:3:3:3:3:3", shrunk to: an LED in the `blue-white` variant.
 *
 * The planner's part-alone gate `card:LED1:polarity` expects a diode-mode reading of 2.4 to 3.4 V
 * (the LED card's `expect_by_variant["blue-white"]`). The lab's meter reads OL: it drives at most
 * METER_OPEN_V (3 V, a typical hand-held meter) and the blue-white variant's forward voltage is
 * 2.8 to 3.6 V (typ 3.1), so the lab's LED does not conduct on its test. The card says as much in
 * the gate's own `if_fail`: "a blue/white LED on a meter whose diode test voltage is too low".
 *
 * Which side is wrong? Neither, from first principles: whether this gate reads a value or OL
 * depends on the meter's open-circuit voltage, which is the person's, not the plan's. The lab models
 * one typical meter and says so; the gate's band is right for a meter that reaches about 3 V
 * at 1 mA. (The lab uses the card's forward voltage, which is quoted near the rated current,
 * as the knee at the 1 mA test current; a real LED needs a little less at 1 mA. No card number
 * says how much, so the lab does not guess.) The property counts this class (`meterLimited`) and does
 * not compare it. Left for the director: whether the card's gate should say "OL is normal on some
 * meters" for blue and white, or a second reading class.
 */
import { describe, expect, it } from "vitest";
import { METER_OPEN_V, readGate } from "../../../src/lab";
import type { IGORPlan } from "../../../src/parts";
import { rigOf } from "../../helpers/lab-rig";

const plan = {
  igor_plan: "1.0",
  title: "Generated rule plan",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: false,
  parts: [
    { ref: "U1", part: "bme280", variant: "gy-6pin-3v3", name: "BME280 temperature, humidity and pressur" },
    { ref: "LED1", part: "led-5mm", variant: "blue-white", name: "LED, 5 mm (or 3 mm) through-hole" },
    { ref: "R1", part: "resistor", value: "220R", name: "Series resistor" },
  ],
  connections: [
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.SCL", to: "board.D22" },
    { from: "U1.SDA", to: "board.D21" },
    { from: "board.D23", to: "R1.1" },
    { from: "R1.2", to: "LED1.A" },
    { from: "LED1.K", to: "board.GND" },
  ],
  source: { kind: "human" },
} as unknown as IGORPlan;

describe("P9 counterexample: blue-white LED part-alone diode check reads OL on the lab's 3 V meter", () => {
  const rig = rigOf(plan)!;
  const gate = rig.ctx.guide.gates.find((g) => g.id === "card:LED1:polarity")!;

  it("the planner's gate expects the card's band for blue-white", () => {
    expect(gate.expect).toEqual({ min: 2.4, max: 3.4, unit: "V" });
  });

  it("the lab's meter cannot drive the blue-white forward voltage and reads OL", () => {
    const card = rig.ctx.library.partCards.get("led-5mm")!.card;
    const vf = (card.variants!.find((v) => v.id === "blue-white")!.interface as { forward_voltage_v: { typ: number } }).forward_voltage_v;
    expect(vf.typ).toBeGreaterThan(METER_OPEN_V);
    const read = readGate(rig.ctx, gate, null);
    expect(read.reading).toMatchObject({ kind: "diode", state: "OL", simulated: true });
    expect(read.pass).toBe(false);
  });
});
