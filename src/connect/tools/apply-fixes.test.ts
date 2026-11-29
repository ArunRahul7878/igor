/** Task 3.2: apply_fixes (Requirements 5.1 to 5.7, 11.1). */
import { describe, expect, it } from "vitest";
import { checkPlan } from "../../rules";
import { examplePlan, library, libraryWithHazard, makeCtx, profile, ruleContext } from "../../../tests/helpers/connect-fixtures";
import { applyFixesTool } from "./apply-fixes";
import type { ApplyFixesOutput } from "./apply-fixes";

const run = async (input: unknown) => applyFixesTool(input, library, profile, await makeCtx());

describe("apply_fixes", () => {
  it("ultrasonic-no-divider with no ids gets the divider and no remaining blocker", async () => {
    const plan = examplePlan("ultrasonic-no-divider");
    const r = (await run({ plan })).result as ApplyFixesOutput;
    expect(r.problems.some((p) => p.severity === "blocker")).toBe(false);
    expect(r.buildable).toBe(true);
    expect(r.plan.parts.length).toBeGreaterThan(plan.parts.length);
    const echo = r.plan.connections.filter((c) => c.from === "U1.Echo" || c.to === "U1.Echo");
    expect(echo.every((c) => ![c.from, c.to].includes("board.D19"))).toBe(true);
    expect(checkPlan(r.plan, ruleContext).buildable).toBe(true);
  });

  it("applies exactly the ids given", async () => {
    const plan = examplePlan("ultrasonic-no-divider");
    const ids = checkPlan(plan, ruleContext).problems.flatMap((p) => (p.fix ? [p.fix.id] : []));
    expect(ids.length).toBeGreaterThan(0);
    const r = (await run({ plan, fix_ids: [ids[0]] })).result as ApplyFixesOutput;
    expect(r.applied).toEqual([ids[0]]);
  });

  it("rejects a fix id that is not offered and names it", async () => {
    const r = (await run({ plan: examplePlan("ultrasonic-no-divider"), fix_ids: ["nope"] })).result as { kind: string; issues: { message: string }[] };
    expect(r.kind).toBe("schema_error");
    expect(r.issues[0].message).toContain('"nope"');
  });

  it("is idempotent: applying to its own revised plan returns the same plan", async () => {
    const first = (await run({ plan: examplePlan("ultrasonic-no-divider") })).result as ApplyFixesOutput;
    const second = (await run({ plan: first.plan })).result as ApplyFixesOutput;
    expect(second.plan).toEqual(first.plan);
  });

  it("does not change the input plan", async () => {
    const plan = examplePlan("ultrasonic-no-divider");
    const copy = JSON.parse(JSON.stringify(plan));
    await run({ plan });
    expect(plan).toEqual(copy);
  });

  it("returns a schema-error result for garbage", async () => {
    expect((await run({ plan: 1 })).result).toMatchObject({ kind: "schema_error" });
  });

  it("returns the refusal and no fix for a refused plan", async () => {
    const lib = libraryWithHazard("led-5mm", "lithium-cell");
    const r = applyFixesTool({ plan: examplePlan("ultrasonic-no-divider") }, lib, profile, await makeCtx(lib));
    expect(r.result).toMatchObject({ kind: "refusal", code: "REFUSED_HAZARD" });
  });
});
