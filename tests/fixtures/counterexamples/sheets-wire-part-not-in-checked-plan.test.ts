/**
 * Counterexample from tests/property/s1-sheets-wires-in-plan.property.test.ts (Property 1, S1),
 * seed -1653281484, shrunk 18 times.
 *
 * Plan: one SG90 J3 with SIG on board.EN and GND on board.TX0. The first check has no fix for
 * the missing 470 µF capacitor, because the servo's GND is not on ground yet. Pass 1 moves GND to
 * GND, and only then the capacitor warning carries a fix. `acceptFixes` stops once no blocker has
 * a fix, so the checked plan (`planVerdict(...).plan`) had no C1, while `sheetPack`, which runs
 * `planVerdict` again on that plan, applied the capacitor fix and printed two wires to C1, and the
 * check picture said the capacitor was added. The same happens for a sensible plan: a servo with
 * its GND wire forgotten. Fixed in `src/render/plan-verdict.ts`: a fix that appears only after a
 * pass is applied in the same revision, so the checked plan is the plan the sheets wire.
 */
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../../src/parts";
import { planVerdict } from "../../../src/render/plan-verdict";
import { sheetPack } from "../../../src/sheets/model";
import { loadRealLibrary } from "../../property/helpers/real-library";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

const shrunk = {
  igor_plan: "1.0",
  title: "A",
  board: "esp32-devkit-v1-30pin",
  parts: [{ ref: "J3", part: "sg90" }],
  connections: [
    { from: "board.EN", to: "J3.SIG" },
    { from: "board.TX0", to: "J3.GND" },
  ],
} as unknown as IGORPlan;

const groundForgotten = {
  igor_plan: "1.0",
  title: "Servo",
  board: "esp32-devkit-v1-30pin",
  parts: [{ ref: "M1", part: "sg90" }],
  connections: [
    { from: "M1.SIG", to: "board.D18" },
    { from: "M1.VCC", to: "board.VIN" },
  ],
} as unknown as IGORPlan;

describe("counterexample: every part a sheet wire touches is in the checked plan", () => {
  for (const [name, plan] of [["shrunk S1 plan", shrunk], ["servo with its GND wire forgotten", groundForgotten]] as const) {
    it(name, () => {
      const verdict = planVerdict(plan, context);
      const made = sheetPack("plan", verdict.plan, context);
      expect(made.ok).toBe(true);
      if (!made.ok) return;
      const refs = new Set(verdict.plan.parts.map((p) => p.ref));
      for (const w of made.pack.wires) {
        for (const end of [w.fromEnd, w.toEnd]) {
          if (end.kind === "part") expect(refs.has(end.ref), `wire ${w.number}: part ${end.ref}`).toBe(true);
        }
      }
      // The capacitor IGOR adds is in the checked plan and its revision, once.
      expect(verdict.plan.parts.filter((p) => p.part === "capacitor-electrolytic")).toHaveLength(1);
      expect(verdict.plan.revision?.rev).toBe("A");
      expect(verdict.plan.revision?.changes?.filter((c) => c.startsWith("Add a 470uF capacitor"))).toHaveLength(1);
    });
  }
});
