import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORBuildGuide, IGORPlan } from "../parts";
import { planBuild } from "../planner";
import { acceptFixes, checkPlan } from "../rules";
import { arbRulePlan } from "../../tests/property/arbitraries/rule-plan";
import { examplePlan, realContext } from "../../tests/property/helpers/example-plans";
import { fcParams } from "../../tests/property/helpers/fc-config";
import { mergeScreens } from "./screens";

const context = realContext();

function withDefaults(plan: IGORPlan): IGORPlan {
  const out = structuredClone(plan);
  for (const p of out.parts) {
    const card = context.library.partCards.get(p.part)?.card;
    if (p.variant === undefined && (card?.variants?.length ?? 0) > 1) p.variant = card?.variants?.find((v) => v.default === true)?.id;
  }
  const r = checkPlan(out, context);
  return r.buildable ? out : acceptFixes(out, context).plan;
}

function pinnedOf(plan: IGORPlan): Set<string> {
  return new Set(checkPlan(plan, context).gates.filter((g) => (g.order_before ?? []).length > 0).map((g) => g.id));
}

/** Every planner step, gate and check lands on exactly one screen, and nothing is read earlier than the planner read it. */
function checkScreens(pg: IGORBuildGuide, pinned: ReadonlySet<string>, title: string): number {
  const screens = mergeScreens(pg, pinned);
  const order = new Map<string, number>();
  const stageOf = new Map<string, string>();
  const kindOf = new Map<string, string>();
  const gateOfStep = new Map<string, string>();
  let n = 0;
  for (const s of pg.stages) {
    for (const x of s.steps) {
      order.set(x.id, n++);
      stageOf.set(x.id, s.id);
      kindOf.set(x.id, x.kind);
      if (x.kind === "gate") gateOfStep.set(x.id, x.gate_id);
    }
  }
  // Every step exactly once.
  const seen = new Map<string, number>();
  screens.forEach((sc, i) => {
    for (const id of sc.steps) {
      expect(seen.has(id), `${title}: step ${id} on two screens`).toBe(false);
      seen.set(id, i);
    }
  });
  expect([...seen.keys()].sort(), `${title}: steps`).toEqual([...order.keys()].sort());
  // Every gate (and so every check) exactly once, on the screen of its own step.
  const gateScreens = new Map<string, number>();
  screens.forEach((sc, i) => {
    for (const g of sc.gates) {
      expect(gateScreens.has(g), `${title}: gate ${g} on two screens`).toBe(false);
      gateScreens.set(g, i);
    }
  });
  expect([...gateScreens.keys()].sort(), `${title}: gates`).toEqual(pg.gates.map((g) => g.id).sort());
  for (const [stepId, gateId] of gateOfStep) expect(gateScreens.get(gateId), `${title}: ${gateId}`).toBe(seen.get(stepId));
  // Every confirm-labels check on the screen that places its part.
  for (const s of pg.stages) {
    for (const x of s.steps) {
      if (x.kind !== "confirm-labels") continue;
      const place = s.steps.find((y) => y.kind === "place-part" && y.ref === x.ref);
      if (place !== undefined) expect(seen.get(x.id), `${title}: labels of ${x.ref}`).toBe(seen.get(place.id));
    }
  }
  // Screens follow the guide: a screen's "where" is its last non-acknowledgement step, and those only go up.
  const where = screens.map((sc) => Math.max(...sc.steps.filter((id) => !sc.acks.includes(id)).map((id) => order.get(id) ?? -1)));
  for (let i = 1; i < where.length; i++) expect(where[i], `${title}: screen ${i} out of order`).toBeGreaterThan(where[i - 1]);
  // Nothing moves earlier, nothing leaves its stage, a pinned gate does not move, and the
  // acknowledgements of a screen come before every other step of it.
  screens.forEach((sc, i) => {
    for (const id of sc.steps) {
      if (sc.acks.includes(id)) {
        expect(order.get(id) ?? 0, `${title}: ack ${id} after the step it opens`).toBeLessThan(where[i]);
        continue;
      }
      expect(order.get(id) ?? 0).toBeLessThanOrEqual(where[i]);
      expect(stageOf.get(id), `${title}: ${id} left its stage`).toBe(sc.stageId);
      const gate = gateOfStep.get(id);
      if (gate !== undefined && (pinned.has(gate) || pinned.has(gate.split("@")[0]))) expect(order.get(id)).toBe(where[i]);
    }
  });
  // No plug-in screen and no powered or self-test gate before the unpowered gates of its stage.
  const phase = new Map(pg.gates.map((g) => [g.id, g.phase]));
  for (const s of pg.stages) {
    const unpowered = s.steps.filter((x) => x.kind === "gate" && (phase.get(x.gate_id) === "unpowered" || phase.get(x.gate_id) === "part-alone"));
    const powered = s.steps.filter((x) => x.kind === "plug-in" || (x.kind === "gate" && (phase.get(x.gate_id) === "powered" || phase.get(x.gate_id) === "self-test")));
    for (const u of unpowered) for (const p of powered) expect(seen.get(u.id) ?? 0, `${title}: ${p.id} before ${u.id}`).toBeLessThanOrEqual(seen.get(p.id) ?? 0);
  }
  // Groups hold one phase and kind.
  const gates = new Map(pg.gates.map((g) => [g.id, g]));
  for (const sc of screens) {
    if (sc.kind !== "gates") continue;
    expect(new Set(sc.gates.map((g) => `${gates.get(g)?.phase}:${gates.get(g)?.kind}`)).size).toBe(1);
  }
  return screens.length;
}

describe("mergeScreens", () => {
  it("cuts the six example builds to about half the planner's steps, keeping every gate and check", () => {
    const counts: Record<string, [number, number]> = {};
    for (const stem of ["blink-button", "plant-alarm", "dual-mpu6050", "ultrasonic-distance", "ultrasonic-no-divider", "weather-station"]) {
      const plan = withDefaults(examplePlan(stem));
      const r = planBuild(plan, context);
      if (!r.ok) throw new Error(`${stem}: ${r.codes.join(", ")}`);
      const steps = r.guide.stages.reduce((n, s) => n + s.steps.length, 0);
      counts[stem] = [steps, checkScreens(r.guide, pinnedOf(plan), stem)];
    }
    expect(counts).toEqual({
      "blink-button": [43, 22],
      "plant-alarm": [93, 45],
      "dual-mpu6050": [64, 27],
      "ultrasonic-distance": [74, 36],
      "ultrasonic-no-divider": [74, 36],
      "weather-station": [59, 26],
    });
  }, 60000);

  it("keeps the divider-tap check where the planner put it, before the wire it guards", () => {
    const plan = withDefaults(examplePlan("ultrasonic-distance"));
    const r = planBuild(plan, context);
    if (!r.ok) throw new Error("no guide");
    const screens = mergeScreens(r.guide, pinnedOf(plan));
    const tap = screens.find((s) => s.gates.some((g) => g.startsWith("divider-tap:")));
    expect(tap?.gates).toHaveLength(1);
  });

  it("holds on generated plans", () => {
    let guides = 0;
    fc.assert(
      fc.property(arbRulePlan(context.library, 1), (generated) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const r = planBuild(plan, context);
        if (!r.ok) return;
        guides++;
        checkScreens(r.guide, pinnedOf(plan), plan.title);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
  }, 60000);
});
