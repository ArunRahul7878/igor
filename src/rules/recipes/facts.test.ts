/**
 * Example tests for recipe facts and conditions (Requirements 14.2, 14.12).
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { IGORPlan, RecipeCondition } from "../../parts";
import { buildModel } from "../context";
import { evaluateCondition, unknownFactProblem } from "./condition";
import {
  createGivenFactView,
  createModelFactView,
  isKnownFact,
  paramNameOf,
  pinIdOf,
} from "./facts";

const real = loadRealLibrary();

const fact = (name: string, op: "eq" | "ne" | "lt" | "le" | "gt" | "ge" | "in" | "exists" | "missing", value?: unknown): RecipeCondition =>
  ({ fact: name, op, value }) as RecipeCondition;

describe("fact vocabulary", () => {
  it("accepts the fixed, card, param and pin facts", () => {
    for (const name of [
      "part.supply_rail",
      "card.interface.type",
      "param.rate_sps",
      "pin.DT.board_pin",
      "pin.E+.connected",
      "plan.power.source",
    ]) {
      expect(isKnownFact(name), name).toBe(true);
    }
  });

  it("rejects names outside the vocabulary", () => {
    for (const name of ["part.colour", "pin.DT.voltage", "board.pins", "plan.title", "card."]) {
      expect(isKnownFact(name), name).toBe(false);
    }
  });

  it("extracts param and pin names", () => {
    expect(paramNameOf("param.rate_sps")).toBe("rate_sps");
    expect(paramNameOf("part.ref")).toBeNull();
    expect(pinIdOf("pin.SCK.strapping")).toBe("SCK");
    expect(pinIdOf("param.x")).toBeNull();
  });
});

describe("evaluateCondition with a given-map view", () => {
  const view = createGivenFactView({ "part.supply_rail": "5V", "pin.DT.board_pin": "D12" }, { rate_sps: 10 });

  it("always holds", () => {
    expect(evaluateCondition({ always: true }, view)).toEqual({ holds: true, unresolved: [] });
  });

  it("compares with every operator", () => {
    expect(evaluateCondition(fact("part.supply_rail", "eq", "5V"), view).holds).toBe(true);
    expect(evaluateCondition(fact("part.supply_rail", "ne", "5V"), view).holds).toBe(false);
    expect(evaluateCondition(fact("param.rate_sps", "gt", 5), view).holds).toBe(true);
    expect(evaluateCondition(fact("param.rate_sps", "le", 5), view).holds).toBe(false);
    expect(evaluateCondition(fact("pin.DT.board_pin", "in", ["D12", "D2"]), view).holds).toBe(true);
    expect(evaluateCondition(fact("pin.DT.board_pin", "exists"), view).holds).toBe(true);
    expect(evaluateCondition(fact("pin.SCK.board_pin", "missing"), view)).toEqual({
      holds: true,
      unresolved: [],
    });
  });

  it("combines with all, any and not", () => {
    const yes = fact("part.supply_rail", "eq", "5V");
    const no = fact("part.supply_rail", "eq", "3V3");
    expect(evaluateCondition({ all: [yes, no] }, view).holds).toBe(false);
    expect(evaluateCondition({ any: [yes, no] }, view).holds).toBe(true);
    expect(evaluateCondition({ not: no }, view).holds).toBe(true);
  });

  it("an unresolved fact applies the condition and is reported (14.12)", () => {
    const result = evaluateCondition(fact("part.variant", "eq", "x"), view);
    expect(result).toEqual({ holds: true, unresolved: ["part.variant"] });
  });

  it("an unresolved fact under not still applies", () => {
    const result = evaluateCondition({ not: fact("part.variant", "eq", "x") }, view);
    expect(result.holds).toBe(true);
    expect(result.unresolved).toEqual(["part.variant"]);
  });

  it("an unresolved fact does not rescue a condition that is false either way", () => {
    const result = evaluateCondition(
      { all: [fact("part.variant", "eq", "x"), fact("part.supply_rail", "eq", "3V3")] },
      view,
    );
    expect(result).toEqual({ holds: false, unresolved: ["part.variant"] });
  });

  it("exists and missing give an absent fact a defined answer", () => {
    expect(evaluateCondition(fact("part.variant", "exists"), view)).toEqual({ holds: false, unresolved: [] });
    expect(evaluateCondition(fact("part.variant", "missing"), view)).toEqual({ holds: true, unresolved: [] });
  });

  it("builds the RECIPE_FACT_UNKNOWN warning", () => {
    const p = unknownFactProblem("hx711", "U1", ["part.variant"]);
    expect(p.code).toBe("RECIPE_FACT_UNKNOWN");
    expect(p.severity).toBe("warning");
    expect(p.rule).toBe("recipe:hx711");
    expect(p.fix).toBeNull();
  });
});

describe("createModelFactView", () => {
  const plan = {
    igor_plan: "1.0",
    title: "t",
    board: "esp32-devkit-v1-30pin",
    wifi: true,
    parts: [{ ref: "U1", part: "hx711", params: { rate_sps: 80 } }],
    connections: [
      { from: "U1.VCC", to: "board.VIN" },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.DT", to: "board.D12" },
    ],
  } as unknown as IGORPlan;
  const model = buildModel(plan, { library: real.library, validator: real.validator });
  const view = createModelFactView(model, "U1", { rate_sps: 10 });
  const value = (name: string) => {
    const r = view.get(name);
    return r.known ? r.value : "<unknown>";
  };

  it("reads the supply rail, pins and board facts", () => {
    expect(value("part.ref")).toBe("U1");
    expect(value("part.supply_rail")).toBe("5V");
    expect(value("pin.DT.board_pin")).toBe("D12");
    expect(value("pin.DT.board_class")).toBe(
      real.boards[0].pins.find((p) => p.label === "D12")?.class,
    );
    expect(value("pin.DT.strapping")).toBe(true);
    expect(value("pin.DT.connected")).toBe(true);
    expect(value("pin.SCK.connected")).toBe(false);
    expect(value("pin.SCK.board_pin")).toBe("none");
    expect(value("plan.wifi")).toBe(true);
    expect(value("board.id")).toBe("esp32-devkit-v1-30pin");
    expect(value("card.trust_level")).toBe("imported");
    expect(value("card.interface.type")).toBe("digital");
  });

  it("takes the plan's param over the recipe default, and falls back to the default", () => {
    expect(value("param.rate_sps")).toBe(80);
    const other = createModelFactView(model, "U1", { rate_sps: 10, gain: 128 });
    expect(other.get("param.gain")).toEqual({ known: true, value: 128 });
    expect(view.get("param.gain")).toEqual({ known: false });
  });

  it("reports absent facts as unknown", () => {
    expect(value("part.value")).toBe("<unknown>");
    expect(value("plan.power.source")).toBe("<unknown>");
    expect(value("pin.NOPE.board_pin")).toBe("<unknown>");
    expect(createModelFactView(model, "U9").get("part.ref")).toEqual({ known: false });
  });
});
