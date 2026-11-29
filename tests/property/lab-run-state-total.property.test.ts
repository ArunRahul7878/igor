import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { makePlan, nextRef } from "../../src/compose";
import type { Choices } from "../../src/compose";
import { plannerFaults, runState } from "../../src/lab";
import type { LabContext, RunState } from "../../src/lab";
import { exampleRigs, rigOf } from "../helpers/lab-rig";
import { arbChoiceSeed, choicesFrom } from "./arbitraries/compose";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: virtual-lab, Property 11: runState is total
// **Validates: Requirements 9.1, 13.5, 18.1**
/**
 * For every example plan and every plan the compose door can make from up to three parts
 * (`makePlan`, then the planner's guide), `runState` never throws and either solves
 * (`solved`, `cannot` null) or returns a typed `cannot` that names its code and its words. The words are
 * plain language: no node ids, no `undefined`, no solver terms. A part with no device model is listed
 * in `unmodelled` with the missing fact, never silently skipped.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const boardId = real.boards[0].id;

const DEVELOPER = /(part:|board:|rail:|internal:|leg:|undefined|null|NaN|\[object|Error\b|MISSING_VALUE|SINGULAR|Voltage source|unknown-path)/;

function check(ctx: LabContext, where: string): RunState {
  const run = runState(ctx);
  if (run.solved) {
    expect(run.cannot, where).toBeNull();
    expect(run.reason, where).toBe("");
  } else {
    expect(run.cannot, where).not.toBeNull();
    expect(["missing-value", "no-ground", "supply-shorted", "no-convergence", "build-invalid"], where).toContain(run.cannot?.code);
    expect(run.reason, where).toBe(run.cannot?.words);
    expect(run.reason, where).not.toMatch(DEVELOPER);
    expect(run.cannot?.fact.length, where).toBeGreaterThan(0);
    if (run.cannot?.code === "missing-value") {
      expect(run.cannot.ref, where).not.toBeNull();
      expect(run.cannot.card, where).not.toBeNull();
    }
  }
  for (const u of run.unmodelled) {
    expect(u.fact, where).not.toMatch(DEVELOPER);
    expect(ctx.plan.parts.some((p) => p.ref === u.ref && p.part === u.card), where).toBe(true);
  }
  for (const h of run.harms) expect(h.words, where).not.toMatch(DEVELOPER);
  return run;
}

describe("P11: runState solves or says why not", () => {
  it("holds on every example build, with and without the assumed-healthy basis", () => {
    for (const rig of exampleRigs()) {
      check(rig.ctx, rig.stem);
      check({ ...rig.ctx, assume: "healthy" }, `${rig.stem} (assume)`);
    }
  });

  /** The rig of the plan compose makes from these cards (default variants), or null when it makes none. */
  function made(ids: readonly string[]): ReturnType<typeof rigOf> {
    const parts: Choices["parts"][number][] = [];
    for (const spec of ids) {
      const [id, variant] = spec.split(":");
      const card = real.library.partCards.get(id)?.card;
      // The person has said which one looks like theirs: the card's default variant unless one is named.
      const v = variant ?? card?.variants?.find((x) => x.default === true)?.id ?? card?.variants?.[0]?.id;
      const ref = nextRef(parts, real.library, id);
      if (ref !== null) parts.push({ ref, part: id, ...(v === undefined ? {} : { variant: v }) });
    }
    const m = makePlan({ parts, stock: [], rules: [], shows: [] }, context, boardId);
    return m === null || !m.ok ? null : rigOf(m.plan, ids.join("+"));
  }

  it("holds on every part kind the library has, alone and with an LED, a servo and a buzzer beside it", () => {
    const cards = [...real.library.partCards.values()].map((c) => c.card);
    const reached = new Set<string>();
    for (const card of cards) {
      for (const v of [undefined, ...(card.variants ?? []).map((x) => x.id)]) {
        const spec = v === undefined ? card.id : `${card.id}:${v}`;
        for (const companions of [[], ["led-5mm"], ["sg90", "led-5mm"], ["sg90", "active-buzzer:module-low-trigger", "led-5mm"]]) {
          const rig = made([spec, ...companions]);
          if (rig === null) continue;
          check(rig.ctx, rig.stem);
          for (const p of rig.plan.parts) reached.add(p.part);
        }
      }
    }
    for (const rig of exampleRigs()) for (const p of rig.plan.parts) reached.add(p.part);
    // The planner gives no guide for these (their cards do not yet say where the pins sit on a breadboard), so there is no build to run.
    const noGuide = ["hx711", "load-cell-4wire", "potentiometer-10k"];
    expect(cards.map((c) => c.id).filter((i) => !reached.has(i)).sort()).toEqual(noGuide);
  }, 120000);

  it("holds on the plans compose makes from up to three parts (500 runs)", () => {
    fc.assert(
      fc.property(arbChoiceSeed(3), (seed) => {
        const choices = choicesFrom(seed, real.library);
        const made = makePlan(choices, context, boardId);
        if (made === null || !made.ok) return;
        const rig = rigOf(made.plan, "made");
        if (rig === null) return;
        check(rig.ctx, JSON.stringify(seed));
      }),
      fcParams(),
    );
  }, 120000);

  it("a servo with its LED and buzzer solves; its bulk capacitor is not a diode", () => {
    const rig = made(["sg90", "led-5mm", "active-buzzer:module-low-trigger"]);
    expect(rig).not.toBeNull();
    if (rig === null) return;
    expect(rig.plan.parts.some((p) => p.part === "capacitor-electrolytic")).toBe(true);
    const run = runState(rig.ctx);
    expect(run.cannot).toBeNull();
    expect(run.solved).toBe(true);
    expect(run.harms).toEqual([]);
    expect(run.unmodelled.map((u) => u.card)).not.toContain("sg90");
  });

  it("a polarised capacitor turned round across the supply is a harm condition, and it is not alive", () => {
    const rig = made(["sg90", "led-5mm", "active-buzzer:module-low-trigger"]);
    expect(rig).not.toBeNull();
    if (rig === null) return;
    const rotate = plannerFaults(rig.ctx.guide, rig.ctx.plan, rig.ctx.library)!.find((f) => f.change.type === "rotate" && (f.change as { ref: string }).ref === "C1");
    expect(rotate).toBeDefined();
    if (rotate === undefined) return;
    const run = runState(rig.ctx, { fault: rotate });
    expect(run.solved).toBe(true);
    expect(run.harms.map((h) => h.ref)).toEqual(["C1"]);
    expect(run.alive).toBe(false);
    expect(runState(rig.ctx).harms).toEqual([]);
  });
});
