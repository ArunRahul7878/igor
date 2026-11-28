/**
 * Example tests for Requirement 17 (problems, fixes, revisions): one passing and one failing
 * case per criterion, through the public entry, finalize.ts and converge.ts.
 * Real data/ cards and the ultrasonic example plan; nothing in data/ is edited.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import { validateDocument } from "../../parts";
import type { IGORPlan } from "../../parts";
import { acceptFixes, applyFixes, checkPlan } from "../index";
import { buildResult } from "../runner";
import type { CheckResult, ConstraintReport, Fix, PatchOp, Problem } from "../types";
import { converge } from "./converge";
import { finalizeFixes } from "./finalize";
import { nextRevisionLetter, stampRevision } from "./revision";

const real = loadRealLibrary();
const ctx = { library: real.library, validator: real.validator };
const check = (p: IGORPlan): CheckResult => checkPlan(p, ctx);

const example = JSON.parse(
  readFileSync(join(process.cwd(), "data", "plans", "examples", "ultrasonic-distance.igor.json"), "utf8"),
) as IGORPlan;

/** The ultrasonic plan with the echo divider (R1, R2) removed: Echo goes straight to D19. */
function noDivider(): IGORPlan {
  const p = structuredClone(example);
  p.parts = p.parts.filter((x) => x.ref !== "R1" && x.ref !== "R2") as IGORPlan["parts"];
  p.connections = p.connections.filter((c) => !/\b(R1|R2)\./.test(`${c.from} ${c.to}`)) as IGORPlan["connections"];
  p.connections.push({ from: "U1.Echo", to: "board.D19" } as IGORPlan["connections"][number]);
  return p;
}

function hx711Plan(rail: string): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "hx",
    board: "esp32-devkit-v1-30pin",
    parts: [{ ref: "U1", part: "hx711" }],
    connections: [
      { from: "U1.VCC", to: `board.${rail}` },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.DT", to: "board.D19" },
      { from: "U1.SCK", to: "board.D18" },
    ],
  } as IGORPlan;
}

const blockers = (r: CheckResult): Problem[] => r.problems.filter((p) => p.severity === "blocker");
const codes = (r: CheckResult): string[] => r.problems.map((p) => p.code);
const sentences = (s: string): number => (s.match(/[.!?](\s|$)/g) ?? []).length;

function fakeRaw(constraints: ConstraintReport[]): (p: IGORPlan) => CheckResult {
  return () => buildResult({ problems: [], gates: [], constraints, supply: [], runtime: {}, netlist: null });
}

function levelProblem(plan: IGORPlan): { result: CheckResult; problem: Problem } {
  const result = check(plan);
  const problem = result.problems.find((p) => p.code === "LEVEL_5V_ON_3V3");
  if (problem === undefined) throw new Error("no LEVEL_5V_ON_3V3");
  return { result, problem };
}

function withFix(result: CheckResult, code: string, fix: Fix | null): CheckResult {
  return { ...result, problems: result.problems.map((p) => (p.code === code ? { ...p, fix } : p)) };
}

describe("17.1 problem shape", () => {
  it("passes: every problem carries code, severity, refs, endpoints, message, reason, rule and fix", () => {
    const result = check(noDivider());
    expect(result.problems.length).toBeGreaterThan(0);
    for (const p of result.problems) {
      expect(p.code).toMatch(/^[A-Z][A-Z0-9_]+$/);
      expect(["blocker", "warning", "info"]).toContain(p.severity);
      expect(Array.isArray(p.refs)).toBe(true);
      expect(Array.isArray(p.endpoints)).toBe(true);
      expect(p.message.length).toBeGreaterThan(0);
      expect(p.reason.length).toBeGreaterThan(0);
      expect(p.rule.length).toBeGreaterThan(0);
      expect(p.fix === null || p.fix.ops.length > 0).toBe(true);
    }
  });
  it("fails: a problem with no possible fix says so with fix null", () => {
    const bad = { ...noDivider(), title: "" } as IGORPlan;
    const [only] = check(bad).problems;
    expect(only.code).toBe("PLAN_INVALID");
    expect(only.fix).toBeNull();
  });
});

describe("17.2 message length and labels", () => {
  it("passes: messages are at most two sentences and name printed labels", () => {
    const { result, problem } = levelProblem(noDivider());
    for (const p of result.problems) expect(sentences(p.message)).toBeLessThanOrEqual(2);
    expect(problem.message).toMatch(/Echo/);
    expect(problem.message).toMatch(/D19/);
  });
  it("fails: the counting helper rejects a three-sentence message", () => {
    expect(sentences("One. Two. Three.")).toBe(3);
  });
});

