// @vitest-environment jsdom
/**
 * A powered bench is something to play with: a control for every input the plan's rules read,
 * moving one drives the lab and the outputs follow (LED lit, sound rings, rule half highlighted).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

import Workbench from "../../app/bench/workbench";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { plannedBuild } from "../../src/render/planner-guide";
import { behaviourOptions } from "../../src/compose";
import { CANNOT_SIMULATE, benchSpec, durationWords, plainAction, controlsOf, emptyState, encodeState, plannedAll } from "../../src/render/workbench";
import type { BenchSpec } from "../../src/render/workbench";
import { variantQuestions, withVariant } from "../../src/render/variant-choice";
import { checkPlan } from "../../src/rules";
import { EXAMPLES } from "../../app/check/examples";
import { context } from "../../app/check/library";

beforeAll(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ x: 0, y: 0, left: 0, top: 0, width: 390, height: 430, right: 390, bottom: 430, toJSON: () => ({}) }) as DOMRect,
  );
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function specOf(id: string): { spec: BenchSpec; screen: Parameters<typeof Workbench>[0]["screen"] } {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (ex === undefined) throw new Error("no example " + id);
  const plan = planVerdict(ex.plan as IGORPlan, context).plan;
  const built = plannedBuild(id, plan, context);
  if (!built.ok) throw new Error(built.sentences.join(" "));
  const s = benchSpec(id, plan, built.build.planner, context);
  if (!s.ok) throw new Error(s.reason);
  return { spec: s.spec, screen: built.build.guide };
}

async function powered(id: string) {
  const { spec, screen: guide } = specOf(id);
  const params = new URLSearchParams({ s: encodeState({ ...emptyState(), placed: plannedAll(spec) }), alive: "1" });
  render(<Workbench spec={spec} screen={guide} storageKey={`test:${id}`} params={params} />);
  await act(async () => {});
  return spec;
}

const slide = (key: string, v: number) => {
  const input = screen.getByTestId(`control-${key}`).querySelector("input") as HTMLInputElement;
  fireEvent.change(input, { target: { value: String(v) } });
};
const half = (n: number) => screen.getByTestId(`rule-${n}`).getAttribute("data-active");

describe("A powered bench responds to its inputs", () => {
  it("ultrasonic: the distance slider turns the LED on and off and flips the rule half", async () => {
    await powered("ultrasonic-distance");
    const control = screen.getByTestId("control-U1.distance_cm");
    expect(control.querySelector("input")?.disabled).toBe(false);
    slide("U1.distance_cm", 300);
    expect(half(0)).toBe("otherwise");
    expect(screen.getByTestId("run-state").textContent).toMatch(/off/);
    slide("U1.distance_cm", 10);
    expect(half(0)).toBe("then");
    expect(screen.getByTestId("run-state").textContent).toMatch(/lit/);
    expect(screen.getByTestId("live-0").textContent).toMatch(/10 cm/);
  });

  it("plant alarm: dry soil makes the buzzer sound with rings on the drawing; wet silences it", async () => {
    await powered("plant-alarm");
    // The example reads the sensor's voltage: this sensor reads higher when the soil is drier.
    slide("U1.moisture_mv", 1300);
    expect(half(0)).toBe("otherwise");
    expect(document.querySelectorAll('[data-testid^="rings-"]').length).toBe(0);
    slide("U1.moisture_mv", 2600);
    // The plan waits 10 s before it acts: the wait runs on screen and "Skip" ends it.
    expect(screen.getByTestId("waiting-0").textContent).toMatch(/10 s left of 10 s/);
    expect(half(0)).toBe("otherwise");
    expect(document.querySelectorAll('[data-testid^="rings-"]').length).toBe(0);
    fireEvent.click(screen.getByTestId("skip-wait"));
    expect(screen.queryByTestId("waiting-0")).toBeNull();
    expect(half(0)).toBe("then");
    expect(screen.getByTestId("run-state").textContent).toMatch(/sounding/);
    expect(screen.getByTestId("rule-0").textContent).toMatch(/buzzer beeps every 2 s/);
    expect(screen.getByTestId("rule-1").textContent).toMatch(/quiet for 10 minutes/);
    expect(document.body.textContent).not.toMatch(/count 0|off 1800|\(for 600\)/);
    expect(document.querySelectorAll('[data-testid^="rings-"]').length).toBe(1);
    slide("U1.moisture_mv", 1300);
    expect(document.querySelectorAll('[data-testid^="rings-"]').length).toBe(0);
  });

  it("the controls come first in the panel, the rule sentences after, compact", async () => {
    await powered("plant-alarm");
    const controls = screen.getByTestId("controls");
    const rules = screen.getByTestId("rules");
    expect(controls.compareDocumentPosition(rules) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("alive-program-note").textContent).toBe(
      "This shows the wiring working. The full program comes from your coding AI: use Copy for AI on the sheets.",
    );
  });

  it("actions are said with units from the card's parameter keys, never as raw parameter lists", () => {
    const { spec } = specOf("plant-alarm");
    const beep = behaviourOptions(spec.plan.parts, spec.library).actions.find((a) => a.action === "beep");
    const mute = behaviourOptions(spec.plan.parts, spec.library).actions.find((a) => a.action === "mute");
    if (beep === undefined || mute === undefined) throw new Error("no buzzer actions");
    expect(plainAction(beep, { count: 0, off_ms: 1800, on_ms: 200 })).toMatch(/beeps every 2 s$/);
    expect(plainAction(beep, { count: 3, off_ms: 300, on_ms: 200 })).toMatch(/beeps 3 times, every 500 ms$/);
    expect(plainAction(mute, { for_s: 600 })).toMatch(/quiet for 10 minutes$/);
    expect(plainAction(mute, { for_s: 30 })).toMatch(/quiet for 30 s$/);
    expect(durationWords(7_200_000)).toBe("2 hours");
  });

  it("a reading whose card states no range gets the disabled line, never a made-up control", () => {
    const ex = EXAMPLES.find((e) => e.id === "weather-station");
    if (ex === undefined) throw new Error("no weather-station");
    let plan = planVerdict(ex.plan as IGORPlan, context).plan;
    for (const q of variantQuestions(plan, checkPlan(plan, context), context.library)) plan = withVariant(plan, q.ref, q.choices[0].id);
    const built = plannedBuild("weather-station", plan, context);
    if (!built.ok) throw new Error(built.sentences.join(" "));
    const s = benchSpec("weather-station", plan, built.build.planner, context);
    if (!s.ok) throw new Error(s.reason);
    const by = new Map(controlsOf(s.spec).map((c) => [c.key, c]));
    expect(by.get("U1.temperature_c")?.simulated).toBe(false);
    expect(by.get("U1.temperature_c")?.why).toBe(CANNOT_SIMULATE);
    expect(by.get("U1.humidity_pct")?.simulated).toBe(true);
    expect(controlsOf(specOf("blink-button").spec)).toEqual([]);
  });
});
