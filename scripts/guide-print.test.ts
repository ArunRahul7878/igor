/**
 * Spec planner task 7.3 (Requirements 17.6-17.8): the print command, called
 * through its exported `main` so the test stays fast.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "./guide-print";

const plans = join(__dirname, "..", "data", "plans", "examples");

function run(file: string): { code: number; out: string } {
  const lines: string[] = [];
  const code = main([join(plans, file)], (l) => lines.push(l));
  return { code, out: lines.join("\n") };
}

describe("guide:print", () => {
  it("prints every stage title, the steps, a gate's expected reading and the wires for plant-alarm", () => {
    const { code, out } = run("plant-alarm.igor.json");
    expect(code).toBe(0);
    for (const t of ["## Power rails", "## STEP 1/4", "## STEP 4/4", "## Wires"]) expect(out).toContain(t);
    expect(out).toContain("expect: it should beep");
    expect(out).toMatch(/W01 {2}\w+, (short|medium|long): column/);
  });

  it("exits 1 and names VARIANT_UNCONFIRMED for weather-station as stored", () => {
    const { code, out } = run("weather-station.igor.json");
    expect(code).toBe(1);
    expect(out).toContain("RULES_BLOCKED");
    expect(out).toContain("VARIANT_UNCONFIRMED");
  });
});
