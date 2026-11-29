/**
 * Run mode from a plan, end to end on the simulator (spec firmware-and-bridge,
 * groups 2 and 5): Blink + button (after the rules' fix adds the LED resistor) ->
 * planBuild -> runConfigFor -> deployAndRun -> the plan's rule runs: the LED
 * follows the button. The simulator is a port of the firmware; nothing here has
 * run on a real board.
 */
import { describe, expect, it } from "vitest";
import { deployAndRun } from "../../src/bridge/pin-sync";
import type { BoardEvent } from "../../src/bridge/protocol";
import { runConfigFor } from "../../src/bridge/run-config";
import { initialRunView, reduceRunEvents } from "../../src/bridge/run-view";
import { emptyWorld } from "../../src/bridge/sim-world";
import { planAndGuide, library, profile } from "../helpers/bridge-guides";
import { connectedRig } from "../helpers/bridge-rig";

describe("run mode from the Blink + button plan", () => {
  it("deploys only when green, then the LED follows the button; It's alive after the first reading", async () => {
    const { plan, guide } = planAndGuide("blink-button")!;
    const run = runConfigFor(plan, guide, library, profile);
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    const { api, client, sim, timers } = await connectedRig({ world: { ...emptyWorld(), ties: { 26: { type: "led" }, 27: { type: "switch_to_ground", pressed: false } } } });
    const events: BoardEvent[] = [];
    client.on((e) => events.push(e));
    expect(await deployAndRun(api, run.config, run.expected, { allPassed: () => false })).toEqual({ status: "blocked", reason: "gates_not_passed" });
    expect(await deployAndRun(api, run.config, run.expected, { allPassed: () => true })).toEqual({ status: "running" });
    timers.advance(120);
    expect(sim.drivenLevel(26)).toBe(0);
    sim.pressButton(27);
    timers.advance(200);
    expect(sim.drivenLevel(26)).toBe(1);
    sim.releaseButton(27);
    timers.advance(200);
    expect(sim.drivenLevel(26)).toBe(0);
    let view = initialRunView("simulator", [{ ref: "LED1", name: "LED", driver: "digital-out" }, { ref: "SW1", name: "Button", driver: "digital-in" }]);
    for (const e of events) view = reduceRunEvents(view, e, true);
    expect(view.alive).toBe(true);
    const rules = events.filter((e) => e.evt === "rule").map((e) => (e as { state: boolean }).state);
    expect(rules).toEqual([false, true, false]);
  });
});
