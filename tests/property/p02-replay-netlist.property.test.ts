import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { netMembers, planBuild, replayGuide } from "../../src/planner";
import { acceptFixes, checkPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 2: Replay reproduces the checked netlist
// **Validates: Requirements 13.3, 13.4, 13.5**
/**
 * Oracle: `checkPlan(plan).netlist`, compared by each net's sorted members.
 * Source: `replayGuide` on every guide `planBuild` writes, for generated plans
 * as written and, when the rules refuse them, after `acceptFixes`. Small plans
 * (at most two extra parts) keep the suite inside its time budget; the run
 * count stays at the floor.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

describe("planner P2: replay reproduces the checked netlist", () => {
  it("the nets rebuilt from a guide's placements and wires are the rule check's nets", () => {
    let guides = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 2), (generated) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const r = planBuild(plan, context);
        if (!r.ok) {
          expect(r.codes, plan.title).not.toContain("REPLAY_MISMATCH");
          return;
        }
        guides++;
        const check = checkPlan(plan, context);
        expect(netMembers(replayGuide(r.guide, real.library)), plan.title).toEqual(netMembers(check.netlist ?? { nets: [] }));
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
  }, 60000);
});
