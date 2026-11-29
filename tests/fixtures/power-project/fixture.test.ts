/** Spec connect, task 7.1: the fixture project for the pin-sync hook (Requirements 16.6, 16.8, 9.8, 9.9). */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlan } from "../../../src/rules";
import { pinSyncCheck } from "../../../src/connect/tools/pin-sync-check";
import type { PinSyncOutput } from "../../../src/connect/tools/pin-sync-check";
import { context } from "../../../app/check/library";
import { library, makeCtx, profile } from "../../helpers/connect-fixtures";

const dir = __dirname;
const plan = JSON.parse(readFileSync(path.join(dir, "hardware/igor-plan.json"), "utf8"));
const sketch = readFileSync(path.join(dir, "firmware/main.ino"), "utf8");
const run = async (source: string): Promise<PinSyncOutput> => (pinSyncCheck({ plan, source, kind: "arduino" }, library, profile, await makeCtx()).result as PinSyncOutput);

describe("power-project fixture", () => {
  it("has a plan with no blocker", () => {
    const result = checkPlan(plan, context);
    expect(result.problems.filter((p) => p.severity === "blocker")).toEqual([]);
  });

  it("is in sync as written", async () => {
    expect(await run(sketch)).toEqual({ in_sync: true, mismatches: [] });
  });

  it("gives one mismatch naming the pin when one constant is changed", async () => {
    const changed = sketch.replace("U1_TRIG_PIN = 18", "U1_TRIG_PIN = 4");
    expect(changed).not.toBe(sketch);
    const out = await run(changed);
    expect(out.in_sync).toBe(false);
    expect(out.mismatches).toHaveLength(1);
    expect(out.mismatches[0]).toMatchObject({ pin: "U1.Trig", source_value: 4, plan_value: 18, severity: "blocker" });
  });
});
