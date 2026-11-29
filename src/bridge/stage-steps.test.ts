import { describe, expect, it } from "vitest";
import { buildableExamples, library, planAndGuide, profile } from "../../tests/helpers/bridge-guides";
import type { PlanAndGuide } from "../../tests/helpers/bridge-guides";
import { chunkPins, stageCheckSteps } from "./stage-steps";
import type { StageCheckStep } from "./stage-steps";

function get(name: string): PlanAndGuide {
  const g = planAndGuide(name);
  if (g === null) throw new Error(`${name} has no guide`);
  return structuredClone(g);
}
const kinds = (s: StageCheckStep[]) => s.map((x) => x.kind);

describe("chunkPins (short_scan takes 2 to 16 pins)", () => {
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  it.each([
    [0, []],
    [1, []],
    [2, [2]],
    [16, [16]],
    [17, [15, 2]],
    [33, [16, 15, 2]],
  ])("%i signal pins -> chunk sizes %j", (n, sizes) => {
    const chunks = chunkPins(range(n));
    expect(chunks.map((c) => c.length)).toEqual(sizes);
    expect(chunks.flat().sort((a, b) => a - b)).toEqual(sizes.length === 0 ? [] : range(n));
  });
});

describe("stageCheckSteps", () => {
  it("fixed order; no short_scan below two signal pins; manual_only for a card without a self-test", () => {
    const { plan, guide } = get("plant-alarm");
    const s0 = stageCheckSteps(guide, 0, plan, library, profile);
    expect(s0.ok && kinds(s0.steps)).toEqual(["hello", "config"]);
    const s2 = stageCheckSteps(guide, 2, plan, library, profile);
    expect(s2.ok && kinds(s2.steps)).toEqual(["hello", "config", "card_self_test", "manual_only"]);
    expect(s2.ok && s2.steps[3]).toEqual({ kind: "manual_only", ref: "R1", card: "resistor" });
    const s4 = stageCheckSteps(guide, 4, plan, library, profile);
    expect(s4.ok && kinds(s4.steps)).toEqual(["hello", "config", "powered_gate", "powered_gate"]);
  });
  it("two signal pins give one short_scan (weather-station I2C)", () => {
    const { plan, guide } = get("weather-station");
    const r = stageCheckSteps(guide, 1, plan, library, profile);
    expect(r.ok && r.steps.filter((s) => s.kind === "short_scan")).toEqual([{ kind: "short_scan", pins: [22, 21] }]);
  });
  it("the config step is runConfigFor's config with autostart false", () => {
    const { plan, guide } = get("blink-button");
    const r = stageCheckSteps(guide, 1, plan, library, profile);
    const c = r.ok ? r.steps[1] : null;
    expect(c).toMatchObject({ kind: "config", autostart: false });
  });
  it("card_self_test: command, params and pass from the guide equal the card's; pins from the pin map; method and prompt from the card", () => {
    for (const { plan, guide } of buildableExamples()) {
      guide.stages.forEach((_, i) => {
        const r = stageCheckSteps(guide, i, plan, library, profile);
        if (!r.ok) return;
        for (const s of r.steps) {
          if (s.kind !== "card_self_test") continue;
          const card = library.partCards.get(s.card)!.card;
          const st = card.checks.self_test!;
          expect(s.command).toBe(st.command);
          expect(s.pass).toEqual(st.pass);
          expect(s.method).toBe(st.method);
          expect(s.needsUser).toBe(st.needs_user);
          expect(s.prompt).toBe(st.prompt ?? null);
          for (const [k, v] of Object.entries(st.params)) expect(s.params[k]).toEqual(v);
        }
      });
    }
    const { plan, guide } = get("plant-alarm");
    const led = stageCheckSteps(guide, 2, plan, library, profile);
    expect(led.ok && led.steps[2]).toMatchObject({ kind: "card_self_test", command: "gpio_pulse", params: { pin: 26, active: "high", count: 3 } });
    const bz = stageCheckSteps(guide, 1, plan, library, profile);
    expect(bz.ok && bz.steps[2]).toMatchObject({ params: { pin: 25, active: "low" } });
  });
  it("a powered gate the ADC cannot read accurately is a person read (plant-alarm S4 expects up to 3 V)", () => {
    const { plan, guide } = get("plant-alarm");
    const r = stageCheckSteps(guide, 4, plan, library, profile);
    const reads = r.ok ? r.steps.filter((s) => s.kind === "powered_gate").map((s) => (s.kind === "powered_gate" ? s.read.by : null)) : [];
    expect(reads).toEqual(["person", "person"]);
  });
  it("a powered bound gate inside the ADC range on an ADC1 pin is a board read", () => {
    const { plan, guide } = get("plant-alarm");
    const g = guide.gates.find((x) => x.id === "card:U1:output-in-air")!;
    g.expect = { min: 1.8, max: 2.4, unit: "V" };
    const r = stageCheckSteps(guide, 4, plan, library, profile);
    expect(r.ok && r.steps[2]).toMatchObject({ kind: "powered_gate", read: { by: "board", gpio: 34, label: "D34", atten_db: 11 } });
  });
  it("an unknown command gives STAGE_STEP_UNKNOWN_COMMAND naming the card", () => {
    const { plan, guide } = get("plant-alarm");
    guide.gates.find((x) => x.id === "selftest:LED1")!.self_test!.command = "laser_blink";
    const r = stageCheckSteps(guide, 2, plan, library, profile);
    expect(r).toEqual({ ok: false, problems: [expect.objectContaining({ code: "STAGE_STEP_UNKNOWN_COMMAND", card: "led-5mm", ref: "LED1" })] });
  });
  it("each example plan's stages, deep-equal on repeat; a card gap stops the steps with the card named", () => {
    for (const { name, plan, guide } of buildableExamples()) {
      guide.stages.forEach((_, i) => {
        const a = stageCheckSteps(guide, i, plan, library, profile);
        expect(a).toEqual(stageCheckSteps(structuredClone(guide), i, structuredClone(plan), library, profile));
        if (name.startsWith("ultrasonic")) expect(!a.ok && a.problems[0]!.field).toBe("us_per_unit");
        else expect(a.ok, `${name} stage ${i}`).toBe(true);
      });
    }
  });
});
