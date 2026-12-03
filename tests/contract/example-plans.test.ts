/**
 * Every plan in data/plans/examples/ goes through checkPlan.
 *
 * Two kinds of assertion:
 *  1. For all plans: the plan passes the schema and every endpoint, part, variant
 *     and ref resolves (no resolve-stage problem codes).
 *  2. For the four starter plans added with the wider part library: the rule codes
 *     checkPlan really produces today. Nothing is snapshotted; codes are compared as
 *     sorted "severity:code:refs" strings.
 *
 * Where a planted beginner mistake is NOT caught, the test asserts what is produced
 * and a comment names the gap for the director. src/rules is not changed here.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlan } from "../../src/rules";
import type { CheckResult } from "../../src/rules";
import { loadRealLibrary } from "../property/helpers/real-library";

const { library, validator } = loadRealLibrary();
const DIR = join(__dirname, "..", "..", "data", "plans", "examples");

/** Codes that mean the plan could not be read or resolved against the library. */
const RESOLVE_STAGE_CODES = [
  "PLAN_INVALID",
  "BOARD_UNKNOWN",
  "PART_NEEDS_IDENTIFY",
  "VARIANT_UNKNOWN",
  "ENDPOINT_UNKNOWN",
  "ENDPOINT_AMBIGUOUS",
  "PIN_UNCONNECTED",
  "REF_DUPLICATE",
  "VALUE_MISSING",
  "DATA_MISSING",
];

function load(file: string): unknown {
  return JSON.parse(readFileSync(join(DIR, file), "utf8"));
}

function run(name: string): CheckResult {
  return checkPlan(load(`${name}.igor.json`), { library, validator });
}

function findings(r: CheckResult): string[] {
  return r.problems.map((p) => `${p.severity}:${p.code}:${[...p.refs].sort().join(",")}`);
}

const files = readdirSync(DIR)
  .filter((f) => f.endsWith(".igor.json"))
  .sort();

describe("every example plan loads and resolves", () => {
  it("the folder holds the original, starter, and parts-pack example plans", () => {
    expect(files).toEqual(
      expect.arrayContaining([
        "blink-button.igor.json",
        "dual-mpu6050.igor.json",
        "loadcell-scale.igor.json",
        "motion-alarm.igor.json",
        "night-light.igor.json",
        "plant-alarm.igor.json",
        "servo-pot.igor.json",
        "servo-pot-vin.igor.json",
        "ultrasonic-distance.igor.json",
        "water-level-alarm.igor.json",
        "weather-station.igor.json",
      ]),
    );
  });

  for (const file of files) {
    it(`${file}: schema valid, no resolve errors, result is JSON-safe`, () => {
      const r = checkPlan(load(file), { library, validator });
      const codes = r.problems.map((p) => p.code);
      for (const code of RESOLVE_STAGE_CODES) expect(codes).not.toContain(code);
      expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    });
  }
});

describe("starter plans: real checkPlan findings", () => {
  it("blink-button: LED straight on the pin is caught with a 220R fix", () => {
    const r = run("blink-button");
    expect(findings(r)).toEqual(["blocker:SERIES_RESISTOR_MISSING:LED1"]);
    expect(r.problems[0].fix?.summary).toBe("Add a 220R resistor in series with LED1.");
    expect(r.buildable).toBe(false);
  });

  it("servo-pot: no bulk capacitor on the servo is a warning IGOR fixes, the pot raises nothing", () => {
    const r = run("servo-pot");
    expect(findings(r)).toEqual([
      "warning:BULK_CAP_MISSING:M1",
      "warning:SUPPLY_MARGINAL:M1",
      "warning:SURGE_ABOVE_BUDGET:M1",
    ]);
    const cap = r.problems.find((p) => p.code === "BULK_CAP_MISSING");
    // The fix is a real variant of the capacitor card: the smallest whose nominal value meets 470 uF.
    const ops = cap?.fix?.ops ?? [];
    expect(ops.find((o) => o.op === "add-part")).toMatchObject({
      part: { part: "capacitor-electrolytic", variant: "470uf-25v", value: "470uF" },
    });
    // Not dangerous without it, so the plan is buildable; acceptFixes still adds the capacitor.
    expect(r.buildable).toBe(true);
  });

  it("servo-pot-vin: pot top on VIN is caught as over-range with a move to 3V3", () => {
    const r = run("servo-pot-vin");
    expect(findings(r)).toEqual([
      "blocker:ANALOG_OVER_RANGE:RV1",
      "warning:BULK_CAP_MISSING:M1",
      "warning:SUPPLY_MARGINAL:M1",
      "warning:SURGE_ABOVE_BUDGET:M1",
    ]);
    const over = r.problems.find((p) => p.code === "ANALOG_OVER_RANGE");
    expect(over?.fix?.ops).toEqual([{ op: "move-end", connection: 3, end: "to", to: "board.3V3" }]);
  });

  it("loadcell-scale: the HX711 and bridge wiring is clean; the OLED's pull-ups are only a check", () => {
    const r = run("loadcell-scale");
    expect(findings(r)).toEqual(["info:HX711_RATE_INFO:U1", "info:I2C_PULLUPS_MISSING:DS1"]);
    expect(r.buildable).toBe(true);
  });

  it("dual-mpu6050: both boards at 0x68 is caught as an address clash", () => {
    const r = run("dual-mpu6050");
    // The GY-521 card says the board has its own regulator, so 3V3 sagging to 3.2 V raises nothing.
    expect(findings(r)).toEqual(["blocker:I2C_ADDRESS_CLASH:U1,U2"]);
    const clash = r.problems.find((p) => p.code === "I2C_ADDRESS_CLASH");
    // The card names AD0 as the select pin, so the fix is a wire, not a parameter.
    expect(clash?.fix?.ops).toEqual([{ op: "add-connection", from: "U2.AD0", to: "board.3V3" }]);
    expect(r.buildable).toBe(false);
  });
});

