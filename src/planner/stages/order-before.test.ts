/**
 * Spec planner task 4.4 (steps and order_before). Validates: Requirements 6.1 to 6.8, 7.1 to 7.9.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../../tests/property/helpers/example-plans";
import type { GuideGate, IGORPlan, Wire } from "../../parts";
import { checkPlan, resolvePlan } from "../../rules";
import type { GateRequirement, ResolvedPlan } from "../../rules";
import { requireFootprint } from "../footprint/read";
import { gridOf } from "../layout/breadboard-model";
import { placeAll } from "../layout/place";
import { buildWires } from "../layout/wires";
import type { Footprint } from "../types";
import { groupModules } from "./group";
import { applyOrderBefore, renumberWires, wireOfGate } from "./order-before";
import { buildSteps, draftStages } from "./steps";
import type { StageDraft } from "./steps";

const context = realContext();

function setup(plan: IGORPlan): { resolved: ResolvedPlan; gates: GateRequirement[]; wires: Wire[]; drafts: StageDraft[] } {
  const fixed = buildablePlan(plan, context);
  const check = checkPlan(fixed, context);
  const resolved = resolvePlan(fixed, context.library).resolved;
  if (resolved === null) throw new Error("did not resolve");
  const fps = new Map<string, Footprint | null>();
  for (const p of resolved.parts) {
    const r = requireFootprint(p);
    if ("blocker" in r) throw new Error(r.blocker.reason);
    fps.set(p.ref, r.footprint);
  }
  const grid = gridOf(resolved.board);
  const modules = groupModules(resolved);
  const layout = placeAll(resolved, grid, fps, modules);
  if ("blocker" in layout) throw new Error(layout.blocker.reason);
  const wired = buildWires(resolved, layout, grid, modules);
  if ("blocker" in wired) throw new Error(wired.blocker.reason);
  return { resolved, gates: check.gates, wires: wired.wires, drafts: draftStages(modules, wired.wires) };
}

function connectionText(resolved: ResolvedPlan, w: Wire | undefined): string {
  const c = resolved.connections.find((x) => x.index === w?.connection_index);
  return [c?.from?.text, c?.to?.text].sort().join(" - ");
}

describe("draftStages and buildSteps", () => {
  it("makes S0 for the feeders and one stage per module (6.1, 6.2)", () => {
    const { drafts, wires } = setup(examplePlan("plant-alarm"));
    expect(drafts.map((d) => [d.id, d.kind, d.refs.join("+")])).toEqual([
      ["S0", "power", ""],
      ["S1", "module", "BZ1"],
      ["S2", "module", "LED1+R1"],
      ["S3", "module", "SW1"],
      ["S4", "module", "U1"],
    ]);
    expect(drafts[0].wires.every((id) => wires.find((w) => w.id === id)?.connection_index === null)).toBe(true);
  });

  it("emits the fixed order of 6.4, plug-in and stage-done even with no powered gate (6.6-6.8)", () => {
    const gate = (id: string, phase: GuideGate["phase"], ref: string | null): GuideGate =>
      ({ id, phase, ref }) as unknown as GuideGate;
    const wires = [{ id: "W01" }, { id: "W02" }] as Wire[];
    const steps = buildSteps(
      { id: "S1", refs: ["R1", "LED1"] },
      wires,
      { partAlone: [gate("pa", "part-alone", "LED1")], unpowered: [gate("u1", "unpowered", "R1"), gate("u2", "unpowered", "R1")], powered: [], selfTest: [] },
      { afterWire: new Map([["u1", "W01"]]) },
    );
    expect(steps.map((s) => `${s.id}:${s.kind}:${"gate_id" in s ? s.gate_id : "wire_id" in s ? s.wire_id : "ref" in s ? s.ref : ""}`)).toEqual([
      "S1.1:unplug:",
      "S1.2:confirm-labels:LED1",
      "S1.3:gate:pa",
      "S1.4:place-part:R1",
      "S1.5:place-part:LED1",
      "S1.6:place-wire:W01",
      "S1.7:gate:u1",
      "S1.8:place-wire:W02",
      "S1.9:gate:u2",
      "S1.10:plug-in:",
      "S1.11:stage-done:",
    ]);
    const unplug = steps[0];
    expect("text" in unplug && unplug.text.startsWith("Unplug USB")).toBe(true);
    const plug = steps.find((s) => s.kind === "plug-in");
    expect(plug !== undefined && "text" in plug && /only when every meter check/.test(plug.text)).toBe(true);
  });
});

describe("applyOrderBefore", () => {
  it("puts the divider-tap check right before the tap wire, with the tap wire last in its stage (7.1-7.3)", () => {
    // ultrasonic-distance: R1 (2.2 kΩ) from Echo to the tap, R2 (3.3 kΩ) from the tap to GND.
    // Tap voltage with Echo at 5 V: 5 V × 3.3k / (2.2k + 3.3k) = 5 × 0.6 = 3.0 V, under the 3.3 V pin.
    // The tap must be measured against GND (R2 alone, 3135 to 3465 Ω) before it is wired to D19.
    const { resolved, gates, wires, drafts } = setup(examplePlan("ultrasonic-distance"));
    const tap = gates.find((g) => g.id === "divider-tap:R2");
    expect(tap?.order_before).toBe("sig-cont:R1.2:D19");
    const r = applyOrderBefore(drafts, gates, resolved, wires);
    if ("blocker" in r) throw new Error(r.blocker.reason);
    const target = r.beforeWire.get("divider-tap:R2");
    const wire = wires.find((w) => w.id === target);
    expect(connectionText(resolved, wire)).toBe("R1.2 - board.D19");
    const stage = r.stages.find((s) => s.wires.includes(target ?? ""));
    expect(stage?.id).toBe("S2");
    expect(stage?.wires[stage.wires.length - 1]).toBe(target);
    expect(r.heldIn.size).toBe(0);
  });

  it("holds the wire of a powered order_before back in a Sub_Stage after its stage (7.4, 7.5)", () => {
    const { resolved, gates, wires, drafts } = setup(examplePlan("plant-alarm"));
    const r = applyOrderBefore(drafts, gates, resolved, wires);
    if ("blocker" in r) throw new Error(r.blocker.reason);
    expect(r.stages.map((s) => s.id)).toEqual(["S0", "S1", "S2", "S3", "S4", "S4a"]);
    const sub = r.stages[5];
    expect(sub).toMatchObject({ kind: "sub", parent: "S4", refs: [] });
    expect(sub.wires).toHaveLength(1);
    expect(connectionText(resolved, wires.find((w) => w.id === sub.wires[0]))).toBe("U1.AOUT - board.D34");
    expect(r.stages[4].wires).not.toContain(sub.wires[0]);
    expect(r.poweredIn.get("imported-out-v:U1.AOUT:D34")).toBe("S4");
    // Renumbering follows step order and moves the held wire's stage_id.
    const renumbered = renumberWires(r.stages, wires);
    expect(renumbered.wires.map((w) => w.id)).toEqual(renumbered.wires.map((_, i) => `W${String(i + 1).padStart(2, "0")}`));
    expect(renumbered.wires[renumbered.wires.length - 1].stage_id).toBe("S4a");
  });

  it("finds the wire of a gate from its two probe points (7.2)", () => {
    const { resolved, gates, wires } = setup(examplePlan("blink-button"));
    const sig = gates.find((g) => g.id === "sig-cont:SW1.A:D27");
    expect(connectionText(resolved, wireOfGate(sig!, resolved, wires) ?? undefined)).toBe("SW1.A - board.D27");
    const notAWire = gates.find((g) => g.id === "card:SW1:open-when-released");
    expect(wireOfGate(notAWire!, resolved, wires)).toBeNull();
  });

  it("refuses an order_before whose target gate is missing or is not a wire (7.7, 7.8)", () => {
    const { resolved, gates, wires, drafts } = setup(examplePlan("blink-button"));
    const base = gates.find((g) => g.id === "gnd-cont:LED1.K:GND")!;
    const missing = applyOrderBefore(drafts, [...gates, { ...base, id: "x:missing", order_before: "no-such-gate" }], resolved, wires);
    expect("blocker" in missing && missing.blocker.code).toBe("ORDER_TARGET_MISSING");
    if ("blocker" in missing) expect(missing.blocker.reason).toContain("x:missing");
    const notWire = applyOrderBefore(drafts, [...gates, { ...base, id: "x:not-wire", order_before: "card:SW1:open-when-released" }], resolved, wires);
    expect("blocker" in notWire && notWire.blocker.code).toBe("ORDER_TARGET_NOT_A_WIRE");
    if ("blocker" in notWire) expect(notWire.blocker.reason).toContain("card:SW1:open-when-released");
  });
});
