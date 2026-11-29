// @vitest-environment jsdom
/**
 * When the lab cannot solve the powered circuit the bench never says it is alive and never shows
 * the solver's words: it says IGOR cannot simulate this build yet and offers Real parts mode.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

const unsolved = () => ({
  simulated: true as const, solved: false, reason: "C1 has no forward voltage", leds: new Map(), buzzers: new Map(), soil: new Map(), servos: new Map(), displays: new Map(),
  rules: [], cannot: { code: "missing-value" as const, ref: "R1", card: null, fact: "a forward voltage", words: "The lab cannot simulate this build: R1 has no forward voltage." }, harms: [], unmodelled: [], alive: false, basis: "solved" as const, assumed: [], unknownGates: [],
});

import Workbench from "../../app/bench/workbench";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { plannedBuild } from "../../src/render/planner-guide";
import { benchSpec, emptyState, encodeState, plannedAll } from "../../src/render/workbench";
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

describe("An unsolvable powered run", () => {
  it("says IGOR cannot simulate this build yet, never alive, no solver text, and offers Real parts", async () => {
    const ex = EXAMPLES.find((e) => e.id === "blink-button");
    if (ex === undefined) throw new Error("no example");
    const plan = planVerdict(ex.plan as IGORPlan, context).plan;
    const built = plannedBuild("blink-button", plan, context);
    if (!built.ok) throw new Error("build");
    const s = benchSpec("blink-button", plan, built.build.planner, context);
    if (!s.ok) throw new Error(s.reason);
    const params = new URLSearchParams({ s: encodeState({ ...emptyState(), placed: plannedAll(s.spec) }), alive: "1" });
    render(<Workbench spec={s.spec} screen={built.build.guide} storageKey="test:unsolved" params={params} runner={unsolved} />);
    await act(async () => {});
    expect(screen.getByTestId("cannot-simulate-build").textContent).toMatch(/cannot simulate this build yet/);
    expect(document.body.textContent).not.toMatch(/alive/i);
    expect(screen.getByTestId("cannot-why").textContent).toMatch(/missing a forward voltage for the resistor/);
    expect(document.body.textContent).not.toMatch(/could not solve|the lab/i);
    fireEvent.click(screen.getByRole("button", { name: "Switch to Real parts" }));
    expect(screen.queryByTestId("cannot-simulate-build")).toBeNull();
  });
});
