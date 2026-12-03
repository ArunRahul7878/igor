/**
 * The virtual bench with a rule that joins conditions (the light-and-button fixture): it offers a
 * control for every reading in the rule, shows the rule in the sheets' words, and drives the LED
 * with the firmware's meaning of "all" / "any". Nothing is skipped silently.
 */
import { describe, expect, it } from "vitest";
import fixture from "./light-and-button.igor.json";
import { evaluateRules, WAITED_MS } from "../../src/lab";
import type { IGORPlan } from "../../src/parts";
import { aliveOf } from "../../src/render/planner-guide";
import { benchSpec, buttonRefs, controlsOf, maxHoldMs, plannedAll, ruleViews, runBench } from "../../src/render/workbench";
import type { BenchSpec } from "../../src/render/workbench";
import { rigOf } from "../helpers/lab-rig";
import { buildablePlan, realContext } from "../property/helpers/example-plans";

const context = realContext();
const LIGHT = { reading: "U1.light_mv", op: "lt", value: 1200 };
const BUTTON = { reading: "SW1.pressed", op: "eq", value: 1 };

function planWith(when: unknown): IGORPlan {
  const plan = structuredClone(fixture) as unknown as IGORPlan;
  (plan.behavior!.rules![0] as { when: unknown }).when = when;
  return plan;
}

function specOf(when: unknown): BenchSpec {
  const rig = rigOf(buildablePlan(planWith(when), context), "light-and-button");
  if (rig === null) throw new Error("the fixture does not plan");
  const s = benchSpec(rig.stem, rig.plan, rig.ctx.guide, context);
  if (!s.ok) throw new Error(s.reason);
  return s.spec;
}

/** Whether the LED is lit with the button held or not and the light sensor at `mv`. */
function lit(spec: BenchSpec, pressed: boolean, mv: number): boolean | undefined {
  const run = runBench(spec, plannedAll(spec), new Set(pressed ? ["SW1"] : []), new Map([["U1.light_mv", mv]]));
  return run.leds.get("LED1")?.lit;
}

describe("bench: a rule joined with all / any", () => {
  it("all: a control for the light, a hold button, the rule row in words, and the LED on only when dark AND pressed", () => {
    const spec = specOf({ all: [LIGHT, BUTTON] });
    expect(controlsOf(spec).map((c) => c.key)).toEqual(["U1.light_mv"]);
    expect(buttonRefs(spec)).toEqual(["SW1"]);
    expect([lit(spec, true, 500), lit(spec, false, 500), lit(spec, true, 2500), lit(spec, false, 2500)]).toEqual([true, false, false, false]);

    const run = runBench(spec, plannedAll(spec), new Set(["SW1"]), new Map([["U1.light_mv", 500]]));
    const views = ruleViews(spec, run.rules);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ condition: "light sensor light is under 1200 mV and button is pressed", live: "500 mV, pressed", active: "then", then: "LED on", otherwise: "LED off" });
  });

  it("any: the LED is on when it is dark OR the button is pressed", () => {
    const spec = specOf({ any: [LIGHT, BUTTON] });
    expect([lit(spec, true, 500), lit(spec, false, 500), lit(spec, true, 2500), lit(spec, false, 2500)]).toEqual([true, true, true, false]);
    const run = runBench(spec, plannedAll(spec), new Set(), new Map([["U1.light_mv", 2500]]));
    expect(ruleViews(spec, run.rules)[0]).toMatchObject({ condition: "light sensor light is under 1200 mV or button is pressed", active: "otherwise" });
  });

  it("nested, with a delay on one condition: bracketed words, the plan's wait, and the firmware's unknown", () => {
    const when = { any: [{ all: [LIGHT, BUTTON] }, { ...LIGHT, value: 300, for_ms: 2000 }] };
    const spec = specOf(when);
    expect(maxHoldMs(spec)).toBe(2000);
    const plan = planWith(when);
    const dark = new Map([["U1.light_mv", 100]]);
    const fire = (held: string[], readings: Map<string, number>) => evaluateRules(plan, new Set(held), readings).fires[0]!;
    // Very dark, button up: true once the 2 s have passed; before that the rule is waiting and has not acted.
    expect(fire([], dark)).toMatchObject({ holds: true, waiting: false, holdMs: 2000 });
    expect(fire([], new Map([...dark, [WAITED_MS, 500]]))).toMatchObject({ holds: true, waiting: true });
    // No light value: the "any" has no answer, so the rule is skipped (the firmware's unknown).
    expect(fire(["SW1"], new Map()).holds).toBeNull();
    expect(evaluateRules(plan, new Set(["SW1"]), new Map()).commands.size).toBe(0);
    // A plain "all" with no light value: false when the button is up (decided), unknown when it is held.
    const all = planWith({ all: [LIGHT, BUTTON] });
    expect(evaluateRules(all, new Set(), new Map()).fires[0]!.holds).toBe(false);
    expect(evaluateRules(all, new Set(["SW1"]), new Map()).fires[0]!.holds).toBeNull();
    const run = runBench(spec, plannedAll(spec), new Set(), dark);
    expect(ruleViews(spec, run.rules)[0]!.condition).toBe("(light sensor light is under 1200 mV and button is pressed) or light sensor light is under 300 mV for 2 s");
  });

  it("aliveOf acts out a joined rule of button presses, and leaves a rule with a sensor in it as before", () => {
    const lib = context.library;
    expect(aliveOf(planWith({ all: [LIGHT, BUTTON] }), lib)).toBeNull();
    expect(aliveOf(planWith({ any: [BUTTON, { ...BUTTON }] }), lib)).toEqual({ buttonRef: "SW1", ledRef: "LED1", whilePressed: "on" });
    expect(aliveOf(planWith({ any: [BUTTON, LIGHT] }), lib)).toBeNull();
    expect(aliveOf(planWith(BUTTON), lib)).toEqual({ buttonRef: "SW1", ledRef: "LED1", whilePressed: "on" });
  });
});
