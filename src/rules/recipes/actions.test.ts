/**
 * Recipe actions through checkPlan, using the real hx711 recipe and card.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { IGORPlan } from "../../parts";
import { checkPlan } from "../index";

const real = loadRealLibrary();

function hx711Plan(rail: string, dt: string, params?: Record<string, unknown>): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "hx",
    board: real.library.boardProfiles.keys().next().value as string,
    parts: [{ ref: "U1", part: "hx711", ...(params === undefined ? {} : { params }) }],
    connections: [
      { from: "U1.VCC", to: `board.${rail}` },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.DT", to: `board.${dt}` },
      { from: "U1.SCK", to: "board.D18" },
    ],
  } as IGORPlan;
}

function check(plan: IGORPlan) {
  return checkPlan(plan, { library: real.library, validator: real.validator });
}

describe("recipe actions (task 8.2)", () => {
  it("require-supply: HX711 on VIN gives HX711_SUPPLY_3V3 and MOVE_TO_3V3 with identical fix ops", () => {
    const result = check(hx711Plan("VIN", "D19"));
    const recipe = result.problems.find((p) => p.code === "HX711_SUPPLY_3V3");
    const generic = result.problems.find((p) => p.code === "MOVE_TO_3V3");
    expect(recipe?.severity).toBe("blocker");
    expect(recipe?.fix).not.toBeNull();
    expect(generic?.fix?.ops).toEqual(recipe?.fix?.ops);
    expect(result.problems.some((p) => p.code === "HX711_RATE_INFO")).toBe(true);
    expect(result.gates.some((g) => g.source === "recipe:hx711")).toBe(true);
    expect(result.runtime.U1).toMatchObject({ hx711_gain: 128, hx711_rate_sps: 10 });
  });

  it("constrain-pin: DT on strapping D12 gets HX711_DT_PIN with a move fix", () => {
    const result = check(hx711Plan("3V3", "D12"));
    const p = result.problems.find((x) => x.code === "HX711_DT_PIN");
    expect(p?.fix?.ops[0]).toMatchObject({ op: "move-end" });
    expect(result.problems.some((x) => x.code === "HX711_SUPPLY_3V3")).toBe(false);
  });

  it("correct plan raises no recipe blocker; plan params override defaults", () => {
    const result = check(hx711Plan("3V3", "D19", { rate_sps: 80 }));
    expect(result.problems.filter((x) => x.rule === "recipe:hx711" && x.severity === "blocker")).toEqual([]);
    expect(result.runtime.U1).toMatchObject({ hx711_rate_sps: 80 });
  });
});
