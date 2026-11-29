import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbRulePlan } from "../../tests/property/arbitraries/rule-plan";
import { realContext } from "../../tests/property/helpers/example-plans";
import { exampleRigs, rigNamed, rigOf } from "../../tests/helpers/lab-rig";
import { acceptFixes, checkPlan } from "../rules";
import { applyFault, circuitAt, flatSteps, injectableFaults, injectableLegFaults, judgeFault, plannerFaults, stepOfGate } from "./index";
import type { Fault } from "./index";
import { gridOf, isHoleOf, stripOf } from "../planner";

// Spec virtual-lab task 5.3 (faults half).

function deepFreeze<T>(x: T): T {
  if (x !== null && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x as object)) deepFreeze(v);
  }
  return x;
}

describe("planner fault injection (task 5.1, 5.3)", () => {
  const last = (n: number) => n - 1;

  it("every planner fault of the example builds changes the circuit once its wire or part is in", () => {
    for (const rig of exampleRigs()) {
      const { guide, plan, library, profile } = rig.ctx;
      const end = last(flatSteps(guide).length);
      const clean = circuitAt(guide, plan, library, profile, end, null);
      expect(clean.ok).toBe(true);
      if (!clean.ok) continue;
      for (const f of plannerFaults(guide, plan, library)!) {
        const faulted = applyFault(clean.circuit, f);
        // A rail end moved along its own rail stays in one strip: the planner lists it, and nothing changes.
        const sameStrip = f.change.type === "move-end" && f.should_be !== null && f.moved_to !== null && stripOf(f.should_be) === stripOf(f.moved_to);
        if (sameStrip) expect(faulted.elements, `${rig.stem}: ${f.id}`).toEqual(clean.circuit.elements);
        else expect(faulted.elements, `${rig.stem}: ${f.id}`).not.toEqual(clean.circuit.elements);
        expect(faulted.fault).toBe(f.id);
      }
    }
  });

  it("each of the six kinds can be injected (the feeder swap from a generated plan with both supply rails)", () => {
    const context = realContext();
    const seen = new Set<string>();
    const check = (rig: NonNullable<ReturnType<typeof rigOf>>) => {
      const { guide, plan, library, profile } = rig.ctx;
      const end = flatSteps(guide).length - 1;
      const clean = circuitAt(guide, plan, library, profile, end, null);
      if (!clean.ok) return;
      for (const f of plannerFaults(guide, plan, library)!) {
        if (seen.has(f.klass)) continue;
        const faulted = circuitAt(guide, plan, library, profile, end, f);
        const sameStrip = f.change.type === "move-end" && f.should_be !== null && f.moved_to !== null && stripOf(f.should_be) === stripOf(f.moved_to);
        if (sameStrip) continue;
        expect(faulted.ok && faulted.circuit.elements).not.toEqual(clean.circuit.elements);
        seen.add(f.klass);
      }
    };
    for (const rig of exampleRigs()) check(rig);
    if (seen.size < 6) {
      for (const generated of fc.sample(arbRulePlan(context.library), { numRuns: 400, seed: 20261129 })) {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) continue;
          plan = accepted.plan;
        }
        const rig = rigOf(plan);
        if (rig !== null) check(rig);
        if (seen.size === 6) break;
      }
    }
    expect([...seen].sort()).toEqual(["across-gap", "missing-wire", "one-column-off", "rotated-part", "swapped-wires", "wrong-rail"]);
  });

  it("no injectable fault puts a hole off the breadboards", () => {
    for (const rig of exampleRigs()) {
      const grid = gridOf(rig.ctx.profile);
      for (const f of injectableFaults(rig.ctx.guide, rig.ctx.plan, rig.ctx.library, flatSteps(rig.ctx.guide).length - 1)) {
        if (f.fault.moved_to !== null) expect(isHoleOf(grid, f.fault.moved_to), `${rig.stem}: ${f.id}`).toBe(true);
        if (f.fault.change.type === "rotate") for (const l of f.fault.change.legs) expect(isHoleOf(grid, l.hole)).toBe(true);
      }
    }
  });

  it("injectableFaults lists the faults of this stage and earlier ones, in rank order, with the planner's words", () => {
    const { ctx } = rigNamed("plant-alarm");
    const s0 = injectableFaults(ctx.guide, ctx.plan, ctx.library, 3);
    const all = injectableFaults(ctx.guide, ctx.plan, ctx.library, flatSteps(ctx.guide).length - 1);
    expect(s0.length).toBeGreaterThan(0);
    expect(s0.length).toBeLessThan(all.length);
    expect(s0.every((f) => f.stageIndex === 0)).toBe(true);
    for (let i = 1; i < all.length; i++) expect(all[i - 1].rank).toBeLessThanOrEqual(all[i].rank);
    expect(all.every((f) => f.words.length > 10 && f.id === f.fault.id)).toBe(true);
  });

  it("injectableLegFaults offers the bench's own leg-moved faults, labelled extra by kind", () => {
    const { ctx } = rigNamed("blink-button");
    const legs = injectableLegFaults(ctx.guide, ctx.plan, ctx.library, ctx.profile, flatSteps(ctx.guide).length - 1);
    expect(legs.length).toBeGreaterThan(0);
    expect(legs.every((f) => f.kind === "leg-moved")).toBe(true);
  });

  it("applyFault returns a copy and leaves the input deep-equal to a pre-call clone", () => {
    const { ctx } = rigNamed("blink-button");
    const end = flatSteps(ctx.guide).length - 1;
    const built = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, end, null);
    if (!built.ok) throw new Error("no circuit");
    const clone = structuredClone(built.circuit);
    const circuit = deepFreeze(built.circuit);
    for (const f of plannerFaults(ctx.guide, ctx.plan, ctx.library)!) {
      const out = applyFault(circuit, f as Fault);
      expect(out).not.toBe(circuit);
      expect(circuit).toEqual(clone);
    }
  });

  it("judgeFault gives a fault for blink-button and plant-alarm that makes a gate of the last module stage read wrong", () => {
    for (const stem of ["blink-button", "plant-alarm"]) {
      const { ctx } = rigNamed(stem);
      const j = judgeFault(ctx);
      expect(j.ok, stem).toBe(true);
      if (!j.ok) continue;
      const gate = ctx.guide.gates.find((g) => g.id === j.gateId)!;
      expect(gate.phase).toBe("unpowered");
      expect(gate.fault_signature.some((e) => e.id === j.fault.id)).toBe(true);
      expect(stepOfGate(ctx.guide, gate.id)).toBeGreaterThan(0);
    }
  });

  it("a guide with no catching gate gives NO_CATCHING_GATE and selects nothing", () => {
    const { ctx } = rigNamed("blink-button");
    const blind = { ...ctx, guide: { ...ctx.guide, gates: ctx.guide.gates.map((g) => ({ ...g, fault_signature: [] })) } };
    expect(judgeFault(blind)).toEqual({ ok: false, error: "NO_CATCHING_GATE", guide: ctx.guide.plan_title });
  });
});