describe("parts-pack plans: real checkPlan findings", () => {
  it("motion-alarm: the PIR output goes through a divider, so only the tight margin and the buzzer note remain", () => {
    const r = run("motion-alarm");
    // An imported card's output is taken as the 5 V rail (4.3 to 5.25 V), so the divider is safe and its margin is the known tight one.
    expect(findings(r)).toEqual(["info:BUZZER_ACTIVE_LOW:BZ1", "info:MARGIN_TIGHT:R1,R2,U1"]);
    expect(r.buildable).toBe(true);
  });

  it("motion-alarm without its divider: OUT straight on a pin is a blocker, and the fix is the divider", () => {
    const plan = load("motion-alarm.igor.json") as {
      parts: { ref: string }[];
      connections: { from: string; to: string }[];
    };
    plan.parts = plan.parts.filter((p) => p.ref !== "R1" && p.ref !== "R2");
    plan.connections = plan.connections.filter((c) => !/^R[12]\./.test(c.from) && !/^R[12]\./.test(c.to));
    plan.connections.push({ from: "U1.OUT", to: "board.D27" });
    const r = checkPlan(plan, { library, validator });
    expect(findings(r)).toEqual(["blocker:LEVEL_5V_ON_3V3:U1", "info:BUZZER_ACTIVE_LOW:BZ1"]);
    expect(r.problems[0].fix?.summary).toBe("Add a 2k2 and 3k3 divider between U1 OUT and D27.");
    expect(r.buildable).toBe(false);
  });

  it("water-level-alarm: buildable; only the ADC range note and the buzzer note", () => {
    const r = run("water-level-alarm");
    // The card's 3.0 V minimum (two sellers' figure) is under the 3V3 pin's 3.2 V minimum, so there is no supply warning.
    expect(findings(r)).toEqual(["info:ADC_CLIPPING:U1", "info:BUZZER_ACTIVE_LOW:BZ1"]);
    expect(r.buildable).toBe(true);
  });

  it("night-light: buildable; only the ADC range note for the light sensor", () => {
    const r = run("night-light");
    // The KY-018 is a passive divider with no minimum supply, so there is no supply warning.
    expect(findings(r)).toEqual(["info:ADC_CLIPPING:U1"]);
    expect(r.buildable).toBe(true);
  });
});

describe("nominal bulk capacitor", () => {
  it("a 470uF capacitor across the servo satisfies the 470 uF recommendation", () => {
    const plan = load("servo-pot.igor.json") as {
      parts: unknown[];
      connections: unknown[];
    };
    plan.parts.push({ ref: "C1", part: "capacitor-electrolytic", variant: "470uf-25v", value: "470uF" });
    plan.connections.push({ from: "C1.+", to: "M1.VCC" }, { from: "C1.-", to: "M1.GND" });
    const r = checkPlan(plan, { library, validator });
    expect(r.problems.map((p) => p.code)).not.toContain("BULK_CAP_MISSING");
  });
});