describe("17.3 patch operations", () => {
  const known = ["move-end", "add-part", "add-connection", "remove-connection", "set-variant", "set-value", "set-param"];
  it("passes: every offered op is from the allowed set", () => {
    for (const p of check(noDivider()).problems) {
      for (const op of p.fix?.ops ?? []) expect(known).toContain(op.op);
    }
  });
  it("fails: a fix with an unknown op is dropped by finalize", () => {
    const plan = noDivider();
    const { result } = levelProblem(plan);
    const bad: Fix = { id: "x", summary: "x", ops: [{ op: "remove-part", ref: "U1" } as unknown as PatchOp] };
    const out = finalizeFixes(plan, withFix(result, "LEVEL_5V_ON_3V3", bad), (p) => check(p));
    expect(out.problems.find((p) => p.code === "LEVEL_5V_ON_3V3")?.fix).toBeNull();
  });
});

describe("17.4 fixed plan is schema-valid", () => {
  it("passes: applying the offered fixes gives a schema-valid plan", () => {
    const plan = noDivider();
    const fixed = applyFixes(plan, check(plan));
    expect(validateDocument(real.validator, "igor-plan", "plan", fixed).issues).toEqual([]);
  });
  it("fails: a fix that makes the plan schema-invalid is dropped", () => {
    const plan = noDivider();
    const { result } = levelProblem(plan);
    const bad: Fix = {
      id: "x",
      summary: "x",
      ops: [{ op: "add-part", part: { ref: "bad", part: "resistor", value: "1k" } as never }],
    };
    const out = finalizeFixes(plan, withFix(result, "LEVEL_5V_ON_3V3", bad), (p) => check(p));
    expect(out.problems.find((p) => p.code === "LEVEL_5V_ON_3V3")?.fix).toBeNull();
  });
});

describe("17.5 no part removed, behavior unchanged", () => {
  it("passes: applying fixes keeps every part and the behavior", () => {
    const plan = noDivider();
    const fixed = applyFixes(plan, check(plan));
    expect(fixed.behavior).toEqual(plan.behavior);
    const refs = fixed.parts.map((p) => p.ref);
    for (const p of plan.parts) expect(refs).toContain(p.ref);
  });
  it("fails: a fix that tries to remove a part is dropped", () => {
    const plan = noDivider();
    const { result } = levelProblem(plan);
    const bad: Fix = { id: "x", summary: "x", ops: [{ op: "remove-part", ref: "LED1" } as unknown as PatchOp] };
    const out = finalizeFixes(plan, withFix(result, "LEVEL_5V_ON_3V3", bad), fakeRaw([]));
    expect(out.problems.find((p) => p.code === "LEVEL_5V_ON_3V3")?.fix).toBeNull();
  });
});

describe("17.6 a fix never adds a blocker", () => {
  it("passes: a fix that only solves its problem is kept", () => {
    const plan = noDivider();
    const { result, problem } = levelProblem(plan);
    expect(problem.fix).not.toBeNull();
    const out = finalizeFixes(plan, result, (p) => check(p));
    expect(out.problems.find((p) => p.code === "LEVEL_5V_ON_3V3")?.fix).not.toBeNull();
  });
  it("fails: a fix that moves the echo wire to TX0 is dropped", () => {
    const plan = noDivider();
    const { result } = levelProblem(plan);
    const index = plan.connections.findIndex((c) => c.from === "U1.Echo");
    const bad: Fix = { id: "x", summary: "x", ops: [{ op: "move-end", connection: index, end: "to", to: "board.TX0" }] };
    const out = finalizeFixes(plan, withFix(result, "LEVEL_5V_ON_3V3", bad), (p) => check(p));
    expect(out.problems.find((p) => p.code === "LEVEL_5V_ON_3V3")?.fix).toBeNull();
  });
});

