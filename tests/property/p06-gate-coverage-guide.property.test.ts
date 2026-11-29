import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { gridOf, planBuild, planGuideParts } from "../../src/planner";
import type { GuideParts } from "../../src/planner";
import { acceptFixes, checkPlan, resolvePlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { checkCovered } from "./helpers/p6-oracle";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 6: Every damaging fault is caught before its stage is powered
// **Validates: Requirements 11.2, 11.3, 11.4**
/**
 * Oracle, written from the spec and sharing no code with src/planner/faults:
 * from the guide's own placements, wires and steps it rebuilds each stage's
 * build (its own strip keys and union-find), enumerates the single faults of
 * Requirement 10.1 by the planner's documented ids, and classifies each one
 * with the Glossary's Damaging_Fault at the end of the wiring of its stage and
 * of every later stage. Every damaging fault must appear in the
 * `fault_signature` of a part-alone or unpowered, non-label gate of a stage
 * from the fault's own stage up to that stage, so it is caught before the
 * power-on at which it can do damage. When the planner refuses with
 * GUIDE_COVERAGE_GAP, the problem must name a fault and a stage.
 *
 * Source: the planner pipeline through task group 5 (`planGuideParts`) on
 * rule-checked plans; and (planner-3) the final guide of `planBuild` as a
 * second source on smaller plans, read with the same oracle.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

describe("planner P6: every damaging fault is caught before power", () => {
  it("holds for every guide the planner writes; a refusal names the fault and the stage", () => {
    let guides = 0;
    let damagingSeen = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), (generated) => {
        let plan = generated;
        let check = checkPlan(plan, context);
        if (!check.buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
          check = accepted.result;
        }
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null) return;
        const r = planGuideParts(resolved, check);
        if ("blocker" in r) {
          if (r.blocker.code === "GUIDE_COVERAGE_GAP") expect(r.blocker.reason).toMatch(/^Damaging fault \S+ \(.+\) of stage S\d+\w* /);
          return;
        }
        guides++;
        damagingSeen += checkCovered(r.value, resolved, plan.title);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
    expect(damagingSeen).toBeGreaterThan(0);
  }, 60000);

  it("holds for the final guide of planBuild (second source, smaller plans)", () => {
    let guides = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 2), (generated) => {
        let plan = generated;
        let check = checkPlan(plan, context);
        if (!check.buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
          check = accepted.result;
        }
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null) return;
        const r = planBuild(plan, context);
        if (!r.ok) return;
        // The oracle reads the grid, stages, gates, placements and wires: all from the guide and the board.
        const g = r.guide;
        const v = { grid: gridOf(resolved.board), stages: g.stages, gates: g.gates, placements: g.placements, wires: g.wires } as unknown as GuideParts;
        guides++;
        checkCovered(v, resolved, `${plan.title} (planBuild)`);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
  }, 60000);
});
