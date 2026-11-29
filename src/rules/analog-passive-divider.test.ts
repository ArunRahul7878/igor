/** A potentiometer (passive card, wiper role analog-out) with its high end above the ADC limit. */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { acceptFixes, checkPlan } from "./index";

const real = loadRealLibrary();
const ctx = { library: real.library, validator: real.validator };

function pot(top: string, wiper = "board.D34"): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "t",
    board: "esp32-devkit-v1-30pin",
    parts: [{ ref: "RV1", part: "potentiometer-10k" }],
    connections: [
      { from: "RV1.3", to: top },
      { from: "RV1.1", to: "board.GND" },
      { from: "RV1.2", to: wiper },
    ],
  } as unknown as IGORPlan;
}
const over = (p: IGORPlan) => checkPlan(p, ctx).problems.find((x) => x.code === "ANALOG_OVER_RANGE");

describe("passive divider into an ADC pin", () => {
  it("high end on 3V3: no over-range", () => {
    expect(over(pot("board.3V3"))).toBeUndefined();
  });
  it("high end on VIN: blocker, fix moves the high end to 3V3", () => {
    const p = over(pot("board.VIN"));
    expect(p?.severity).toBe("blocker");
    expect(p?.refs).toEqual(["RV1"]);
    expect(p?.fix?.ops).toEqual([{ op: "move-end", connection: 0, end: "to", to: "board.3V3" }]);
  });
  it("accepting the fix clears it", () => {
    const out = acceptFixes(pot("board.VIN"), ctx);
    expect(over(out.plan)).toBeUndefined();
  });
});
