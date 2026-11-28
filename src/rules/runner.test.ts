import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { checkPlan } from "./index";
import { runRules } from "./runner";
import type { Model, Rule } from "./runner";
import type { Problem, RuleContext } from "./types";

const real = loadRealLibrary();
const context: RuleContext = { library: real.library, validator: real.validator };

function model(): Model {
  return { plan: {} as IGORPlan, context, netlist: null };
}

function problem(code: string, severity: Problem["severity"], rule: string): Problem {
  return { code, severity, refs: [], endpoints: [], message: "m", reason: "r", rule, fix: null };
}

describe("runRules", () => {
  it("turns a throwing rule into a RULE_FAILED blocker that names the rule", () => {
    const boom: Rule = {
      id: "boom",
      run() {
        throw new Error("kaput");
      },
    };
    const result = runRules(model(), [boom]);
    expect(result.buildable).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatchObject({ code: "RULE_FAILED", severity: "blocker", rule: "boom" });
    expect(result.problems[0].reason).toContain("kaput");
  });

  it("still runs the other rules when one throws", () => {
    const boom: Rule = { id: "boom", run: () => { throw "x"; } };
    const warn: Rule = { id: "warn", run: () => ({ problems: [problem("SOMETHING", "warning", "warn")] }) };
    const result = runRules(model(), [boom, warn]);
    expect(result.codes).toEqual(["RULE_FAILED", "SOMETHING"]);
  });

  it("is buildable exactly when there is no blocker", () => {
    const warn: Rule = { id: "warn", run: () => ({ problems: [problem("W", "warning", "warn")] }) };
    expect(runRules(model(), [warn]).buildable).toBe(true);
    expect(runRules(model(), []).buildable).toBe(true);
    const block: Rule = { id: "b", run: () => ({ problems: [problem("B", "blocker", "b")] }) };
    expect(runRules(model(), [warn, block]).buildable).toBe(false);
  });

  it("gives the same result whatever the rule order", () => {
    const a: Rule = { id: "a", run: () => ({ problems: [problem("A", "warning", "a")] }) };
    const b: Rule = { id: "b", run: () => ({ problems: [problem("B", "blocker", "b")] }) };
    expect(runRules(model(), [a, b])).toEqual(runRules(model(), [b, a]));
  });
});

describe("checkPlan", () => {
  it("returns one PLAN_INVALID blocker, no netlist and nothing else for an invalid plan", () => {
    const result = checkPlan({ not: "a plan" }, context);
    expect(result.buildable).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatchObject({ code: "PLAN_INVALID", severity: "blocker" });
    expect(result.netlist).toBeNull();
    expect(result.gates).toEqual([]);
    expect(result.constraints).toEqual([]);
  });
});
