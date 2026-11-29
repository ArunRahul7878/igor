import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GuideGate, IGORBuildGuide, IGORPlan } from "../../src/parts";
import { gridOf, planBuild, planGuideParts } from "../../src/planner";
import type { GuideParts } from "../../src/planner";
import { acceptFixes, checkPlan, resolvePlan } from "../../src/rules";
import type { ResolvedPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { examplePlan } from "./helpers/example-plans";
import { fcParams } from "./helpers/fc-config";
import { oraclePairs, protecting, uncaught } from "./helpers/p6-oracle";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 6e: The required gates alone catch every damaging fault before its stage is powered, and none of them can be dropped
// **Validates: Requirements 11.2 (essential-checks addition, docs/kiro-log.md)**
/**
 * Oracle: the independent Property 6 oracle (helpers/p6-oracle.ts, no planner
 * fault code), read over the gates marked `required: true` only. Every
 * damaging fault must be in the signature of a required protecting gate of a
 * stage from the fault's own stage up to the stage whose power-on it would
 * damage. Minimality is tested, not claimed: for each required protecting
 * gate, the required set without it leaves some damaging fault uncaught.
 * Also: every gate carries `required` and `purpose`; troubleshooting gates are
 * the non-required ones; label checks and checks with power are required; a
 * `troubleshoot` list names only non-required gates of the guide.
 *
 * Sources: `planGuideParts` on generated plans, the final guide of `planBuild`
 * on smaller generated plans, and the example plans.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

function shape(gates: readonly GuideGate[], label: string): void {
  const ids = new Set(gates.map((g) => g.id));
  for (const g of gates) {
    expect(typeof g.required, `${label}: ${g.id} has required`).toBe("boolean");
    expect(g.required, `${label}: ${g.id} purpose ${g.purpose}`).toBe(g.purpose !== "troubleshooting");
    if (g.kind === "label-confirm") expect(g.purpose, `${label}: ${g.id}`).toBe("labels");
    if (g.phase === "powered" || g.phase === "self-test") expect(g.purpose, `${label}: ${g.id}`).toBe("confirm");
    if (g.purpose === "essential") expect(protecting(g), `${label}: ${g.id} essential but not protecting`).toBe(true);
    for (const t of g.troubleshoot ?? []) {
      expect(ids.has(t.gate), `${label}: ${g.id} troubleshoots with unknown ${t.gate}`).toBe(true);
      expect(gates.find((x) => x.id === t.gate)?.required, `${label}: ${t.gate} offered for troubleshooting`).toBe(false);
    }
  }
}

/** Required alone catch everything; removing any one essential gate leaves a damaging fault uncaught. Returns the essential count. */
function essentialHolds(v: GuideParts, resolved: ResolvedPlan, label: string): number {
  shape(v.gates, label);
  const required = v.gates.filter((g) => g.required === true);
  const pairs = oraclePairs(v, resolved);
  expect(
    uncaught(v, pairs, required).map((p) => `${label}: damaging fault ${p.fault} (stage ${v.stages[p.from].id}) is not caught by a required gate by stage ${v.stages[p.at].id}`),
  ).toEqual([]);
  const essential = required.filter(protecting);
  for (const g of essential) {
    const without = required.filter((x) => x.id !== g.id);
    expect(uncaught(v, pairs, without).length, `${label}: required gate ${g.id} can be dropped`).toBeGreaterThan(0);
  }
  return essential.length;
}

function fromGuide(g: IGORBuildGuide, resolved: ResolvedPlan): GuideParts {
  return { grid: gridOf(resolved.board), stages: g.stages, gates: g.gates, placements: g.placements, wires: g.wires } as unknown as GuideParts;
}

function prepared(generated: IGORPlan) {
  let plan = generated;
  let check = checkPlan(plan, context);
  if (!check.buildable) {
    const accepted = acceptFixes(plan, context);
    if (!accepted.result.buildable) return null;
    plan = accepted.plan;
    check = accepted.result;
  }
  const resolved = resolvePlan(plan, real.library).resolved;
  return resolved === null ? null : { plan, check, resolved };
}

describe("planner P6e: the required gates alone catch every damaging fault, and are irreducible", () => {
  it("holds for every guide planGuideParts writes", () => {
    let guides = 0;
    let essential = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), (generated) => {
        const p = prepared(generated);
        if (p === null) return;
        const r = planGuideParts(p.resolved, p.check);
        if ("blocker" in r) return;
        guides++;
        essential += essentialHolds(r.value, p.resolved, p.plan.title);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
    expect(essential).toBeGreaterThan(0);
  }, 60000);

  it("holds for the final guide of planBuild (smaller plans)", () => {
    let guides = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 2), (generated) => {
        const p = prepared(generated);
        if (p === null) return;
        const r = planBuild(p.plan, context);
        if (!r.ok) return;
        guides++;
        essentialHolds(fromGuide(r.guide, p.resolved), p.resolved, `${p.plan.title} (planBuild)`);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
  }, 60000);

  it("holds for the example plans", () => {
    let guides = 0;
    for (const stem of ["plant-alarm", "blink-button", "ultrasonic-distance", "ultrasonic-no-divider", "dual-mpu6050"]) {
      const p = prepared(examplePlan(stem));
      if (p === null) continue;
      const r = planBuild(p.plan, context);
      if (!r.ok) continue;
      guides++;
      expect(essentialHolds(fromGuide(r.guide, p.resolved), p.resolved, stem)).toBeGreaterThan(0);
    }
    expect(guides).toBe(5);
  }, 60000);
});
