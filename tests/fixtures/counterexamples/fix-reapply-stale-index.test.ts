/**
 * Counterexample from tests/property/rules-fix-convergence.property.test.ts (Property 21).
 * Seed -1446735382, path "3:2:3:3:3:3:3:3". Shrunk input: BME280 on I2C (D21/D22), an active
 * buzzer on D13, and an HC-SR04 on VIN with Echo on D22. checkPlan offers a divider fix
 * (remove connection 8, add R1 and R2) and a move-end fix on connection 8. Applying the same
 * result a second time to the fixed plan skipped the divider (its parts were present) but still
 * ran the move-end on index 8, which in the fixed plan is U2.GND, and moved it to D23.
 * Requirement 17.9: applying fixes to a plan they were already applied to must change nothing.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../property/helpers/real-library";
import type { IGORPlan } from "../../../src/parts";
import { applyFixes, checkPlan } from "../../../src/rules";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

const plan = {
  igor_plan: "1.0",
  title: "Generated rule plan",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: false,
  parts: [
    { ref: "U1", part: "bme280", variant: "gy-6pin-3v3", name: "BME280 temperature, humidity and pressur" },
    { ref: "BZ1", part: "active-buzzer", variant: "bare-5v", name: "Active buzzer" },
    { ref: "U2", part: "hc-sr04", variant: "hc-sr04-5v", name: "HC-SR04 ultrasonic distance sensor" },
  ],
  connections: [
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.SCL", to: "board.D22" },
    { from: "U1.SDA", to: "board.D21" },
    { from: "BZ1.POS", to: "board.D13" },
    { from: "BZ1.NEG", to: "board.GND" },
    { from: "U2.VCC", to: "board.VIN" },
    { from: "U2.Trig", to: "board.D14" },
    { from: "U2.Echo", to: "board.D22" },
    { from: "U2.GND", to: "board.GND" },
  ],
  source: { kind: "human" },
} as IGORPlan;

describe("counterexample: re-applying a result with a stale connection index", () => {
  it("applying the same fixes to the fixed plan changes nothing", () => {
    const result = checkPlan(plan, context);
    const once = applyFixes(plan, result);
    const twice = applyFixes(once, result);
    expect(twice).toEqual(once);
    expect(twice.connections).toContainEqual({ from: "U2.GND", to: "board.GND" });
  });
});

/**
 * Second counterexample from the same property and run (seed -1446735382, after the first fix).
 * Shrunk input: SSD1306 on I2C with no pull-ups, an SG90, and an HC-SR04 on VIN with Echo on D14.
 * The pull-up fix and the divider fix both ask for R1 and R2; the first apply renames the divider
 * to R3 and R4. The "already applied" check compared parts by ref, so a second apply found no
 * divider R1 and added it again as R5 and R6. The check now matches added parts by content under
 * a ref mapping and requires the fix's wires, renamed by that mapping, to be present.
 */
const renamedPlan = {
  igor_plan: "1.0",
  title: "Generated rule plan",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: false,
  parts: [
    { ref: "U1", part: "ssd1306-oled-i2c", variant: "gnd-vcc-scl-sda", name: "SSD1306 OLED display, 0.96 inch, 128x64," },
    { ref: "U2", part: "sg90", variant: "standard-180", name: "SG90 micro servo (9 g)" },
    { ref: "U3", part: "hc-sr04", variant: "hc-sr04-5v", name: "HC-SR04 ultrasonic distance sensor" },
  ],
  connections: [
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.SCL", to: "board.D22" },
    { from: "U1.SDA", to: "board.D21" },
    { from: "U2.GND", to: "board.GND" },
    { from: "U2.VCC", to: "board.VIN" },
    { from: "U2.SIG", to: "board.D32" },
    { from: "U3.VCC", to: "board.VIN" },
    { from: "U3.Trig", to: "board.D4" },
    { from: "U3.Echo", to: "board.D14" },
    { from: "U3.GND", to: "board.GND" },
  ],
  source: { kind: "human" },
} as IGORPlan;

describe("counterexample: re-applying a result whose added parts were renamed", () => {
  it("applying the same fixes to the fixed plan changes nothing", () => {
    const result = checkPlan(renamedPlan, context);
    const once = applyFixes(renamedPlan, result);
    const twice = applyFixes(once, result);
    expect(twice).toEqual(once);
  });
});
