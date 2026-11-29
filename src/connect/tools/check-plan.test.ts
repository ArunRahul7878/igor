/** Task 3.1: check_plan (Requirements 4.1, 4.2, 4.4 to 4.7, 11.1, 11.2, 2.5). */
import { describe, expect, it } from "vitest";
import { checkPlan } from "../../rules";
import { examplePlan, library, libraryWithHazard, makeCtx, profile, ruleContext } from "../../../tests/helpers/connect-fixtures";
import { checkPlanTool } from "./check-plan";
import type { CheckPlanOutput } from "./check-plan";
import type { IGORPlan } from "../../parts";

const run = async (input: unknown) => checkPlanTool(input, library, profile, await makeCtx());

describe("check_plan", () => {
  it("plant-alarm has no blocker", async () => {
    const r = (await run({ plan: examplePlan("plant-alarm") })).result as CheckPlanOutput;
    expect(r.buildable).toBe(true);
    expect(r.problems.some((p) => p.severity === "blocker")).toBe(false);
  });

  it("ultrasonic-no-divider returns the rules module's findings, codes and margins unchanged", async () => {
    const plan = examplePlan("ultrasonic-no-divider");
    const r = (await run({ plan })).result as CheckPlanOutput;
    const direct = checkPlan(plan, ruleContext);
    expect(r.buildable).toBe(false);
    expect(r.problems).toEqual(direct.problems);
    expect(r.codes).toEqual(direct.codes);
    expect(r.constraints).toEqual(direct.constraints);
    expect(r.problems.some((p) => p.severity === "blocker" && p.fix !== null)).toBe(true);
  });

  it("returns a refusal with the reason, the item and no fix for a hazardous part", async () => {
    const lib = libraryWithHazard("led-5mm", "mains");
    const r = checkPlanTool({ plan: examplePlan("plant-alarm") }, lib, profile, await makeCtx(lib));
    const result = r.result as unknown as Record<string, unknown>;
    expect(result.kind).toBe("refusal");
    expect(result.code).toBe("REFUSED_HAZARD");
    expect(String(result.reason)).toContain("mains");
    expect(String(result.item)).toContain("LED1");
    for (const k of ["fix", "fix_ids", "problems", "buildable"]) expect(k in result).toBe(false);
  });

  it("keeps a part that is not in the library as a finding", async () => {
    const base = examplePlan("plant-alarm");
    const plan = { ...base, parts: [...base.parts, { ref: "U9", part: "no-such-card" }] } as IGORPlan;
    const direct = checkPlan(plan, ruleContext);
    const r = (await run({ plan })).result as CheckPlanOutput;
    expect(r.problems).toEqual(direct.problems);
  });

  it("lists unverified plan parts", async () => {
    const r = await run({ plan: examplePlan("plant-alarm") });
    expect(r.unverified.length).toBeGreaterThan(0);
    expect(r.unverified.every((u) => u.ref !== undefined)).toBe(true);
  });

  it("returns a schema-error result for garbage", async () => {
    for (const g of [null, 1, {}, { plan: 3 }, { plan: examplePlan("plant-alarm"), extra: 1 }]) {
      expect((await run(g)).result).toMatchObject({ kind: "schema_error" });
    }
  });
});
