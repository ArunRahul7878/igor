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
import { CANNOT_SIMULATE, benchSpec, controlsOf, emptyState, encodeState, plannedAll } from "../../src/render/workbench";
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
    slide("U1.moisture_pct", 80);
    expect(half(0)).toBe("otherwise");
    expect(document.querySelectorAll('[data-testid^="rings-"]').length).toBe(0);
    slide("U1.moisture_pct", 10);
    expect(half(0)).toBe("then");
    expect(screen.getByTestId("run-state").textContent).toMatch(/sounding/);
    expect(document.querySelectorAll('[data-testid^="rings-"]').length).toBe(1);
    slide("U1.moisture_pct", 80);
    expect(document.querySelectorAll('[data-testid^="rings-"]').length).toBe(0);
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
