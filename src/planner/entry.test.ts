/**
 * Spec planner task 6.5: `planBuild` end to end.
 * Validates: Requirements 1.1-1.7, 13.3-13.5, 14.1.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../tests/property/helpers/example-plans";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { serializeDocument, validateDocument } from "../parts";
import { DEFAULT_STAGES, planBuild, planBuildDetailed } from "./entry";

const context = realContext();

describe("planBuild", () => {
  it("writes a schema-valid guide for plant-alarm whose S0 starts with the board going in", () => {
    const r = planBuild(buildablePlan(examplePlan("plant-alarm"), context), context);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(validateDocument(loadRealLibrary().validator, "build-guide", "plant-alarm", r.guide).issues).toEqual([]);
    expect(serializeDocument(r.guide, "build-guide").ok).toBe(true);
    expect(r.guide.stages[0].steps.slice(0, 2).map((s) => s.kind)).toEqual(["unplug", "place-board"]);
    expect(r.guide.stages[0].steps.map((s) => s.id)).toEqual(r.guide.stages[0].steps.map((_, i) => `S0.${i + 1}`));
    // Warnings and infos of the rule check reach the notes as plain text (1.5).
    expect(r.guide.notes.length).toBeGreaterThan(0);
  });

  it("stops at the rules for weather-station as stored, with the variant problem named (1.3, 1.7)", () => {
    const r = planBuild(examplePlan("weather-station"), context);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codes).toEqual(["RULES_BLOCKED"]);
    expect(r.problems[0].reason).toContain("VARIANT_UNCONFIRMED");
    expect(r.problems[0].message).toMatch(/^IGOR's rule check found a problem to fix/);
    expect("guide" in r).toBe(false);
  });

  it("returns FOOTPRINT_UNKNOWN for loadcell-scale with a sentence a beginner understands (1.4)", () => {
    const r = planBuild(buildablePlan(examplePlan("loadcell-scale"), context), context);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codes).toEqual(["FOOTPRINT_UNKNOWN"]);
    expect(r.problems[0].message).toContain("someone needs to measure the real part first");
  });

  it("turns a thrown error into PLANNER_FAILED naming the stage (1.6)", () => {
    const plan = buildablePlan(examplePlan("blink-button"), context);
    const r = planBuildDetailed(plan, context, {
      ...DEFAULT_STAGES,
      assemble: () => {
        throw new Error("boom");
      },
    }).result;
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codes).toEqual(["PLANNER_FAILED"]);
    expect(r.problems[0].rule).toBe("planner:assemble");
    expect(r.problems[0].reason).toContain("boom");
  });

  it("refuses with REPLAY_MISMATCH when the replayed nets differ from the checked ones (13.3-13.5)", () => {
    const plan = buildablePlan(examplePlan("blink-button"), context);
    const r = planBuildDetailed(plan, context, { ...DEFAULT_STAGES, replay: () => ({ nets: [] }) }).result;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codes).toEqual(["REPLAY_MISMATCH"]);
  });

  it("is deterministic on the examples (14.1)", () => {
    for (const stem of ["blink-button", "dual-mpu6050"]) {
      const plan = buildablePlan(examplePlan(stem), context);
      expect(planBuild(plan, context)).toEqual(planBuild(plan, context));
    }
  });
});
