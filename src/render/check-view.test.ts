import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { acceptFixes, checkPlan } from "../rules";
import type { RuleContext } from "../rules";
import type { IGORPlan } from "../parts";
import { EXAMPLES } from "../../app/check/examples";
import {
  buildCheckView,
  buildRevisionView,
  codeToTitle,
  parsePlanText,
} from "./check-view";

const real = loadRealLibrary();
const context: RuleContext = { library: real.library, validator: real.validator };
const example = (id: string): IGORPlan => {
  const e = EXAMPLES.find((x) => x.id === id);
  if (e === undefined) throw new Error(id);
  return e.plan as IGORPlan;
};

describe("check view on the example plans (real rule output)", () => {
  it("counts in the verdict match the check result for every example", () => {
    for (const ex of EXAMPLES) {
      const plan = ex.plan as IGORPlan;
      const result = checkPlan(plan, context);
      const view = buildCheckView(plan, result, context.library);
      const n = (s: string) => result.problems.filter((p) => p.severity === s).length;
      expect(view.verdict.blockers).toBe(n("blocker"));
      expect(view.verdict.warnings).toBe(n("warning"));
      expect(view.verdict.notes).toBe(n("info"));
      expect(view.verdict.buildable).toBe(result.buildable);
      expect(view.cards).toHaveLength(result.problems.length);
      expect(view.hasFixes).toBe(result.problems.some((p) => p.fix !== null));
    }
  });

  it("every card carries a severity word and its message", () => {
    for (const ex of EXAMPLES) {
      const plan = ex.plan as IGORPlan;
      const view = buildCheckView(plan, checkPlan(plan, context), context.library);
      for (const c of view.cards) {
        expect(["Blocker", "Warning", "Note"]).toContain(c.severityWord);
        expect(c.message.length).toBeGreaterThan(0);
      }
    }
  });

  it("flags unverified cards, since every card in data/ is unverified", () => {
    const plan = example("ultrasonic-distance");
    const view = buildCheckView(plan, checkPlan(plan, context), context.library);
    expect(view.unverifiedBanner).not.toBeNull();
    expect(view.unverifiedParts).toContain("hc-sr04");
  });

  it("weather station: blocked by the unconfirmed display variant, no fix offered", () => {
    const plan = example("weather-station");
    const result = checkPlan(plan, context);
    const view = buildCheckView(plan, result, context.library);
    expect(result.problems.map((p) => p.code)).toContain("VARIANT_UNCONFIRMED");
    expect(view.verdict.blockers).toBeGreaterThan(0);
    expect(view.verdict.buildable).toBe(false);
    expect(view.hasFixes).toBe(false);
  });

  it("ultrasonic with its divider has no 5 V ECHO finding", () => {
    const plan = example("ultrasonic-distance");
    const view = buildCheckView(plan, checkPlan(plan, context), context.library);
    expect(view.cards.map((c) => c.code)).not.toContain("LEVEL_5V_ON_3V3");
    expect(view.verdict.blockers).toBe(0);
  });

  it("ultrasonic without a divider: 5 V ECHO blocker with a divider fix, clean of blockers after accepting", () => {
    const plan = example("ultrasonic-no-divider");
    const result = checkPlan(plan, context);
    const view = buildCheckView(plan, result, context.library);
    const echo = view.cards.find((c) => c.pins.includes("U1.Echo") && c.severity === "blocker");
    expect(echo).toBeDefined();
    expect(echo?.fix).toMatch(/divider/i);
    expect(echo?.severityWord).toBe("Blocker");
    expect(view.hasFixes).toBe(true);

    const rev = buildRevisionView(result, acceptFixes(plan, context), context.library);
    expect(rev.rev).toBe("A");
    expect(rev.changes.some((c) => /divider/i.test(c))).toBe(true);
    expect(rev.before.blockers).toBeGreaterThan(0);
    expect(rev.after.verdict.blockers).toBe(0);
    expect(rev.after.verdict.buildable).toBe(true);
    expect(rev.after.cards.length).toBeLessThan(view.cards.length + 1);
  });
});

describe("parsePlanText", () => {
  it("returns errors, not a throw, for bad JSON", () => {
    const r = parsePlanText("{ nope", context.validator);
    expect(r.ok).toBe(false);
  });
  it("lists schema issues for JSON that is not a plan", () => {
    const r = parsePlanText('{"igor_plan":"1.0"}', context.validator);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
  });
  it("accepts an example plan", () => {
    const r = parsePlanText(JSON.stringify(example("plant-alarm")), context.validator);
    expect(r.ok).toBe(true);
  });
});

describe("codeToTitle", () => {
  it("keeps voltage tokens upper case", () => {
    expect(codeToTitle("LEVEL_5V_ON_3V3")).toBe("Level 5V on 3V3");
    expect(codeToTitle("SUPPLY_MARGINAL")).toBe("Supply marginal");
  });
});
