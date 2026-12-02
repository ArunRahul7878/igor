/**
 * Counterexample from tests/property/c2-deterministic-transport-parity.property.test.ts
 * (Property 3, with the get_sheets input added), seed -1223668102, shrunk 18 times.
 *
 * Plan: one HC-SR501 SW4 with OUT on board.EN, plus a wire from board.D22 to board.D15 that no
 * part touches. The wire goes into a column net that has a board pin and no part pin. The sheet
 * model took the step of such a wire as `Math.min()` of an empty list, which is Infinity, so the
 * wire carried `step: Infinity`. Over JSON that became `null` and broke the get_sheets output
 * schema (the same wire sat on the sheets page with step Infinity). Fixed in
 * `src/sheets/model.ts`: a column net with no part pin starts at step 1, as every other fallback
 * in that function does.
 */
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../../src/parts";
import { sheetPack } from "../../../src/sheets/model";
import { planVerdict } from "../../../src/render/plan-verdict";
import { loadRealLibrary } from "../../property/helpers/real-library";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

const plan = {
  igor_plan: "1.0",
  title: "A",
  board: "esp32-devkit-v1-30pin",
  parts: [{ ref: "SW4", part: "hc-sr501" }],
  connections: [
    { from: "board.EN", to: "SW4.OUT" },
    { from: "board.D22", to: "board.D15" },
  ],
} as unknown as IGORPlan;

describe("counterexample: a wire between two board pins has a real step", () => {
  it("gives every wire a whole step number from 1", () => {
    const made = sheetPack("plan", planVerdict(plan, context).plan, context);
    if (!made.ok) return; // refusing the plan is also fine; a wire with step Infinity is not
    for (const w of made.pack.wires) {
      expect(Number.isInteger(w.step), `wire ${w.number}`).toBe(true);
      expect(w.step).toBeGreaterThanOrEqual(1);
    }
  });
});