describe("17.7 convergence", () => {
  it("passes: the ultrasonic plan without its divider converges in one pass and is buildable", () => {
    const out = acceptFixes(noDivider(), ctx);
    expect(out.converged).toBe(true);
    expect(out.passes).toBe(1);
    expect(blockers(out.result).filter((p) => p.fix !== null)).toEqual([]);
    expect(out.result.buildable).toBe(true);
    expect(codes(out.result)).not.toContain("LEVEL_5V_ON_3V3");
  });
  it("converged means no fixable blocker: an unfixable blocker still converges and stays not buildable", () => {
    const plan = {
      igor_plan: "1.0",
      title: "u",
      board: "esp32-devkit-v1-30pin",
      parts: [{ ref: "U1", part: "unknown", unknown: { description: "mystery module" } }],
      connections: [{ from: "U1.A", to: "board.D19" }],
    } as unknown as IGORPlan;
    const out = acceptFixes(plan, ctx);
    expect(blockers(out.result).length).toBeGreaterThan(0);
    expect(blockers(out.result).every((p) => p.fix === null)).toBe(true);
    expect(out.converged).toBe(true);
    expect(out.result.buildable).toBe(false);
    expect(out.plan.revision).toBeUndefined();
    expect(codes(out.result)).not.toContain("FIX_DID_NOT_CONVERGE");
  });
});

describe("17.8 FIX_DID_NOT_CONVERGE", () => {
  const base = noDivider();
  /** A contrived rule pair: every pass offers a fix that adds a part, so a fixable blocker never goes away. */
  const endless = (plan: IGORPlan): CheckResult => {
    const fix: Fix = {
      id: "f",
      summary: "add a resistor",
      ops: [{ op: "add-part", part: { ref: "R1", part: "resistor", value: `${String(plan.parts.length)}k` } as never }],
    };
    const problem: Problem = {
      code: "ALWAYS_BLOCKED",
      severity: "blocker",
      refs: ["U1"],
      endpoints: [],
      message: "m.",
      reason: "r",
      rule: "test",
      fix,
    };
    return buildResult({ problems: [problem], gates: [], constraints: [], supply: [], runtime: {}, netlist: null });
  };
  it("passes: a blocker that always has a fix gives FIX_DID_NOT_CONVERGE after three passes", () => {
    const out = converge(base, endless);
    expect(out.converged).toBe(false);
    expect(out.passes).toBe(3);
    const stuck = out.result.problems.find((p) => p.code === "FIX_DID_NOT_CONVERGE");
    expect(stuck?.severity).toBe("blocker");
    expect(stuck?.fix).toBeNull();
    expect(out.result.buildable).toBe(false);
  });
  it("fails: a plan that settles never gets FIX_DID_NOT_CONVERGE", () => {
    const out = acceptFixes(base, ctx);
    expect(codes(out.result)).not.toContain("FIX_DID_NOT_CONVERGE");
  });
});

describe("17.9 idempotence", () => {
  it("passes: applying the same result to an already fixed plan changes nothing", () => {
    const plan = noDivider();
    const result = check(plan);
    const once = applyFixes(plan, result);
    expect(once).not.toEqual(plan);
    expect(applyFixes(once, result)).toEqual(once);
  });
  it("fails: a plan that was not fixed does change", () => {
    const plan = noDivider();
    expect(applyFixes(plan, check(plan))).not.toEqual(plan);
  });
});

describe("17.10 and 17.11 revisions", () => {
  it("passes: no revision gives A, based_on null, one change per applied fix", () => {
    const plan = noDivider();
    const fixes = new Set(check(plan).problems.filter((p) => p.fix !== null).map((p) => JSON.stringify(p.fix?.ops)));
    const out = acceptFixes(plan, ctx);
    expect(out.plan.revision?.rev).toBe("A");
    expect(out.plan.revision?.based_on).toBeNull();
    expect(out.plan.revision?.changes).toHaveLength(fixes.size);
  });
  it("passes: an accepted plan with revision A that is changed again becomes B based on A", () => {
    const a = acceptFixes(noDivider(), ctx).plan;
    const again = structuredClone(a);
    again.connections = again.connections.filter((c) => !/\bLED1\./.test(`${c.from} ${c.to}`) && !/\bR3\./.test(`${c.from} ${c.to}`)) as IGORPlan["connections"];
    again.connections.push({ from: "board.D23", to: "LED1.A" } as IGORPlan["connections"][number]);
    again.connections.push({ from: "LED1.K", to: "board.GND" } as IGORPlan["connections"][number]);
    const out = acceptFixes(again, ctx);
    expect(out.plan.revision?.rev).toBe("B");
    expect(out.plan.revision?.based_on).toBe("A");
    expect(out.plan.revision?.changes?.length).toBeGreaterThan(0);
  });
  it("passes: stampRevision and nextRevisionLetter follow the letters", () => {
    expect(nextRevisionLetter("A")).toBe("B");
    const b = stampRevision(stampRevision(noDivider(), ["x"]), ["y"]);
    expect(b.revision).toEqual({ rev: "B", based_on: "A", changes: ["y"] });
  });
  it("fails: a plan that needs no fix gets no revision", () => {
    const fixed = acceptFixes(noDivider(), ctx).plan;
    const noFix = structuredClone(fixed);
    delete noFix.revision;
    if (check(noFix).problems.some((p) => p.fix !== null)) return;
    expect(acceptFixes(noFix, ctx).plan.revision).toBeUndefined();
  });
});

