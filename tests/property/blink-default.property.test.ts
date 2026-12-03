/**
 * The owner's water-level plan with "otherwise LED blink" (3 Dec 2026), against the
 * simulated firmware: for any threshold and any blink times, given or left out, the plan
 * reaches run mode, the echoed pins are the sheets' pins, and the board stores the given
 * times or IGOR's default ones (src/bridge/blink-default.ts). Modelled on
 * put-on-board.property.test.ts.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { baseContext } from "../../app/check/library";
import { BLINK_DEFAULT_MS } from "../../src/bridge/blink-default";
import { putOnBoard } from "../../src/bridge/board-session";
import type { PinEcho } from "../../src/bridge/protocol";
import { runPlanFor } from "../../src/bridge/run-plan";
import { emptyWorld } from "../../src/bridge/sim-world";
import type { IGORPlan } from "../../src/parts";
import { sheetPack } from "../../src/sheets/model";
import { connectedRig } from "../helpers/bridge-rig";
import { waterBlinkPlan } from "../helpers/water-blink-plan";
import { fcParams } from "./helpers/fc-config";

const sortPins = (p: readonly PinEcho[]) => [...p].sort((a, b) => `${a.ref}.${a.role}`.localeCompare(`${b.ref}.${b.role}`));

// The sheets' pins do not depend on the threshold or the blink times: one pack serves every case.
const pack = sheetPack("water-blink", waterBlinkPlan(), baseContext);
const sheetGpios = new Set(pack.ok ? pack.pack.boardPins.filter((b) => b.used && b.gpio !== null).map((b) => b.gpio) : []);

const ms = fc.integer({ min: 1, max: 60000 });
const timesArb = fc.record({ on_ms: fc.option(ms, { nil: undefined }), off_ms: fc.option(ms, { nil: undefined }), count: fc.option(fc.integer({ min: 0, max: 1000 }), { nil: undefined }) });

function planWith(threshold: number, given: { on_ms?: number; off_ms?: number; count?: number } | null): IGORPlan {
  const params = given === null ? undefined : Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined));
  const plan = waterBlinkPlan(params);
  (plan.behavior!.rules![0]! as unknown as { when: { value: number } }).when.value = threshold;
  return plan;
}

describe("a blink with or without times goes on the board", () => {
  it("the sheets drew the plan", () => {
    expect(pack.ok).toBe(true);
    expect(sheetGpios.size).toBeGreaterThan(0);
  });

  it("reaches run mode, echoes the sheets' pins, and stores the given or the default blink times", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 3000 }), fc.option(timesArb, { nil: null }), async (threshold, given) => {
        const run = runPlanFor(planWith(threshold, given), baseContext);
        expect(run.ok).toBe(true);
        if (!run.ok) return;
        const { api, sim } = await connectedRig({ world: emptyWorld() });
        expect(await putOnBoard(api, run)).toEqual({ status: "running" });
        expect(sim.currentMode).toBe("run");
        const got = await api.config_get({});
        expect(got.ok && sortPins(got.res.pins_echo)).toEqual(sortPins(run.expected.pins));
        for (const e of run.expected.pins) expect(sheetGpios.has(e.gpio), `${e.ref}.${e.role} GPIO${e.gpio}`).toBe(true);
        const stored = sim.storedConfig as { rules: { when: { value: number }; otherwise: { action: string; params: Record<string, number> }[] }[] } | null;
        expect(stored).not.toBeNull();
        const blink = stored!.rules[0]!.otherwise[0]!;
        expect(blink.action).toBe("blink");
        expect(stored!.rules[0]!.when.value).toBe(threshold);
        expect(blink.params.on_ms).toBe(given?.on_ms ?? BLINK_DEFAULT_MS.on_ms);
        expect(blink.params.off_ms).toBe(given?.off_ms ?? BLINK_DEFAULT_MS.off_ms);
        expect(blink.params.count).toBe(given?.count);
      }),
      { ...fcParams(), numRuns: 500 },
    );
  }, 240_000);
});
