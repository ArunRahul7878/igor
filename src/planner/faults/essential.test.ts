/**
 * Essential checks (planner addition to Requirement 11): the selection rule on
 * small hand-made inputs, and the counts on plant alarm.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../../tests/property/helpers/example-plans";
import type { GuideGate } from "../../parts";
import { checkPlan, resolvePlan } from "../../rules";
import type { GateRead } from "../gates/place";
import { planGuideParts } from "../guide-parts";
import { chooseEssential, effort } from "./essential";
import type { DamagePair } from "./essential";

function read(id: string, stage: number, faults: string[], over: Partial<GuideGate> = {}): GateRead {
  const gate = {
    id,
    ref: null,
    phase: "unpowered",
    kind: "continuity",
    red_node: "board:D1",
    black_node: "rail:GND",
    user_action: null,
    fault_signature: faults.map((f) => ({ id: f })),
    ...over,
  } as unknown as GuideGate;
  return { gate, stageId: `S${stage}`, moment: { stage, k: 1 }, mode: "continuity", points: { red: null, black: null }, held: [], alone: null };
}

describe("chooseEssential", () => {
  it("takes the gate covering most, then drops gates the others make redundant", () => {
    const pairs: DamagePair[] = ["a", "b", "c"].map((fault) => ({ fault, from: 1, at: 1 }));
    const reads = [read("g1", 1, ["a"]), read("g2", 1, ["a", "b"]), read("g3", 1, ["b", "c"]), read("g4", 1, ["c"])];
    const chosen = chooseEssential(reads, pairs);
    // Greedy picks g2 (or g3), then the other: two gates, and neither can go.
    expect([...chosen].sort()).toEqual(["g2", "g3"]);
  });

  it("prefers the easier gate on a tie: continuity before diode, a board pin before a part leg", () => {
    const pairs: DamagePair[] = [{ fault: "a", from: 1, at: 1 }];
    const diode = read("d", 1, ["a"], { kind: "diode" });
    const leg = read("l", 1, ["a"], { red_node: "part:LED1.A" });
    const pin = read("p", 1, ["a"]);
    expect([...chooseEssential([diode, leg, pin], pairs)]).toEqual(["p"]);
    expect(effort(pin.gate)).toBeLessThan(effort(leg.gate));
    expect(effort(leg.gate)).toBeLessThan(effort(diode.gate));
  });

  it("only counts a gate of a stage from the fault's stage to the damaged stage", () => {
    const pairs: DamagePair[] = [{ fault: "a", from: 1, at: 2 }];
    const late = read("late", 3, ["a"]);
    const ok = read("ok", 2, ["a"]);
    expect([...chooseEssential([late, ok], pairs)]).toEqual(["ok"]);
    expect(() => chooseEssential([late], pairs)).toThrow(/no protecting gate/);
  });

  it("never counts a powered gate or a label check", () => {
    const pairs: DamagePair[] = [{ fault: "a", from: 1, at: 1 }];
    expect(() => chooseEssential([read("p", 1, ["a"], { phase: "powered" })], pairs)).toThrow();
    expect(() => chooseEssential([read("l", 1, ["a"], { kind: "label-confirm" })], pairs)).toThrow();
  });
});

describe("plant alarm", () => {
  it("asks for a few required checks per stage and keeps every other gate for troubleshooting", () => {
    const context = realContext();
    const plan = buildablePlan(examplePlan("plant-alarm"), context);
    const check = checkPlan(plan, context);
    const resolved = resolvePlan(plan, context.library).resolved;
    if (resolved === null) throw new Error("did not resolve");
    const r = planGuideParts(resolved, check);
    if ("blocker" in r) throw new Error(r.blocker.code);
    const byId = new Map(r.value.gates.map((g) => [g.id, g]));
    const perStage = r.value.stages.map((s) => {
      const gates = s.steps.flatMap((x) => (x.kind === "gate" ? [byId.get(x.gate_id)!] : []));
      return { id: s.id, all: gates.length, essential: gates.filter((g) => g.purpose === "essential").length };
    });
    for (const s of perStage) expect(s.essential, s.id).toBeLessThanOrEqual(4);
    expect(perStage.reduce((n, s) => n + s.essential, 0)).toBeLessThan(perStage.reduce((n, s) => n + s.all, 0) / 3);
    for (const g of r.value.gates) expect(g.required).toBe(g.purpose !== "troubleshooting");
    const selfTest = byId.get("selftest:SW1");
    expect(selfTest?.troubleshoot?.[0]?.gate).toBe("gnd-cont:SW1.B:GND");
  });
});
