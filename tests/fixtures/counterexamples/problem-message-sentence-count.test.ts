/**
 * Counterexamples from tests/property/rules-buildable.property.test.ts (Property 22).
 * Seeds 1487651529 (path "1:22:2"), -1015040124 ("4:2:0:2:1:1:1:1:1:3:1:1:1"), -1967844337.
 * Requirement 17.2 allows two sentences per message. Several rules wrote three:
 * SUPPLY_OVERVOLTAGE, SUPPLY_ON_GROUND, ANALOG_OVER_RANGE, SUPPLY_SHORT, LEVEL_5V_ON_3V3 pull-up,
 * I2C_PULLUPS_MISSING, SERIES_RESISTOR_MISSING and others. Shrunk inputs below. The fix merged
 * the consequence into the first sentence. The property is unchanged.
 */
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../../src/parts";
import { checkPlan } from "../../../src/rules";
import { loadRealLibrary } from "../../property/helpers/real-library";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

function sentences(text: string): number {
  return (text.match(/[.!?](?=\s|$)/g) ?? []).length;
}

const bme280OnVin = {
  igor_plan: "1.0",
  title: "BME280 on VIN",
  board: "esp32-devkit-v1-30pin",
  parts: [{ ref: "U1", part: "bme280", variant: "gy-6pin-3v3" }],
  connections: [
    { from: "U1.VCC", to: "board.VIN" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.SCL", to: "board.D22" },
    { from: "U1.SDA", to: "board.D21" },
  ],
} as IGORPlan;

const hx711PowerOnGround = {
  igor_plan: "1.0",
  title: "HX711 power on ground",
  board: "esp32-devkit-v1-30pin",
  parts: [{ ref: "U2", part: "hx711", variant: "sparkfun-red" }],
  connections: [
    { from: "U2.VDD", to: "board.GND" },
    { from: "U2.VCC", to: "board.GND" },
    { from: "U2.DT", to: "board.D27" },
    { from: "U2.SCK", to: "board.D26" },
    { from: "U2.GND", to: "board.GND" },
  ],
} as IGORPlan;

const bme280RailShort = {
  ...bme280OnVin,
  connections: [...bme280OnVin.connections, { from: "U1.VCC", to: "board.3V3" }],
} as IGORPlan;

const oledNoPullups = {
  igor_plan: "1.0",
  title: "OLED without pull-ups",
  board: "esp32-devkit-v1-30pin",
  parts: [{ ref: "U1", part: "ssd1306-oled-i2c", variant: "gnd-vcc-scl-sda" }],
  connections: [
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.SCL", to: "board.D22" },
    { from: "U1.SDA", to: "board.D21" },
  ],
} as IGORPlan;

const ledNoResistor = {
  igor_plan: "1.0",
  title: "LED without resistor",
  board: "esp32-devkit-v1-30pin",
  parts: [{ ref: "LED1", part: "led-5mm", variant: "red" }],
  connections: [
    { from: "LED1.A", to: "board.D4" },
    { from: "LED1.K", to: "board.GND" },
  ],
} as IGORPlan;

describe("counterexample: problem messages are at most two sentences", () => {
  it.each([
    ["SUPPLY_OVERVOLTAGE", bme280OnVin],
    ["SUPPLY_ON_GROUND", hx711PowerOnGround],
    ["SUPPLY_SHORT", bme280RailShort],
    ["I2C_PULLUPS_MISSING", oledNoPullups],
    ["SERIES_RESISTOR_MISSING", ledNoResistor],
  ])("%s", (code, plan) => {
    const found = checkPlan(plan, context).problems.filter((p) => p.code === code);
    expect(found.length).toBeGreaterThan(0);
    for (const problem of found) expect(sentences(problem.message), problem.message).toBeLessThanOrEqual(2);
  });
});
