/**
 * Integration: the three example plans in data/plans/examples/ through checkPlan.
 * Spec rules-and-recipes task 11.1. Validates: Requirements 3.1, 7.4, 13.8, 19.5.
 *
 * Findings are asserted exactly as produced (code, severity, refs).
 *
 * NOTE on the weather station: the plan names no variant for the SSD1306 (DS1),
 * so checkPlan reports a VARIANT_UNCONFIRMED blocker. That is a TRUE finding of
 * Requirement 2.4, not a false one. The brief says "no false findings"; this is
 * the only finding, and the plan needs a variant named. Whether to edit the example
 * plan is a decision for Arun/Claude. The plan in data/ is deliberately not changed
 * here. When the plan gets a variant, update the expectation below to [].
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlan } from "../../src/rules";
import type { CheckResult } from "../../src/rules";
import { loadRealLibrary } from "../property/helpers/real-library";

const { library, validator } = loadRealLibrary();
const DIR = join(__dirname, "..", "..", "data", "plans", "examples");

function run(name: string): CheckResult {
  const plan: unknown = JSON.parse(readFileSync(join(DIR, `${name}.igor.json`), "utf8"));
  return checkPlan(plan, { library, validator });
}

function findings(r: CheckResult): string[] {
  return r.problems.map((p) => `${p.severity}:${p.code}:${[...p.refs].sort().join(",")}`);
}

describe("rules on the example plans", () => {
  it("ultrasonic plan: HC-SR04 echo divider is checked, tight margin reported, buildable", () => {
    const r = run("ultrasonic-distance");
    // The divider (R1, R2) is already in the plan, so no LEVEL_5V_ON_3V3 blocker.
    // Worst-case: it is safe but the logic-high margin is tight (Requirement 13.8).
    expect(findings(r)).toEqual(["warning:SUPPLY_MARGINAL:U1", "info:MARGIN_TIGHT:R1,R2,U1"]);
    expect(r.problems.some((p) => p.severity === "blocker")).toBe(false);
    expect(r.buildable).toBe(true);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it("weather station: only finding is the true VARIANT_UNCONFIRMED for the SSD1306 (Requirement 2.4)", () => {
    const r = run("weather-station");
    expect(findings(r)).toEqual(["blocker:VARIANT_UNCONFIRMED:DS1"]);
    expect(r.buildable).toBe(false);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it("plant alarm: findings listed exactly as produced", () => {
    const r = run("plant-alarm");
    // The soil card says some boards have an on-board regulator and some do not: a note, not a warning.
    expect(findings(r)).toEqual([
      "info:ADC_CLIPPING:U1",
      "info:BUZZER_ACTIVE_LOW:BZ1",
      "info:SUPPLY_MARGINAL:U1",
    ]);
    expect(r.buildable).toBe(true);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });
});
