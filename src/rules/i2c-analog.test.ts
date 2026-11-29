/**
 * Smoke tests for the I2C and analog rules (Requirements 9 and 10).
 * Real cards from data/; nothing in data/ is edited. The full example suite is task 7.4.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { checkPlan } from "./index";
import type { CheckResult } from "./types";

const real = loadRealLibrary();
const ctx = { library: real.library, validator: real.validator };

function run(p: unknown): CheckResult {
  return checkPlan(p as IGORPlan, ctx);
}
function plan(parts: unknown[], connections: Array<[string, string]>): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "t",
    board: "esp32-devkit-v1-30pin",
    parts,
    connections: connections.map(([from, to]) => ({ from, to })),
  } as unknown as IGORPlan;
}
const codes = (r: CheckResult, rule: string): string[] =>
  r.problems.filter((x) => x.rule === rule).map((x) => x.code);

describe("i2c and analog rules", () => {
  it("weather station: no finding from the i2c or analog rules", () => {
    const text = readFileSync(join("data", "plans", "examples", "weather-station.igor.json"), "utf8");
    const r = run(JSON.parse(text));
    expect(codes(r, "i2c")).toEqual([]);
    expect(codes(r, "analog")).toEqual([]);
  });

  it("two displays at one address: clash with a fix that sets the other address", () => {
    const p = plan(
      [
        { ref: "DS1", part: "ssd1306-oled-i2c" },
        { ref: "DS2", part: "ssd1306-oled-i2c" },
      ],
      [
        ["DS1.VCC", "board.3V3"], ["DS1.GND", "board.GND"], ["DS1.SDA", "board.D21"], ["DS1.SCL", "board.D22"],
        ["DS2.VCC", "board.3V3"], ["DS2.GND", "board.GND"], ["DS2.SDA", "board.D21"], ["DS2.SCL", "board.D22"],
      ],
    );
    const clash = run(p).problems.find((x) => x.code === "I2C_ADDRESS_CLASH");
    expect(clash?.severity).toBe("blocker");
    expect(clash?.fix?.ops).toEqual([{ op: "set-param", ref: "DS2", key: "address", value: "0x3D" }]);
  });

  it("two parts at one address with an address set in the plan: no clash", () => {
    const p = plan(
      [
        { ref: "DS1", part: "ssd1306-oled-i2c" },
        { ref: "DS2", part: "ssd1306-oled-i2c", params: { address: "0x3D" } },
      ],
      [
        ["DS1.VCC", "board.3V3"], ["DS1.GND", "board.GND"], ["DS1.SDA", "board.D21"], ["DS1.SCL", "board.D22"],
        ["DS2.VCC", "board.3V3"], ["DS2.GND", "board.GND"], ["DS2.SDA", "board.D21"], ["DS2.SCL", "board.D22"],
      ],
    );
    expect(codes(run(p), "i2c")).not.toContain("I2C_ADDRESS_CLASH");
  });

  it("a display alone has no certain pull-up: a low-severity check with no automatic fix", () => {
    const p = plan(
      [{ ref: "DS1", part: "ssd1306-oled-i2c" }],
      [["DS1.VCC", "board.3V3"], ["DS1.GND", "board.GND"], ["DS1.SDA", "board.D21"], ["DS1.SCL", "board.D22"]],
    );
    const miss = run(p).problems.find((x) => x.code === "I2C_PULLUPS_MISSING");
    expect(miss?.severity).toBe("info");
    expect(miss?.fix).toBeNull();
    expect(miss?.message).toContain("Check whether your module already has pull-up resistors");
  });

  it("SDA on a pin without the SDA role: I2C_PINS with a move fix", () => {
    const p = plan(
      [{ ref: "U1", part: "bme280", variant: "gy-6pin-3v3" }],
      [["U1.VCC", "board.3V3"], ["U1.GND", "board.GND"], ["U1.SDA", "board.D19"], ["U1.SCL", "board.D22"]],
    );
    const bad = run(p).problems.find((x) => x.code === "I2C_PINS");
    expect(bad?.fix?.ops).toEqual([{ op: "move-end", connection: 2, end: "to", to: "board.D21" }]);
  });

  // The card's supply minimum (3.3 V) is above the 3V3 rail minimum (3.2 V), so the fix is a divider.
  it("analog sensor on 5 V with unknown 5 V output: ANALOG_OVER_RANGE, fix adds a divider", () => {
    const p = plan(
      [{ ref: "U1", part: "soil-moisture-capacitive" }],
      [["U1.VCC", "board.VIN"], ["U1.GND", "board.GND"], ["U1.AOUT", "board.D34"]],
    );
    const over = run(p).problems.find((x) => x.code === "ANALOG_OVER_RANGE");
    expect(over?.severity).toBe("blocker");
    expect(over?.fix?.ops.map((o) => o.op)).toEqual([
      "remove-connection", "add-part", "add-part",
      "add-connection", "add-connection", "add-connection", "add-connection",
    ]);
  });

  it("analog sensor on 3V3: no over-range", () => {
    const p = plan(
      [{ ref: "U1", part: "soil-moisture-capacitive" }],
      [["U1.VCC", "board.3V3"], ["U1.GND", "board.GND"], ["U1.AOUT", "board.D34"]],
    );
    expect(codes(run(p), "analog")).not.toContain("ANALOG_OVER_RANGE");
  });
});
