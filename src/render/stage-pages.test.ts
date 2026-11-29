import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../parts";
import { buildablePlan, examplePlan, realContext } from "../../tests/property/helpers/example-plans";
import { plannedBuild } from "./planner-guide";
import { checkKey, isRequired, pageGates, stagePages, troubleshootFor } from "./stage-pages";

const context = realContext();

function planOf(stem: string): IGORPlan {
  const plan = structuredClone(examplePlan(stem));
  for (const p of plan.parts) {
    const card = context.library.partCards.get(p.part)?.card;
    if (p.variant === undefined && (card?.variants?.length ?? 0) > 1) p.variant = card?.variants?.find((v) => v.default === true)?.id;
  }
  return buildablePlan(plan, context);
}

describe("stage pages", () => {
  const counts: Record<string, number> = {};
  for (const stem of ["blink-button", "plant-alarm", "dual-mpu6050", "ultrasonic-distance", "ultrasonic-no-divider", "weather-station"]) {
    it(`${stem}: every planner step, gate and check is on exactly one stage page`, () => {
      const r = plannedBuild(stem, planOf(stem), context);
      if (!r.ok) throw new Error(r.codes.join(", "));
      const pg = r.build.planner;
      const pages = stagePages(r.build.guide);
      counts[stem] = pages.length;
      expect(pages.length).toBe(pg.stages.length);
      const steps = pages.flatMap((p) => p.plannerSteps);
      expect(new Set(steps).size).toBe(steps.length);
      expect([...steps].sort()).toEqual(pg.stages.flatMap((s) => s.steps.map((x) => x.id)).sort());
      const gates = pages.flatMap(pageGates);
      expect(new Set(gates).size).toBe(gates.length);
      expect([...gates].sort()).toEqual(pg.gates.map((g) => g.id).sort());
      // Every wire of the guide is in one page's table, every check has its own answer key.
      expect(pages.flatMap((p) => p.wires.map((w) => w.wire.id)).sort()).toEqual(pg.wires.map((w) => w.id).sort());
      for (const p of pages) {
        const keys = [...p.before, ...p.powered].map(checkKey);
        expect(new Set(keys).size).toBe(keys.length);
      }
      expect(pages[pages.length - 1].alive).not.toBeNull();
      // Essential checks: at most one label line per page; every page asks for at most ten checks (ultrasonic S2, seven wires, needs ten: the label line, seven meter checks, both checks with power).
      for (const p of pages) {
        const all = [...p.before, ...p.powered];
        expect(all.filter((c) => c.kind === "labels").length).toBeLessThanOrEqual(1);
        expect(all.filter(isRequired).length, `${stem} ${p.stageId}`).toBeLessThanOrEqual(10);
        // A troubleshooting suggestion is never a required check.
        for (const c of p.powered) for (const t of troubleshootFor(pages, c)) expect(isRequired(t.check)).toBe(false);
      }
      expect(pages.flatMap((p) => [...p.before, ...p.powered]).filter((c) => !isRequired(c)).length).toBeGreaterThan(0);
    });
  }
});
