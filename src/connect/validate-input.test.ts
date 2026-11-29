/** Task 1.4: the input validator and the three non-normal result builders (Requirements 3.5, 7.7, 11.2, 11.3). */
import { describe, expect, it } from "vitest";
import { examplePlan, makeCtx } from "../../tests/helpers/connect-fixtures";
import { TOOL_NAMES } from "./schema-docs";
import { errorResult, refusalResult, schemaErrorResult } from "./results";
import { validateInput } from "./validate-input";

describe("validateInput", () => {
  it("accepts a valid check_plan input", () => {
    const r = validateInput("check_plan", { plan: examplePlan("plant-alarm") });
    expect(r.ok).toBe(true);
  });

  it("gives issues, never a throw, for garbage on every tool", () => {
    const deep: Record<string, unknown> = {};
    let cur = deep;
    for (let i = 0; i < 2000; i++) {
      const next: Record<string, unknown> = {};
      cur.x = next;
      cur = next;
    }
    const garbage = [null, undefined, 1, "x", [], [1, 2], {}, { plan: null }, { plan: "x".repeat(100_000) }, deep, { query: 5 }, { id: [] }];
    for (const tool of TOOL_NAMES) {
      for (const g of garbage) {
        const r = validateInput(tool, g);
        if (!r.ok) {
          expect(r.issues.length).toBeGreaterThan(0);
          for (const i of r.issues) {
            expect(i.path).toBeTypeOf("string");
            expect(i.message).toBeTypeOf("string");
          }
        }
      }
    }
  });

  it("orders issues by path then message, and the order is stable", () => {
    const a = validateInput("check_plan", { plan: { parts: 1, title: 2 } });
    const b = validateInput("check_plan", { plan: { title: 2, parts: 1 } });
    expect(a).toEqual(b);
    if (a.ok) throw new Error("expected issues");
    const keys = a.issues.map((i) => `${i.path}\u0000${i.message}`);
    expect(keys).toEqual([...keys].sort());
  });

  it("requires exactly one of source and run_config for pin_sync_check", () => {
    const plan = examplePlan("plant-alarm");
    expect(validateInput("pin_sync_check", { plan }).ok).toBe(false);
    expect(validateInput("pin_sync_check", { plan, source: "x", run_config: {} }).ok).toBe(false);
    expect(validateInput("pin_sync_check", { plan, source: "int a = 1;" }).ok).toBe(true);
    expect(validateInput("pin_sync_check", { plan, run_config: {} }).ok).toBe(true);
  });
});

describe("result builders", () => {
  it("builds the three forms inside the envelope", async () => {
    const ctx = await makeCtx();
    expect(schemaErrorResult(ctx, [{ path: "/", message: "bad" }]).result).toEqual({ kind: "schema_error", issues: [{ path: "/", message: "bad" }] });
    expect(errorResult(ctx, "aborted").result).toEqual({ kind: "error", reason: "aborted" });
    const r = refusalResult(ctx, "mains voltage", "U9", "REFUSED_VOLTAGE");
    expect(r.result).toEqual({ kind: "refusal", reason: "mains voltage", item: "U9", code: "REFUSED_VOLTAGE" });
  });

  it("the refusal has no fix or fix_ids key", async () => {
    const ctx = await makeCtx();
    const r = refusalResult(ctx, "no", "x", "C").result as unknown as Record<string, unknown>;
    expect("fix" in r).toBe(false);
    expect("fix_ids" in r).toBe(false);
  });
});
