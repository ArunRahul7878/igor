import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { behaviourOptions, makePlan, pickOf, undoOf } from "../../src/compose";
import type { Choices, RuleChoice, ShowChoice } from "../../src/compose";
import { plannedBuild } from "../../src/render/planner-guide";
import { CANNOT_SIMULATE, benchSpec, controlsOf, plannedAll, readKeys, runBench, ruleViews } from "../../src/render/workbench";
import type { BenchSpec } from "../../src/render/workbench";
import { addBest, staticOffer } from "../../app/make/verdict";
import { EMPTY, withDefaults } from "../../app/make/state";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: a powered bench you can play with. For any plan the maker can produce, every input the run rule
// (and a display) reads has either a working control (a range inside the card's own words) or the disabled
// line, and moving a control never throws: the lab answers, the rules are worded, nothing is invented.
const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const board = real.boards[0].id;
const cards = [...real.library.partCards.values()].map((e) => e.card).sort((a, b) => (a.id < b.id ? -1 : 1));

const specs = new Map<string, { spec: BenchSpec } | null>();
function specFor(choices: Choices): BenchSpec | null {
  const key = JSON.stringify({ ...choices, rules: choices.rules.map((r) => ({ ...r, value: 0 })) });
  const hit = specs.get(key);
  if (hit !== undefined) return hit === null ? null : hit.spec;
  let out: BenchSpec | null = null;
  const made = makePlan(choices, context, board);
  if (made !== null && made.ok && made.blockers.length === 0) {
    const built = plannedBuild("plan", made.plan, context);
    if (built.ok) {
      const s = benchSpec("plan", made.plan, built.build.planner, context);
      if (s.ok) out = s.spec;
    }
  }
  specs.set(key, out === null ? null : { spec: out });
  return out;
}

const arbTaps = fc.array(fc.nat(60), { minLength: 1, maxLength: 2 }).map((t) => t.map((n) => n % cards.length).sort((a, b) => a - b));

function tapAll(taps: number[]): Choices {
  let choices = EMPTY;
  for (const t of taps) {
    const card = cards[t % cards.length];
    if (staticOffer(card, real.library) !== null) continue;
    const r = addBest(choices, card, context, board);
    if (r.ok) choices = r.next;
  }
  return choices;
}

describe("workbench play: controls and the lab", () => {
  it("every input a maker plan reads has a working control or the disabled line, and moving it never throws", () => {
    const arbRule = fc.record({ reading: fc.nat(30), action: fc.nat(30), op: fc.nat(5), frac: fc.double({ min: 0, max: 1, noNaN: true }), undo: fc.boolean() });
    fc.assert(
      fc.property(arbTaps, fc.option(arbRule, { nil: undefined }), fc.nat(2), (taps, seed, which) => {
        const base = tapAll(taps);
        if (base.parts.length === 0) return;
        const opts = behaviourOptions(base.parts, real.library);
        let choices = withDefaults(base, real.library);
        if (seed !== undefined && opts.readings.length > 0 && opts.actions.length > 0) {
          const r = opts.readings[seed.reading % opts.readings.length];
          const a = opts.actions[seed.action % opts.actions.length];
          const lo = r.min ?? 0;
          const hi = r.max ?? 100;
          const undo = seed.undo ? undoOf(a, opts.actions) : null;
          const rule: RuleChoice = {
            id: "r1", ref: r.ref, reading: r.reading,
            op: (["lt", "le", "gt", "ge", "eq", "ne"] as const)[seed.op % 6],
            value: r.kind === "bool" ? (seed.frac < 0.5 ? 0 : 1) : [lo, (lo + hi) / 2, hi][Math.floor(seed.frac * 2.999)],
            then: [pickOf(a)], ...(undo === null ? {} : { otherwise: [pickOf(undo)] }),
          };
          const shows: ShowChoice[] = opts.displays.length > 0 && opts.readings.length > 0 ? [{ id: "s1", target: opts.displays[0].ref, readings: opts.readings.slice(0, 3).map((x) => ({ ref: x.ref, reading: x.reading })) }] : [];
          choices = { ...base, rules: [rule], shows };
        }
        const spec = specFor(choices);
        if (spec === null) return;
        const controls = controlsOf(spec);
        const numeric = readKeys(spec).filter((k) => !k.endsWith(".pressed"));
        for (const key of numeric) {
          const c = controls.find((x) => x.key === key);
          // Either a working control or the one disabled line; nothing else.
          expect(c).toBeDefined();
          if (c === undefined) continue;
          if (c.simulated) {
            expect(Number.isFinite(c.min) && Number.isFinite(c.max) && c.max > c.min).toBe(true);
            expect(c.initial).toBeGreaterThanOrEqual(c.min);
            expect(c.initial).toBeLessThanOrEqual(c.max);
            expect(c.why).toBeNull();
          } else expect(c.why).toBe(CANNOT_SIMULATE);
        }
        // Moving every working control to its ends and middle: the lab answers and the rules read out.
        const live = controls.filter((c) => c.simulated);
        const at = [0, 0.5, 1][which % 3];
        const readings = new Map(live.map((c) => [c.key, c.min + (c.max - c.min) * at] as const));
        const run = runBench(spec, plannedAll(spec), new Set(), readings);
        expect(run.simulated).toBe(true);
        const views = ruleViews(spec, run.rules);
        for (const v of views) expect(["then", "otherwise", null]).toContain(v.active);
        // No output is drawn for something the lab did not compute: a servo angle or a display line exists only in its maps.
        for (const [, sv] of run.servos) expect(sv.angle_deg === null || (sv.angle_deg >= 0 && sv.angle_deg <= 180)).toBe(true);
      }),
      fcParams(),
    );
  }, 120000);

  it("a soil sensor and a buzzer from the maker: the control exists and crossing the rule's value flips the lab's buzzer", () => {
    const idx = (id: string) => cards.findIndex((c) => c.id === id);
    const choices = withDefaults(tapAll([idx("soil-moisture-capacitive"), idx("active-buzzer")]), real.library);
    const spec = specFor(choices);
    if (spec === null) throw new Error("no spec");
    const rule = (spec.plan.behavior as { rules: { when: { reading: string; value: number } }[] }).rules[0].when;
    const c = controlsOf(spec).find((x) => x.key === rule.reading);
    expect(c?.simulated).toBe(true);
    if (c === undefined) return;
    const sounding = (v: number) => [...runBench(spec, plannedAll(spec), new Set(), new Map([[c.key, v]])).buzzers.values()].some((b) => b.sounding);
    expect(sounding(c.min)).toBe(true);
    expect(sounding(c.max)).toBe(false);
  }, 60000);
});
