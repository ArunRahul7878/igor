import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { circuitAt, flatSteps, plannerFaults, readGate } from "../../src/lab";
import { exampleRigs } from "../helpers/lab-rig";
import { fcParams } from "./helpers/fc-config";

// Feature: virtual-lab, Property 5: L2 Fault and fix
// **Validates: Requirements 7.4, 16.1, 16.2, 16.3**
/**
 * For any example guide, step and injectable fault: removing the fault is
 * `circuitAt(..., null)`, and it gives back a circuit deep-equal to the one built
 * before the fault was injected, and every gate that passed before passes again.
 * (The lab keeps no inverse patch, so the comparison is against a fresh build.)
 */

const rigs = exampleRigs();

describe("L2: injecting a fault and removing it restores the circuit and every gate", () => {
  it("holds", () => {
    fc.assert(
      fc.property(fc.nat(rigs.length - 1), fc.nat(), fc.nat(), fc.nat(), (r, fi, si, gi) => {
        const { ctx } = rigs[r];
        const faults = plannerFaults(ctx.guide, ctx.plan, ctx.library)!;
        const steps = flatSteps(ctx.guide);
        const fault = faults[fi % faults.length];
        const step = si % steps.length;
        const before = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, step, null);
        const during = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, step, fault);
        const after = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, step, null);
        expect(after).toEqual(before);
        expect(before.ok && during.ok).toBe(true);
        if (during.ok) expect(during.circuit.fault).toBe(fault.id);
        if (before.ok) expect(before.circuit.fault).toBeUndefined();

        const gates = ctx.guide.gates;
        const gate = gates[gi % gates.length];
        const clean = readGate(ctx, gate, null);
        readGate(ctx, gate, fault);
        const restored = readGate(ctx, gate, null);
        expect(restored).toEqual(clean);
        if (clean.pass === true) expect(restored.pass).toBe(true);
      }),
      fcParams(),
    );
  }, 60000);
});
