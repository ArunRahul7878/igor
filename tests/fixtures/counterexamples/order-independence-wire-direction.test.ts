/**
 * Counterexamples from tests/property/rules-order-independence.property.test.ts (Property 2).
 *
 * 1. Seed 1211489902, path "72:22:2:3:3:3:3:3:4". Shrunk input: a soil sensor on D33, a resistor
 *    R1 and the wire board.D13 to board.GND, with that wire written in the other direction.
 *    `GATE_COVERAGE_GAP` named the wire "board.D13 to board.GND" or "board.GND to board.D13" and
 *    its fault id carried the connection index and the side ("wrong-row:5:b" or ":a"), so the
 *    same problem read differently by wire direction.
 * 2. `dataFrom` listed imported card ids in the order of the plan's parts ("sg90","hc-sr04" or
 *    "hc-sr04","sg90").
 * Requirement 1.3: the same Netlist and the same set of Problems whatever the order.
 */
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../../src/parts";
import { checkPlan } from "../../../src/rules";
import { loadRealLibrary } from "../../property/helpers/real-library";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

const base = {
  igor_plan: "1.0",
  title: "Generated rule plan",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: true,
  source: { kind: "human" },
} as const;

describe("order independence counterexamples", () => {
  it("a wire written in the other direction gives the same coverage problems", () => {
    const connections = [
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.VCC", to: "board.3V3" },
      { from: "U1.AOUT", to: "board.D33" },
      { from: "board.D18", to: "R1.1" },
      { from: "R1.2", to: "board.3V3" },
      { from: "board.D13", to: "board.GND" },
    ];
    const plan = {
      ...base,
      parts: [
        { ref: "U1", part: "soil-moisture-capacitive", variant: "v2-0", name: "Soil sensor" },
        { ref: "R1", part: "resistor", value: "330R", name: "Extra resistor" },
      ],
      connections,
    } as unknown as IGORPlan;
    const flipped = {
      ...plan,
      connections: connections.map((c, i) => (i === 5 ? { from: c.to, to: c.from } : c)),
    } as IGORPlan;
    const gaps = (p: IGORPlan): Array<[string, string]> =>
      checkPlan(p, context)
        .problems.filter((x) => x.code === "GATE_COVERAGE_GAP")
        .map((x): [string, string] => [x.message, x.reason])
        .sort();
    expect(gaps(plan).length).toBeGreaterThan(0);
    expect(gaps(flipped)).toStrictEqual(gaps(plan));
  });

  it("dataFrom is sorted whatever the order of the parts", () => {
    const connections = [
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.VCC", to: "board.5V" },
      { from: "U1.SIG", to: "board.D18" },
      { from: "U2.GND", to: "board.GND" },
      { from: "U2.VCC", to: "board.5V" },
      { from: "U2.Trig", to: "board.D18" },
    ];
    const parts = [
      { ref: "U1", part: "sg90" },
      { ref: "U2", part: "hc-sr04" },
    ];
    const run = (p: typeof parts): string[][] =>
      checkPlan({ ...base, parts: p, connections } as IGORPlan, context)
        .problems.filter((x) => x.dataFrom !== undefined)
        .map((x) => x.dataFrom as string[]);
    const forward = run(parts);
    expect(forward.length).toBeGreaterThan(0);
    for (const ids of forward) expect(ids).toStrictEqual([...ids].sort());
    expect(run([...parts].reverse())).toStrictEqual(forward);
  });
});
