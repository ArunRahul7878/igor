import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../parts";
import { applyFixes } from "../index";
import type { CheckResult, Fix, Problem } from "../types";

const plan = {
  igor_plan: "1.0",
  title: "t",
  board: "b",
  power: { source: "usb" },
  wifi: false,
  parts: [{ ref: "LED1", part: "led-5mm" }],
  connections: [
    { from: "board.D18", to: "LED1.A" },
    { from: "LED1.K", to: "board.GND" },
  ],
  source: { kind: "human" },
} as unknown as IGORPlan;

function resultOf(...fixes: Fix[]): CheckResult {
  const problems = fixes.map((fix) => ({ fix }) as unknown as Problem);
  return { problems } as unknown as CheckResult;
}

const fixA: Fix = {
  id: "a",
  summary: "a",
  ops: [
    { op: "add-part", part: { ref: "R1", part: "resistor", value: "220R" } },
    { op: "add-connection", from: "R1.1", to: "board.D18" },
    { op: "add-connection", from: "R1.2", to: "LED1.A" },
    { op: "remove-connection", connection: 0 },
  ],
};
const fixB: Fix = {
  id: "b",
  summary: "b",
  ops: [
    { op: "add-part", part: { ref: "R1", part: "resistor", value: "4.7k" } },
    { op: "add-connection", from: "R1.1", to: "board.D19" },
    { op: "add-connection", from: "R1.2", to: "board.3V3" },
  ],
};

describe("applyFixes", () => {
  it("does not mutate the input and never removes a part", () => {
    const copy = structuredClone(plan);
    const out = applyFixes(plan, resultOf(fixA));
    expect(plan).toEqual(copy);
    expect(out.parts.map((p) => p.ref)).toEqual(["LED1", "R1"]);
    expect(out.connections).toHaveLength(3);
  });

  it("applies identical fixes once", () => {
    const once = applyFixes(plan, resultOf(fixA));
    expect(applyFixes(plan, resultOf(fixA, structuredClone(fixA)))).toEqual(once);
  });

  it("applies an identical operation once when fixes overlap", () => {
    const shared: Fix = { id: "c", summary: "c", ops: [{ op: "remove-connection", connection: 0 }, ...fixB.ops.slice(0, 0)] };
    const out = applyFixes(plan, resultOf(fixA, shared));
    expect(out.connections).toHaveLength(3);
  });

  it("gives distinct fixes that pick the same new ref different refs, in problem order", () => {
    const out = applyFixes(plan, resultOf(fixA, fixB));
    expect(out.parts.map((p) => `${p.ref}:${p.value ?? ""}`)).toEqual(["LED1:", "R1:220R", "R2:4.7k"]);
    expect(out.connections).toContainEqual({ from: "R2.1", to: "board.D19" });
    expect(out.connections).toContainEqual({ from: "R2.2", to: "board.3V3" });
    expect(applyFixes(plan, resultOf(fixA, fixB))).toEqual(out);
  });

  it("resolves connection indexes against the original plan", () => {
    const move: Fix = { id: "m", summary: "m", ops: [{ op: "move-end", connection: 1, end: "to", to: "board.GND2" }] };
    const out = applyFixes(plan, resultOf(fixA, move));
    expect(out.connections).toContainEqual({ from: "LED1.K", to: "board.GND2" });
  });

  it("leaves a plan that already has the fix unchanged", () => {
    const fix: Fix = { id: "x", summary: "x", ops: [fixA.ops[0], fixA.ops[1], fixA.ops[2]] };
    const once = applyFixes(plan, resultOf(fix));
    expect(applyFixes(once, resultOf(fix))).toEqual(once);
  });
});
