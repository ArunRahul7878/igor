import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { circuitAt, flatSteps, measure, plannerFaults, simulateRun, simulateSelfTest } from "../../src/lab";
import { exampleRigs } from "../helpers/lab-rig";
import { fcParams } from "./helpers/fc-config";

// Feature: virtual-lab, Property 6: L3a Self-test honesty
// Feature: virtual-lab, Property 7: L3b Simulated flag and trust untouched
// **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 9.4, 11.1, 11.3, 17.1, 17.2, 17.3, 17.4**

const rigs = exampleRigs();

function full(r: (typeof rigs)[number], fault: Parameters<typeof circuitAt>[5]) {
  const { ctx } = r;
  const built = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, flatSteps(ctx.guide).length - 1, fault, { powered: true });
  if (!built.ok) throw new Error(built.reasons.join(" "));
  return built.circuit;
}

describe("L3a: a self-test does not pass on a part with a fault, and passes inside the card's bounds without one", () => {
  it("fault-free: every part's self-test is a pass with a value inside the card's pass bounds, or unknown when the card has none", () => {
    for (const rig of rigs) {
      const circuit = full(rig, null);
      for (const p of rig.ctx.plan.parts) {
        const card = rig.ctx.library.partCards.get(p.part)!.card;
        const t = simulateSelfTest(rig.ctx, p.ref, circuit);
        const spec = card.checks.self_test;
        if (spec === null || spec === undefined) {
          expect(t.ok, `${rig.stem}: ${p.ref}`).toBe("unknown");
          continue;
        }
        expect(t.ok, `${rig.stem}: ${p.ref}`).toBe(true);
        if (t.ok !== true) continue;
        const pass = spec.pass as Record<string, unknown>;
        for (const [k, v] of Object.entries(pass)) {
          if (k.endsWith("_min") && typeof v === "number") {
            const base = k.slice(0, -4);
            const max = pass[`${base}_max`];
            const got = t.value[base] as number;
            expect(got).toBeGreaterThanOrEqual(v);
            if (typeof max === "number") expect(got).toBeLessThanOrEqual(max);
          } else if (!k.endsWith("_max")) expect(t.value[k]).toEqual(v);
        }
      }
    }
  });

  it("a part turned round (or with a wire of its own left out or moved) does not pass its self-test", () => {
    fc.assert(
      fc.property(fc.nat(rigs.length - 1), fc.nat(), (r, fi) => {
        const rig = rigs[r];
        const faults = plannerFaults(rig.ctx.guide, rig.ctx.plan, rig.ctx.library)!;
        // The faulted part set comes from the planner's own fault data, apart from the lab's wiring check.
        const candidates = faults.filter((f) => f.suspect && "ref" in f.suspect);
        if (candidates.length === 0) return;
        const f = candidates[fi % candidates.length];
        const ref = (f.suspect as { ref: string }).ref;
        const card = rig.ctx.library.partCards.get(rig.ctx.plan.parts.find((p) => p.ref === ref)!.part)!.card;
        if (card.checks.self_test === null || card.checks.self_test === undefined) return;
        const t = simulateSelfTest(rig.ctx, ref, full(rig, f));
        expect(t.ok, `${rig.stem}: ${f.id}`).not.toBe(true);
      }),
      fcParams(),
    );
  }, 60000);
});

describe("L3b: everything simulated is flagged, and cards and board profile are never changed", () => {
  it("measure, simulateSelfTest and simulateRun say simulated and leave cards and profile deep-equal", () => {
    fc.assert(
      fc.property(fc.nat(rigs.length - 1), fc.nat(), fc.constantFrom("continuity", "resistance", "dc-voltage", "diode" as const), (r, n, mode) => {
        const rig = rigs[r];
        const cardsBefore = JSON.stringify([...rig.ctx.library.partCards.values()]);
        const profileBefore = JSON.stringify(rig.ctx.profile);
        const circuit = full(rig, null);
        const nodes = circuit.nodes;
        const m = measure(circuit, nodes[n % nodes.length], nodes[(n * 7 + 1) % nodes.length], mode);
        expect(m.simulated).toBe(true);
        const p = rig.ctx.plan.parts[n % rig.ctx.plan.parts.length];
        expect(simulateSelfTest(rig.ctx, p.ref, circuit).simulated).toBe(true);
        expect(simulateRun(rig.ctx, new Set()).simulated).toBe(true);
        expect(JSON.stringify([...rig.ctx.library.partCards.values()])).toBe(cardsBefore);
        expect(JSON.stringify(rig.ctx.profile)).toBe(profileBefore);
      }),
      { ...fcParams(), numRuns: Math.max(500, (fcParams().numRuns as number)) },
    );
  }, 60000);
});
