import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbRulePlan } from "../../tests/property/arbitraries/rule-plan";
import { buildablePlan, examplePlan, realContext } from "../../tests/property/helpers/example-plans";
import * as planner from "./index";
import { faultsOfGuide, planBuild } from "./index";
import type { BuildGuide, Fault, FaultKind, GuideFault } from "./index";
import { acceptFixes, checkPlan, resolvePlan } from "../rules";

// Spec virtual-lab task 1.2. The planner already exports what the lab needs
// (`enumerateFaults` for one stage, `faultsOfGuide` for a finished guide with rank
// and the Damaging_Fault classification, and the `Fault` type), so no planner file
// changed for task group 1; this test pins that export.

const context = realContext();
const STEMS = ["blink-button", "dual-mpu6050", "plant-alarm", "ultrasonic-distance", "ultrasonic-no-divider"];

function guides(): { stem: string; guide: BuildGuide; faults: GuideFault[] }[] {
  return STEMS.map((stem) => {
    const plan = buildablePlan(examplePlan(stem), context);
    const r = planBuild(plan, context);
    if (!r.ok) throw new Error(`${stem} does not plan: ${r.codes.join(",")}`);
    const resolved = resolvePlan(plan, context.library).resolved!;
    return { stem, guide: r.guide, faults: faultsOfGuide(r.guide, resolved) };
  });
}

describe("planner fault export for the lab (task 1.2)", () => {
  const all = guides();

  it("exports enumerateFaults, faultsOfGuide and the Fault type", () => {
    expect(typeof planner.enumerateFaults).toBe("function");
    expect(typeof planner.faultsOfGuide).toBe("function");
    const f: Fault | undefined = all[0].faults[0];
    expect(f).toBeDefined();
  });

  it("every fault carries a stable id, a kind, a stage, a rank and a damaging classification", () => {
    for (const { faults } of all) {
      for (const f of faults) {
        expect(f.id).toMatch(/^(missing|off|gap|swap|feeder-swap|rotate):/);
        expect(f.klass).toBeTruthy();
        expect(typeof f.stage).toBe("string");
        expect(f.rank).toBe(planner.FAULT_RANK[f.klass]);
        expect(f.damaging === null || typeof f.damaging === "string").toBe(true);
      }
    }
  });

  it("every id in every gate fault_signature appears in the enumeration", () => {
    for (const { stem, guide, faults } of all) {
      const ids = new Set(faults.map((f) => f.id));
      for (const g of guide.gates) for (const e of g.fault_signature) expect(ids.has(e.id), `${stem}: ${g.id} lists ${e.id}`).toBe(true);
    }
  });

  it("the order is deterministic and the same plan gives the same guide", () => {
    const again = guides();
    for (let i = 0; i < all.length; i++) {
      expect(again[i].faults.map((f) => f.id)).toEqual(all[i].faults.map((f) => f.id));
      expect(again[i].guide).toEqual(all[i].guide);
    }
  });

  it("all six kinds appear in at least one plan (examples first, then generated plans for the feeder swap)", () => {
    const kinds = new Set<FaultKind>(all.flatMap(({ faults }) => faults.map((f) => f.klass)));
    if (kinds.size < 6) {
      for (const generated of fc.sample(arbRulePlan(context.library), { numRuns: 400, seed: 20261129 })) {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) continue;
          plan = accepted.plan;
        }
        const r = planBuild(plan, context);
        const resolved = resolvePlan(plan, context.library).resolved;
        if (!r.ok || resolved === null) continue;
        for (const f of faultsOfGuide(r.guide, resolved)) kinds.add(f.klass);
        if (kinds.size === 6) break;
      }
    }
    expect([...kinds].sort()).toEqual(["across-gap", "missing-wire", "one-column-off", "rotated-part", "swapped-wires", "wrong-rail"]);
  });
});
