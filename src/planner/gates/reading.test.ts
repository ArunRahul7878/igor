/**
 * Spec planner task 5.5 (reading classification). Validates: Requirements 9.1-9.7.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../../tests/property/helpers/example-plans";
import { checkPlan, resolvePlan } from "../../rules";
import type { GateCheck } from "../../rules";
import { planGuideParts } from "../guide-parts";
import { metered } from "./as-built";
import { classifyReading, staticKind } from "./reading";

const context = realContext();
const board = context.library.boardProfiles.get("esp32-devkit-v1-30pin")!.board;

function gates(stem: string) {
  const plan = buildablePlan(examplePlan(stem), context);
  const r = planGuideParts(resolvePlan(plan, context.library).resolved!, checkPlan(plan, context));
  if ("blocker" in r) throw new Error(r.blocker.reason);
  return r.value.gates;
}

const resistance = (expect: { min: number; max: number }): GateCheck => ({
  title: "t",
  mode: "resistance",
  red: "ref:X.1",
  black: "ref:Y.1",
  expect: { ...expect, unit: "ohm" },
  why: "w",
});

describe("classifyReading", () => {
  it("names kinds by mode, and isolation for a continuity check that expects none (9.1)", () => {
    const base: GateCheck = { title: "t", mode: "continuity", red: "a", black: "b", why: "w" };
    expect(staticKind({ ...base, expect: { state: "continuity" } })).toBe("continuity");
    expect(staticKind({ ...base, expect: { state: "no-continuity" } })).toBe("isolation");
    expect(staticKind({ ...base, mode: "diode" })).toBe("diode");
    expect(staticKind({ ...base, mode: "label-confirm" })).toBe("label-confirm");
    expect(staticKind({ ...base, mode: "self-test" })).toBe("self-test");
  });

  it("omits a resistance gate across a two-resistor bridge with no direct resistor between the probes (9.5)", () => {
    // x -R1- z -R2- y: nothing joins x and y directly, and the path through z makes the naive meter undecided.
    const c = metered({
      edges: [],
      resistors: [
        { ref: "R1", a: "x", b: "z", min: 990, max: 1010 },
        { ref: "R2", a: "z", b: "y", min: 990, max: 1010 },
      ],
      diodes: [],
    });
    expect(classifyReading(resistance({ min: 1900, max: 2100 }), { red: "x", black: "y" }, c, c, board)).toEqual({ omit: true });
  });

  it("asserts that a resistance reading does not depend on later steps (9.7)", () => {
    const at = metered({ edges: [], resistors: [{ ref: "R1", a: "x", b: "y", min: 990, max: 1010 }], diodes: [] });
    const without = metered({ edges: [], resistors: [{ ref: "R1", a: "x", b: "y", min: 990, max: 1010 }, { ref: "R2", a: "x", b: "y", min: 990, max: 1010 }], diodes: [] });
    expect(classifyReading(resistance({ min: 900, max: 1100 }), { red: "x", black: "y" }, at, at, board)).toMatchObject({ kind: "resistance", matches: true });
    expect(() => classifyReading(resistance({ min: 400, max: 1100 }), { red: "x", black: "y" }, at, without, board)).toThrow(/9\.7/);
  });

  it("makes a voltage check between two rail nets a rail-voltage gate with the board's interval (9.3)", () => {
    // HC-SR04 VCC is on VIN (4.3 to 5.25 V on USB) and GND on ground (0 V): 4.3 to 5.25 V.
    const g = gates("ultrasonic-distance").find((x) => x.id === "card:U1:supply-voltage")!;
    expect(g.kind).toBe("rail-voltage");
    expect(g.expect).toEqual({ min: 4.3, max: 5.25, unit: "V" });
    expect(g.fault_signature).toEqual([]);
  });

  it("keeps the rules' interval as a bound when a probe is not on a rail (9.4) and gives it no signature (10.7)", () => {
    const all = gates("plant-alarm");
    const out = all.find((x) => x.id === "imported-out-v:U1.AOUT:D34")!;
    expect(out).toMatchObject({ kind: "bound", expect: { min: 0, max: 3.4, unit: "V" }, fault_signature: [] });
    expect(all.find((x) => x.id === "card:U1:output-in-air")).toMatchObject({ kind: "bound", expect: { min: 1.8, max: 3, unit: "V" } });
    for (const g of all.filter((x) => x.kind === "self-test" || x.kind === "label-confirm")) expect(g.fault_signature).toEqual([]);
  });
});
