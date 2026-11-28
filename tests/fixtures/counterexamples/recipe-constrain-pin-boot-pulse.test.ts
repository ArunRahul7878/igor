/**
 * Counterexample from tests/property/rules-pin-chooser.property.test.ts (Property 6, P8).
 * Seed -221525048, path "15:1:0:0". Shrunk input: active-buzzer, variant module-low-trigger,
 * BZ1.IO wired to board.D34 (input only), 3V3 supply, filler resistors on every legal output
 * pin, wifi false. The generic pin chooser found no legal pin and raised NO_PIN_AVAILABLE,
 * but the buzzer recipe's constrain-pin fix moved the wire to D14. D14 has boot_behaviour
 * and the buzzer must stay off at power-up, so the generic rules reject it (BOOT_PULSE_PIN).
 * The recipe chooser only checked the recipe's own constraint. A recipe may only tighten, so
 * its move target must also pass the generic pin legality test.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../property/helpers/real-library";
import type { IGORPlan } from "../../../src/parts";
import { checkPlan } from "../../../src/rules";

const real = loadRealLibrary();

const FILLERS = ["D23", "D19", "D18", "D4", "D13", "D27", "D26", "D25", "TX2", "RX2", "D33", "D32", "D21", "D22"];

function plan(): IGORPlan {
  const parts: IGORPlan["parts"] = [
    { ref: "BZ1", part: "active-buzzer", variant: "module-low-trigger", name: "Part under test" },
  ];
  const connections = [
    { from: "BZ1.VCC", to: "board.3V3" },
    { from: "BZ1.GND", to: "board.GND" },
    { from: "BZ1.IO", to: "board.D34" },
  ];
  FILLERS.forEach((label, i) => {
    const ref = `R${String(i + 1)}`;
    parts.push({ ref, part: "resistor", value: "1k", name: "Filler" });
    connections.push({ from: `board.${label}`, to: `${ref}.1` }, { from: `${ref}.2`, to: "board.GND" });
  });
  return {
    igor_plan: "1.0",
    title: "Pin chooser plan",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts,
    connections,
    source: { kind: "human" },
  } as IGORPlan;
}

describe("counterexample: recipe constrain-pin moves a load onto a boot-pulse pin", () => {
  it("no fix moves BZ1.IO to D14, and the recipe problem has no fix", () => {
    const result = checkPlan(plan(), { library: real.library, validator: real.validator });
    const ops = result.problems.flatMap((p) => (p.fix === null ? [] : p.fix.ops));
    expect(ops.filter((op) => "to" in op && op.to === "board.D14")).toEqual([]);
    const recipeProblem = result.problems.find((p) => p.code === "BUZZER_MODULE_PIN");
    expect(recipeProblem?.severity).toBe("blocker");
    expect(recipeProblem?.fix).toBeNull();
    expect(result.problems.some((p) => p.code === "NO_PIN_AVAILABLE")).toBe(true);
  });
});
