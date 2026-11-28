/**
 * Spec rules-and-recipes task 11.5. Validates: Requirements 1.6, 1.7.
 * Performance (median of five runs) and rule failure through the real checkPlan.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { checkPlan } from "./index";
import { passivesRule } from "./rules/passives";
import type { RuleContext } from "./types";

const real = loadRealLibrary();
const context: RuleContext = { library: real.library, validator: real.validator };

interface Conn {
  from: string;
  to: string;
}

/** 24 parts (the schema maximum) and exactly 120 connections (the schema maximum). */
function bigPlan(): unknown {
  const parts: object[] = [];
  const base: Conn[] = [];
  const ledPins = ["D32", "D33", "D25", "D26", "D27", "D14", "D13", "D23"];
  ledPins.forEach((pin, i) => {
    const n = i + 1;
    parts.push({ ref: `LED${n}`, part: "led-5mm", variant: "red" });
    parts.push({ ref: `R${n}`, part: "resistor", value: "220R" });
    base.push({ from: `board.${pin}`, to: `R${n}.1` });
    base.push({ from: `R${n}.2`, to: `LED${n}.A` });
    base.push({ from: `LED${n}.K`, to: "board.GND" });
  });
  ["D19", "D18", "D4", "RX2"].forEach((pin, i) => {
    const n = i + 1;
    parts.push({ ref: `SW${n}`, part: "push-button", variant: "four-leg" });
    base.push({ from: `SW${n}.A`, to: `board.${pin}` });
    base.push({ from: `SW${n}.B`, to: "board.GND" });
  });
  ["D34", "D35"].forEach((pin, i) => {
    const ref = `U${i + 1}`;
    parts.push({ ref, part: "soil-moisture-capacitive", variant: "v1-2" });
    base.push({ from: `${ref}.VCC`, to: "board.3V3" });
    base.push({ from: `${ref}.GND`, to: "board.GND" });
    base.push({ from: `${ref}.AOUT`, to: `board.${pin}` });
  });
  [1, 2].forEach((n) => {
    parts.push({ ref: `BZ${n}`, part: "active-buzzer", variant: "bare-5v" });
    base.push({ from: `BZ${n}.POS`, to: "board.VIN" });
    base.push({ from: `BZ${n}.NEG`, to: "board.GND" });
  });
  // Pad to 120 with repeated ties (reversed first, then the originals again).
  const connections: Conn[] = [...base];
  for (let i = 0; connections.length < 120; i++) {
    const c = base[i % base.length];
    connections.push(i < base.length ? { from: c.to, to: c.from } : { ...c });
  }
  return {
    igor_plan: "1.0",
    title: "Performance plan",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts,
    connections,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("performance (Requirement 1.7)", () => {
  it("checks 24 parts and 120 connections within 200 ms (median of five runs)", () => {
    const plan = bigPlan() as { parts: unknown[]; connections: unknown[] };
    expect(plan.parts).toHaveLength(24);
    expect(plan.connections).toHaveLength(120);
    // The plan must get past the schema, or the timing would measure nothing.
    expect(checkPlan(plan, context).codes).not.toContain("PLAN_INVALID");
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      checkPlan(plan, context);
      times.push(performance.now() - start);
    }
    const m = median(times);
    console.log(`checkPlan 24 parts / 120 connections: median ${m.toFixed(1)} ms, runs ${times.map((t) => t.toFixed(1)).join(", ")}`);
    expect(m).toBeLessThan(200);
  });
});

describe("rule failure (Requirement 1.6)", () => {
  it("a rule that throws becomes a RULE_FAILED blocker naming it, and the plan is not buildable", () => {
    const plan = bigPlan();
    expect(checkPlan(plan, context).codes).not.toContain("RULE_FAILED");
    vi.spyOn(passivesRule, "run").mockImplementation(() => {
      throw new Error("engineered failure");
    });
    const result = checkPlan(plan, context);
    const failed = result.problems.filter((p) => p.code === "RULE_FAILED");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ severity: "blocker", rule: passivesRule.id });
    expect(failed[0].message).toContain(passivesRule.id);
    expect(result.buildable).toBe(false);
  });
});
