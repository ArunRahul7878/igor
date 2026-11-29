/** Task 2.2: pin_sync_check (Requirements 9.2 to 9.7, 3.5). */
import { describe, expect, it } from "vitest";
import { defaultProfile, examplePlan, library, makeCtx, profile } from "../../../tests/helpers/connect-fixtures";
import { arduinoSketch, oracleSignals, runConfig } from "../../../tests/helpers/pin-sketch";
import { pinSyncCheck } from "./pin-sync-check";
import type { PinSyncOutput } from "./pin-sync-check";

const plan = examplePlan("ultrasonic-distance");
const signals = oracleSignals(plan, defaultProfile());
const run = async (input: unknown) => pinSyncCheck(input, library, profile, await makeCtx());
const out = (r: Awaited<ReturnType<typeof run>>) => r.result as PinSyncOutput;

describe("pin_sync_check", () => {
  it("reports in sync for the plan's own sketch and run config", async () => {
    expect(signals.length).toBeGreaterThan(2);
    expect(out(await run({ plan, source: arduinoSketch(signals) }))).toEqual({ in_sync: true, mismatches: [] });
    expect(out(await run({ plan, run_config: runConfig(signals) }))).toEqual({ in_sync: true, mismatches: [] });
  });

  it("reports one blocker naming the pin, the source value and the plan value for a wrong constant", async () => {
    const s = signals.find((x) => x.partPin === "Trig")!;
    const r = out(await run({ plan, source: arduinoSketch(signals, new Map([[s.pin, 4]])) }));
    expect(r.in_sync).toBe(false);
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ pin: s.pin, source_value: 4, plan_value: s.gpio, severity: "blocker" });
  });

  it("reports a blocker for a plan pin with no constant", async () => {
    const r = out(await run({ plan, source: arduinoSketch(signals.slice(1)) }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ pin: signals[0].pin, source_value: null, constant_name: null });
  });

  it("reports an unreadable constant and assumes no value", async () => {
    const s = signals[0];
    const src = arduinoSketch(signals).replace(new RegExp(`(${s.ref}_\\w+_PIN) = \\d+`), "$1 = GPIO_NUM_X");
    const r = out(await run({ plan, source: src }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ source_value: null });
    expect(r.mismatches[0].constant_name).not.toBeNull();
  });

  it("checks a run config and names the changed pin", async () => {
    const s = signals[1];
    const r = out(await run({ plan, run_config: runConfig(signals, new Map([[s.pin, 1]])) }));
    expect(r.mismatches.map((m) => m.pin)).toEqual([s.pin]);
  });

  it("returns a schema-error result for invalid input and for both sources at once", async () => {
    for (const bad of [null, {}, { plan }, { plan, source: "x", run_config: {} }]) {
      expect((await run(bad)).result).toMatchObject({ kind: "schema_error" });
    }
  });

  it("returns an error result for an unknown board id", async () => {
    expect((await run({ plan, source: "int a;", board: "nope" })).result).toMatchObject({ kind: "error" });
  });

  it("lists unverified plan parts in the envelope", async () => {
    const r = await run({ plan, source: arduinoSketch(signals) });
    expect(r.unverified.length).toBeGreaterThan(0);
  });
});
