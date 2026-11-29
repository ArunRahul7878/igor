import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GuideGate, GuideStage, IGORPlan } from "../../src/parts";
import {
  applyOrderBefore,
  buildSteps,
  buildWires,
  draftStages,
  gridOf,
  planBuildDetailed,
  groupModules,
  placeAll,
  renumberWires,
  requireFootprint,
} from "../../src/planner";
import type { Footprint } from "../../src/planner";
import { acceptFixes, checkPlan, resolvePlan } from "../../src/rules";
import type { CheckResult, ResolvedPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 5: No powered/self-test gate precedes its stage's continuity gates
// **Validates: Requirements 7.9, 6.4, 6.7**
/**
 * Oracle: a plain linear scan of each stage's steps. The index of the plug-in
 * step must be greater than the index of every part-alone and unpowered gate
 * step of that stage and smaller than every powered and self-test gate step,
 * with each gate's phase looked up in the flat gate list; there is exactly one
 * plug-in step. No re-implementation of the placement.
 *
 * Source (task group 4): the stages of `draftStages` + `applyOrderBefore`, with
 * every rule gate slotted by its phase into the stage of its part (the powered
 * source of an `order_before` into its parent stage) and assembled by
 * `buildSteps`; and (task group 5) the stages and placed gates of the planner
 * pipeline, `planGuideParts`; and (planner-3) the final guide of `planBuild`,
 * both from one `planBuildDetailed` run.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

function assertPowerAfterChecks(stages: readonly GuideStage[], gates: readonly Pick<GuideGate, "id" | "phase">[], label: string): void {
  const phase = new Map(gates.map((g) => [g.id, g.phase] as const));
  for (const s of stages) {
    const plugs = s.steps.flatMap((step, i) => (step.kind === "plug-in" ? [i] : []));
    expect(plugs, `${label} ${s.id}: one plug-in step`).toHaveLength(1);
    const plug = plugs[0];
    s.steps.forEach((step, i) => {
      if (step.kind !== "gate") return;
      const p = phase.get(step.gate_id);
      expect(p, `${label}: gate ${step.gate_id} is in the gate list`).toBeDefined();
      if (p === "part-alone" || p === "unpowered") expect(i, `${label} ${s.id}: ${step.gate_id} before plug-in`).toBeLessThan(plug);
      else expect(i, `${label} ${s.id}: ${step.gate_id} after plug-in`).toBeGreaterThan(plug);
    });
  }
}

/** A checked, laid-out plan, or null when the rules or the layout refuse it. */
function laidOut(generated: unknown): { plan: IGORPlan; resolved: ResolvedPlan; check: CheckResult } | null {
  let plan = generated as Parameters<typeof checkPlan>[0];
  let check = checkPlan(plan, context);
  if (!check.buildable) {
    const accepted = acceptFixes(plan as never, context);
    if (!accepted.result.buildable) return null;
    plan = accepted.plan;
    check = accepted.result;
  }
  const resolved = resolvePlan(plan as never, real.library).resolved;
  if (resolved === null) return null;
  return { plan: plan as IGORPlan, resolved, check };
}

function groupFourStages(resolved: ResolvedPlan, check: CheckResult): { stages: GuideStage[]; gates: GuideGate[] } | null {
  const footprints = new Map<string, Footprint | null>();
  for (const p of resolved.parts) {
    const r = requireFootprint(p);
    if ("blocker" in r) return null;
    footprints.set(p.ref, r.footprint);
  }
  const grid = gridOf(resolved.board);
  const modules = groupModules(resolved);
  const layout = placeAll(resolved, grid, footprints, modules);
  if ("blocker" in layout) return null;
  const wired = buildWires(resolved, layout, grid, modules);
  if ("blocker" in wired) return null;
  const ob = applyOrderBefore(draftStages(modules, wired.wires), check.gates, resolved, wired.wires);
  if ("blocker" in ob) return null;
  const { stages, wires } = renumberWires(ob.stages, wired.wires);
  const gates = check.gates.map((g) => ({ id: g.id, phase: g.phase, ref: g.ref }) as GuideGate);
  const stageOf = (g: GuideGate): string => {
    const held = ob.poweredIn.get(g.id);
    if (held !== undefined) return held;
    return stages.find((s) => s.refs.includes(g.ref ?? ""))?.id ?? "S0";
  };
  const guideStages = stages.map((s) => {
    const mine = gates.filter((g) => stageOf(g) === s.id);
    return {
      id: s.id,
      kind: s.kind,
      title: s.id,
      parent: s.parent,
      steps: buildSteps(
        s,
        s.wires.map((id) => wires.find((w) => w.id === id)!),
        {
          partAlone: mine.filter((g) => g.phase === "part-alone"),
          unpowered: mine.filter((g) => g.phase === "unpowered"),
          powered: mine.filter((g) => g.phase === "powered"),
          selfTest: mine.filter((g) => g.phase === "self-test"),
        },
      ),
    };
  });
  return { stages: guideStages, gates };
}

describe("planner P5: powered and self-test gates come after plug-in, every other gate before it", () => {
  it("holds for the stages and steps built from rule-checked plans", () => {
    let checked = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), (generated) => {
        const ok = laidOut(generated);
        if (ok === null) return;
        const built = groupFourStages(ok.resolved, ok.check);
        if (built === null) return;
        checked++;
        assertPowerAfterChecks(built.stages, built.gates, generated.title);
        const d = planBuildDetailed(ok.plan, context);
        if (d.parts !== null) assertPowerAfterChecks(d.parts.stages, d.parts.gates, `${generated.title} (placed)`);
        if (d.result.ok) assertPowerAfterChecks(d.result.guide.stages, d.result.guide.gates, `${generated.title} (planBuild)`);
      }),
      fcParams(),
    );
    expect(checked).toBeGreaterThan(0);
  }, 60000);
});