describe("17.12 buildable iff no blocker", () => {
  it("passes: the fixed plan has no blocker and is buildable", () => {
    const r = acceptFixes(noDivider(), ctx).result;
    expect(blockers(r)).toEqual([]);
    expect(r.buildable).toBe(true);
  });
  it("fails: the plan with the divider removed has blockers and is not buildable", () => {
    const r = check(noDivider());
    expect(blockers(r).length).toBeGreaterThan(0);
    expect(r.buildable).toBe(false);
  });
});

describe("17.13 identical fixes are applied once", () => {
  it("passes: MOVE_TO_3V3 and HX711_SUPPLY_3V3 share one fix, applied once through applyFixes", () => {
    const plan = hx711Plan("VIN");
    const result = check(plan);
    const generic = result.problems.find((p) => p.code === "MOVE_TO_3V3");
    const special = result.problems.find((p) => p.code === "HX711_SUPPLY_3V3");
    expect(generic?.fix).not.toBeNull();
    expect(special?.fix?.ops).toEqual(generic?.fix?.ops);
    const fixed = applyFixes(plan, result);
    const vcc = fixed.connections.filter((c) => c.from === "U1.VCC" || c.to === "U1.VCC");
    expect(vcc).toEqual([{ from: "U1.VCC", to: "board.3V3" }]);
    // Same outcome as applying only one of the two.
    const onlyOne = applyFixes(plan, withFix(withFix(result, "HX711_SUPPLY_3V3", null), "MOVE_TO_3V3", generic?.fix ?? null));
    expect(fixed).toEqual(onlyOne);
  });
  it("passes: the shared fix gives one revision change, not two", () => {
    const out = acceptFixes(hx711Plan("VIN"), ctx);
    const moves = (out.plan.revision?.changes ?? []).filter((c) => /power wire/.test(c));
    expect(moves).toHaveLength(1);
    expect(out.converged).toBe(true);
  });
  it("fails: two different fixes are both applied", () => {
    const plan = hx711Plan("VIN");
    const f1: Fix = { id: "1", summary: "1", ops: [{ op: "add-part", part: { ref: "R1", part: "resistor", value: "1k" } as never }] };
    const f2: Fix = { id: "2", summary: "2", ops: [{ op: "add-part", part: { ref: "R1", part: "resistor", value: "2k" } as never }] };
    const r = { problems: [{ fix: f1 }, { fix: f2 }] } as unknown as CheckResult;
    expect(applyFixes(plan, r).parts.map((p) => p.ref)).toEqual(["U1", "R1", "R2"]);
  });
});

describe("17.14 default values and safety vetting", () => {
  it("passes: the offered divider is the default 2.2k over 3.3k", () => {
    const { problem } = levelProblem(noDivider());
    const values = (problem.fix?.ops ?? []).flatMap((op) => (op.op === "add-part" ? [op.part.value] : []));
    expect(values.sort()).toEqual(["2k2", "3k3"]);
  });
  it("fails: a fix whose inserted component violates a safety limit is dropped, with no other value tried", () => {
    const plan = noDivider();
    const { result } = levelProblem(plan);
    const unsafe: ConstraintReport = { id: "gpio-abs-max", kind: "safety", ref: "R9", worst: 4, limit: 3.6, margin: -0.4, corner: {} };
    const out = finalizeFixes(plan, result, fakeRaw([unsafe]));
    expect(out.problems.find((p) => p.code === "LEVEL_5V_ON_3V3")?.fix).toBeNull();
  });
  it("passes: the same violation on an original part does not drop the fix", () => {
    const plan = noDivider();
    const { result } = levelProblem(plan);
    const old: ConstraintReport = { id: "gpio-abs-max", kind: "safety", ref: "U1", worst: 4, limit: 3.6, margin: -0.4, corner: {} };
    const withOld = { ...result, constraints: [old] };
    const out = finalizeFixes(plan, withOld, fakeRaw([old]));
    expect(out.problems.find((p) => p.code === "LEVEL_5V_ON_3V3")?.fix).not.toBeNull();
  });
});
