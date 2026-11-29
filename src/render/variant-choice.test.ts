import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { checkPlan } from "../rules";
import type { RuleContext } from "../rules";
import type { IGORPlan } from "../parts";
import { EXAMPLES } from "../../app/check/examples";
import { chooseVariant, variantQuestions, withVariant } from "./variant-choice";

const real = loadRealLibrary();
const context: RuleContext = { library: real.library, validator: real.validator };
const plan = EXAMPLES.find((e) => e.id === "weather-station")!.plan as IGORPlan;

describe("variant chooser on the weather-station plan", () => {
  it("is blocked before choosing, and asks about the display only", () => {
    const result = checkPlan(plan, context);
    expect(result.buildable).toBe(false);
    const questions = variantQuestions(plan, result, context.library);
    expect(questions).toHaveLength(1);
    expect(questions[0].ref).toBe("DS1");
    expect(questions[0].label).toContain("Display");
  });

  it("offers every variant of the card with its name and its distinguishing fact", () => {
    const questions = variantQuestions(plan, checkPlan(plan, context), context.library);
    const card = real.library.partCards.get("ssd1306-oled-i2c")!.card;
    const choices = questions[0].choices;
    expect(choices.map((c) => c.id)).toEqual((card.variants ?? []).map((v) => v.id));
    expect(choices.length).toBeGreaterThanOrEqual(2);
    for (const c of choices) {
      expect(c.name.length).toBeGreaterThan(0);
      expect(c.fact).toMatch(/GND|VCC/);
    }
  });

  it("writes the choice to parts[].variant and leaves the original plan alone", () => {
    const next = withVariant(plan, "DS1", "vcc-gnd-scl-sda");
    expect(next.parts.find((p) => p.ref === "DS1")?.variant).toBe("vcc-gnd-scl-sda");
    expect(plan.parts.find((p) => p.ref === "DS1")?.variant).toBeUndefined();
    expect(next.parts.find((p) => p.ref === "U1")).toEqual(plan.parts.find((p) => p.ref === "U1"));
  });

  it("after choosing each variant, the check no longer asks and reports what the rules say", () => {
    const questions = variantQuestions(plan, checkPlan(plan, context), context.library);
    for (const choice of questions[0].choices) {
      const out = chooseVariant(plan, "DS1", choice.id, context);
      const direct = checkPlan(out.plan, context);
      expect(out.result.problems.map((p) => p.code)).toEqual(direct.problems.map((p) => p.code));
      expect(out.result.problems.map((p) => p.code)).not.toContain("VARIANT_UNCONFIRMED");
      expect(variantQuestions(out.plan, out.result, context.library)).toEqual([]);
      // Real output today: both variants leave 0 blockers, 0 warnings, 0 notes, buildable.
      expect(out.view.verdict.buildable).toBe(true);
      expect(out.view.verdict.blockers).toBe(0);
      expect(out.view.verdict.warnings).toBe(0);
      expect(out.view.cards).toHaveLength(0);
    }
  });
});
