/** Task 3.3: create_build (Requirements 8.1 to 8.7). */
import { describe, expect, it } from "vitest";
import { planBuild } from "../../planner";
import { examplePlan, library, libraryWithHazard, makeCtx, profile, ruleContext } from "../../../tests/helpers/connect-fixtures";
import { compileToolSchemas } from "../validate-input";
import { hasPlanBuild } from "../planner-gate";
import { createBuildTool } from "./create-build";

const run = async (input: unknown) => createBuildTool(input, library, profile, await makeCtx());

describe("planner gate", () => {
  it("sees planBuild", () => {
    expect(hasPlanBuild()).toBe(true);
  });
});

describe("create_build", () => {
  it("returns the guide planBuild returns for plant-alarm, and it validates", async () => {
    const plan = examplePlan("plant-alarm");
    const r = await run({ plan });
    const direct = planBuild(plan, ruleContext);
    expect(direct.ok).toBe(true);
    expect(r.result).toEqual({ guide: direct.ok ? direct.guide : null });
    expect(compileToolSchemas().output.get("create_build")!(JSON.parse(JSON.stringify(r)))).toBe(true);
  });

  it("returns the findings and no guide when there is a blocker", async () => {
    const r = (await run({ plan: examplePlan("ultrasonic-no-divider") })).result as Record<string, unknown>;
    expect(r.buildable).toBe(false);
    expect("guide" in r).toBe(false);
  });

  it("returns a schema-error result for garbage", async () => {
    expect((await run(undefined)).result).toMatchObject({ kind: "schema_error" });
  });

  it("returns the refusal and no guide for a refused plan", async () => {
    const lib = libraryWithHazard("led-5mm", "charger");
    const r = createBuildTool({ plan: examplePlan("plant-alarm") }, lib, profile, await makeCtx(lib));
    expect(r.result).toMatchObject({ kind: "refusal" });
    expect("guide" in r.result).toBe(false);
  });
});
