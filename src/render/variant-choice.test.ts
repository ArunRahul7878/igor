import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { checkPlan } from "../rules";
import type { RuleContext } from "../rules";
import type { IGORPlan } from "../parts";
import { EXAMPLES } from "../../app/check/examples";
import { chooseVariant, inferVariantFromPins, resolveDefaultVariants, variantQuestions, withVariant } from "./variant-choice";
import { planVerdict } from "./plan-verdict";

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

describe("version inference and role-based wire remapping (FIX-ROUND-2 item 4)", () => {
  const MISSING_PIN_CODES = new Set(["ENDPOINT_UNKNOWN", "ENDPOINT_AMBIGUOUS", "VARIANT_UNKNOWN"]);

  const bareBuzzerPlan: IGORPlan = {
    igor_plan: "1.0",
    title: "Buzzer test",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "BZ1", part: "active-buzzer", name: "Buzzer" },
    ],
    connections: [
      { from: "BZ1.POS", to: "board.D25" },
      { from: "BZ1.NEG", to: "board.GND" },
    ],
  };

  const moduleBuzzerPlan: IGORPlan = {
    igor_plan: "1.0",
    title: "Buzzer module test",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "BZ1", part: "active-buzzer", name: "Buzzer" },
    ],
    connections: [
      { from: "BZ1.VCC", to: "board.3V3" },
      { from: "BZ1.IO", to: "board.D25" },
      { from: "BZ1.GND", to: "board.GND" },
    ],
  };

  it("picks the unique matching variant from the AI's pin names instead of always picking the first", () => {
    const buzzerCard = real.library.partCards.get("active-buzzer")!.card;
    expect(inferVariantFromPins(bareBuzzerPlan, "BZ1", buzzerCard)).toBe("bare-5v");
    expect(inferVariantFromPins(moduleBuzzerPlan, "BZ1", buzzerCard)).toBe("module-low-trigger");

    const resolvedMod = resolveDefaultVariants(moduleBuzzerPlan, context);
    expect(resolvedMod.defaults).toHaveLength(1);
    expect(resolvedMod.defaults[0].variantId).toBe("module-low-trigger");
    expect(resolvedMod.plan.parts[0].variant).toBe("module-low-trigger");

    const resolvedBare = resolveDefaultVariants(bareBuzzerPlan, context);
    expect(resolvedBare.defaults).toHaveLength(1);
    expect(resolvedBare.defaults[0].variantId).toBe("bare-5v");
    expect(resolvedBare.plan.parts[0].variant).toBe("bare-5v");
  });

  it("remaps a 2-pin bare buzzer (POS, NEG) to 3-pin module (VCC, IO, GND) with zero missing-pin blockers", () => {
    const switched = withVariant(bareBuzzerPlan, "BZ1", "module-low-trigger", context.library);
    expect(switched.parts[0].variant).toBe("module-low-trigger");
    expect(switched.connections).toEqual(
      expect.arrayContaining([
        { from: "BZ1.IO", to: "board.D25" },
        { from: "BZ1.GND", to: "board.GND" },
        { from: "BZ1.VCC", to: "board.3V3" },
      ]),
    );
    const check = checkPlan(switched, context);
    const missingPin = check.problems.filter((p) => MISSING_PIN_CODES.has(p.code));
    expect(missingPin).toEqual([]);
    const verdict = planVerdict(switched, context);
    expect(verdict.open).toBe(0);
  });

  it("remaps a 3-pin module buzzer (VCC, IO, GND) to 2-pin bare buzzer (POS, NEG) cleanly", () => {
    const switched = withVariant(moduleBuzzerPlan, "BZ1", "bare-5v", context.library);
    expect(switched.parts[0].variant).toBe("bare-5v");
    expect(switched.connections).toEqual(
      expect.arrayContaining([
        { from: "BZ1.POS", to: "board.D25" },
        { from: "BZ1.NEG", to: "board.GND" },
      ]),
    );
    expect(switched.connections.some((c) => c.from === "BZ1.VCC" || c.to === "BZ1.VCC")).toBe(false);
    const check = checkPlan(switched, context);
    const missingPin = check.problems.filter((p) => MISSING_PIN_CODES.has(p.code));
    expect(missingPin).toEqual([]);
  });

  it("every built-in multi-variant part in every example plan switches to every variant with zero missing-pin findings", () => {
    let checkedSwitches = 0;
    for (const ex of EXAMPLES) {
      const exPlan = ex.plan as IGORPlan;
      for (const entry of exPlan.parts) {
        const card = real.library.partCards.get(entry.part)?.card;
        const variants = card?.variants ?? [];
        if (variants.length < 2) continue;
        for (const variant of variants) {
          const switched = withVariant(exPlan, entry.ref, variant.id, context.library);
          const result = checkPlan(switched, context);
          const missingPins = result.problems.filter((p) => MISSING_PIN_CODES.has(p.code));
          expect(
            missingPins,
            `${ex.id}: ${entry.ref} (${entry.part}) -> ${variant.id}`,
          ).toEqual([]);
          checkedSwitches += 1;
        }
      }
    }
    expect(checkedSwitches).toBeGreaterThanOrEqual(8);
  });
});
