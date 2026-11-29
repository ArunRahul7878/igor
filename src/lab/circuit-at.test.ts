import { describe, expect, it } from "vitest";
import { exampleRigs, rigNamed } from "../../tests/helpers/lab-rig";
import { circuitAt, flatSteps, plannerFaults, stepOfGate } from "./index";

function deepFreeze<T>(x: T): T {
  if (x !== null && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x as object)) deepFreeze(v);
  }
  return x;
}

describe("circuitAt: the circuit of a planner guide at one step (task 3.1)", () => {
  const { ctx } = rigNamed("blink-button");
  const at = (step: number, fault: Parameters<typeof circuitAt>[5] = null) => circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, step, fault);

  it("builds the board first, then parts and wires as their steps come", () => {
    const steps = flatSteps(ctx.guide);
    const board = steps.findIndex((s) => s.step.kind === "place-board");
    const r0 = at(board - 1);
    const r1 = at(board);
    expect(r0.ok && r0.circuit.board).toBeNull();
    expect(r1.ok && r1.circuit.board?.pins.length).toBeGreaterThan(0);
    const last = at(steps.length - 1);
    expect(last.ok).toBe(true);
    if (last.ok) {
      const refs = last.circuit.elements.flatMap((e) => (e.kind === "resistor" || e.kind === "diode" ? [e.ref] : []));
      expect(refs.sort()).toEqual(["LED1", "R1"]);
      const r = last.circuit.elements.find((e) => e.kind === "resistor");
      expect(r?.kind === "resistor" && r.ohms).toBe(220);
      expect(last.circuit.missing.some((m) => m.field === "value")).toBe(false);
    }
  });

  it("is powered only between a plug-in step and the next unplug step", () => {
    const steps = flatSteps(ctx.guide);
    const plug = steps.find((s) => s.step.kind === "plug-in")!.index;
    const unplug = steps.find((s) => s.index > plug && s.step.kind === "unplug")!.index;
    const state = (i: number) => {
      const r = at(i);
      return r.ok && r.circuit.powered;
    };
    expect(state(plug - 1)).toBe(false);
    expect(state(plug)).toBe(true);
    expect(state(unplug)).toBe(false);
  });

  it("gives reasons, never a throw, for a step out of range or a part the plan does not name", () => {
    expect(at(-1).ok).toBe(false);
    expect(at(10_000).ok).toBe(false);
    expect(at(1.5).ok).toBe(false);
    const noParts = { ...ctx.plan, parts: ctx.plan.parts.filter((p) => p.ref !== "R1") as unknown as typeof ctx.plan.parts };
    const r = circuitAt(ctx.guide, noParts, ctx.library, ctx.profile, flatSteps(ctx.guide).length - 1, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons.join(" ")).toContain("R1");
  });

  it("is deterministic and never mutates its inputs (deep-frozen)", () => {
    for (const rig of exampleRigs()) {
      const { guide, plan, library, profile } = rig.ctx;
      const g = structuredClone(guide);
      const p = structuredClone(plan);
      deepFreeze(g);
      deepFreeze(p);
      const faults = plannerFaults(g, p, library) ?? [];
      const last = flatSteps(g).length - 1;
      const a = circuitAt(g, p, library, profile, last, null);
      const b = circuitAt(g, p, library, profile, last, null);
      expect(a).toEqual(b);
      if (faults.length > 0) {
        const f = faults[0];
        expect(circuitAt(g, p, library, profile, last, f)).toEqual(circuitAt(g, p, library, profile, last, f));
      }
    }
  });

  it("injects a planner fault: a wire left out disappears from the circuit and the copy names the fault", () => {
    const last = flatSteps(ctx.guide).length - 1;
    const clean = at(last);
    const f = plannerFaults(ctx.guide, ctx.plan, ctx.library)!.find((x) => x.id === "missing:W02")!;
    const faulted = at(last, f);
    expect(clean.ok && faulted.ok).toBe(true);
    if (clean.ok && faulted.ok) {
      expect(clean.circuit.elements.some((e) => e.kind === "wire" && e.id === "W02")).toBe(true);
      expect(faulted.circuit.elements.some((e) => e.kind === "wire" && e.id === "W02")).toBe(false);
      expect(faulted.circuit.fault).toBe("missing:W02");
      expect(clean.circuit.fault).toBeUndefined();
    }
  });

  it("a fault whose wire is not placed yet changes nothing on the circuit", () => {
    const f = plannerFaults(ctx.guide, ctx.plan, ctx.library)!.find((x) => x.id === "missing:W06")!;
    const early = stepOfGate(ctx.guide, "feeder:A:L-");
    const a = at(early);
    const b = at(early, f);
    expect(a.ok && b.ok && b.circuit.elements).toEqual(a.ok && a.circuit.elements);
  });
});
