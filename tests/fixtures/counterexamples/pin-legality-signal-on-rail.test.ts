/**
 * Counterexample from tests/property/p08-pin-legality.property.test.ts (Property 5, P8).
 * Seed -575035224, path "2:0". Shrunk input: soil-moisture-capacitive AOUT (analog output)
 * wired to board.GND, wifi false. checkPlan raised no pin blocker; a signal on a supply or
 * ground header passed. The pin rules only looked at `board:` nodes, and header pins that
 * carry a rail become `rail:` nodes. Requirement 5.1 says a role not in the pin's `roles`
 * must block (the headers list only supply or ground roles).
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../property/helpers/real-library";
import type { IGORPlan } from "../../../src/parts";
import { checkPlan } from "../../../src/rules";

const real = loadRealLibrary();

function soilOn(label: string): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "Signal on a rail",
    board: "esp32-devkit-v1-30pin",
    parts: [{ ref: "U1", part: "soil-moisture-capacitive", variant: "v1-2" }],
    connections: [
      { from: "U1.VCC", to: "board.3V3" },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.AOUT", to: `board.${label}` },
    ],
  } as IGORPlan;
}

describe("counterexample: a signal pin wired to a supply or ground header", () => {
  it.each(["GND", "VIN", "3V3"])("AOUT on %s gives a pin blocker", (label) => {
    const result = checkPlan(soilOn(label), { library: real.library, validator: real.validator });
    const codes = result.problems.filter((p) => p.severity === "blocker").map((p) => p.code);
    expect(codes.some((code) => code === "PIN_NOT_ANALOG" || code === "PIN_ROLE_UNSUPPORTED")).toBe(true);
  });

  it("the fix moves only the signal wire, not the supply or ground wires", () => {
    const result = checkPlan(soilOn("GND"), { library: real.library, validator: real.validator });
    const problem = result.problems.find((p) => p.code === "PIN_NOT_ANALOG");
    const ops = problem?.fix?.ops ?? [];
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: "move-end", connection: 2 });
  });
});
